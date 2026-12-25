"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { academicTableReferences, resolveAcademicTables } from "./academic-table-resolution.mjs";
import { parsePrerequisiteExpression } from "./prerequisite-resolution.mjs";
import {
  buildPrerequisiteContext,
  courseCanFillSlot,
  courseCodeForMapItem,
  evaluateCoursePrerequisites,
  prerequisiteCourseReferences,
  prerequisiteExplanation,
  prerequisiteStateForMapItem,
  PREREQUISITE_STATUS_TEXT,
} from "./prerequisite-ui.mjs";
import { permittedByRestrictions, restrictionsForProgram } from "./restriction-resolution.mjs";
import { hasProgramPlanningChanges, pathContextTransition, pathTransitionDiscardsPlan, programContextTransition, toggleCompletedCourse } from "./planner-context.mjs";
import {
  attachPlacementToOfficialOrigin,
  buildActivePlanProjection,
  createCoursePlacementState,
  detachPlacementFromOfficialOrigin,
  placeCourse,
  prunePlacementsForPath,
  removeCoursePlacement,
} from "./course-placement.mjs";
import { carryCsFirstSemesterChoices, changeCsChoice, csChoiceOrigin, csChoiceSelection, csFirstSemesterChoice, defaultCsIntroChoice } from "./cs-first-semester-choices.mjs";
import StructuredRequirementView from "./structured-requirement-view";
import MinorsBrowser from "./minors-browser";
import CatalogueBrowser from "./catalogue-browser";
import { minorCourseListings } from "./catalogue-search.mjs";
import { useMobileCourseSheet } from "./mobile-course-sheet";
import { majorOverlap } from "./minor-browser-data.mjs";
import { studentFacingReview } from "./student-facing-language.mjs";
import {
  activePlannedCourseOccurrences,
  ADMISSION_COHORTS,
  createStructuredPlannerState,
  electiveSlotContext,
  minorScopeForProgram,
  selectableCandidates,
  setAdmissionCohort,
  pruneStructuredPlannerForRows,
  structuredPlannerIdentitiesForRows,
  structuredPathOptions,
  structuredProgramRows,
  updateRequirementSelection,
} from "./structured-requirements.mjs";

export type CourseRecord = { code: string; name: string; description: string; sections: string[]; prerequisites: string[]; corequisites: string[]; antirequisites: string[]; restrictions: string[]; source: string; requisite_text?: string; custom_requisites?: string[]; grade_basis?: string; gpa_weight?: string; course_count?: string; calendar_course_verified?: boolean; catalog_requisites_pdf?: string; topic_tags_inferred?: string[] };
type EvidenceLink = { text: string; url: string };
type EvidenceBlock = { text: string; course_codes: string[]; links?: EvidenceLink[] };
type AtlasSemester = { number: number; blocks: EvidenceBlock[] };
type AtlasSequence = { period: string; context: string[]; audience_label?: string; semesters: AtlasSemester[]; period_blocks: EvidenceBlock[]; display_mode: "semester" | "published_period"; path_key: string; path_label: string };
type AtlasProgram = { id: string; name: string; title: string; source: string; sequences: AtlasSequence[]; structured_requirements?: any; curriculum_paths?: { key: string; label: string; missing_terms: number[] }[] };
type MinorOption = { text: string; course_codes: string[] };
type MinorGroup = { label: string; options: MinorOption[] };
export type AtlasMinor = { name: string; title: string; required_course_count: number | null; exclusions: string[]; groups: MinorGroup[]; notes: string[]; source: string; structured_requirements?: any };
type AtlasTable = { name: string; title: string; course_codes: string[]; rules: string[]; groups: { label: string; course_codes: string[] }[]; source: string; structured_candidates?: any[] };
type RestrictionClause = { text: string; status: "enforced" | "conditional" | "informational" | "unresolved"; categories: string[]; explicit_codes: string[]; prefixes: string[]; ranges: { prefix: string; minimum: number; maximum: number }[]; exceptions: string[]; conditions: { admission?: { year: number; direction: string }; scopes: string[] } };
type RestrictionRule = { program_label: string; text: string; source: string; association_status: "exact" | "alias" | "grouped" | "unresolved"; matched_programs: string[]; unresolved_parts: string[]; clauses: RestrictionClause[] };
type SharedRequirement = { label: string; source: string; course_codes?: string[]; restrictions: RestrictionRule[] };
type Compatibility = { program: string; minor: string; status: string };
type UnresolvedReference = { code: string; classification: string; occurrences: { page: string; source_url: string; text: string }[] };
type AtlasDataset = { programs: AtlasProgram[]; program_names?: string[]; minors: AtlasMinor[]; program_tables: AtlasTable[]; compatibility: Compatibility[]; shared_requirements: Record<string, SharedRequirement>; unresolved_references: UnresolvedReference[] };
type MapItem = { id: string; code: string; name: string; type: "course" | "slot"; allowedCodes?: string[]; allowedGroups?: Record<string, string>; source?: string; additionalSources?: { label: string; url: string }[]; evidence?: string; restrictions?: RestrictionRule[]; rules?: string[]; structuredInstanceId?: string; originOccurrenceId?: string; officialSemesterKey?: string; definitionId?: string; requirementNode?: any; maximum?: number; openElective?: boolean; unavailableCandidates?: { code?: string; reason?: string; eligibility?: string; evidenceSource?: string }[] };
type MapRow = { key: string; title: string; subtitle: string; items: MapItem[]; requirements?: { occurrence: any; definition: any }[]; pathKey?: string; pathLabel?: string; placement?: any; fallback?: boolean };
type ConnectionLine = { x1: number; y1: number; x2: number; y2: number; from: string; to: string; direction: "incoming" | "outgoing" };

const courseUrls = ["data/electives.json", "electives.json"];
const atlasUrls = ["data/course-atlas.json", "course-atlas.json"];
const bootstrapUrl = "data/map-bootstrap.json";

async function loadDataset<T>(urls: string[], signal: AbortSignal, valid: (data: T) => boolean) {
  for (const url of urls) {
    try {
      const response = await fetch(new URL(url, document.baseURI), { signal });
      if (response.ok) {
        const data = await response.json() as T;
        if (valid(data)) return data;
      }
    } catch {
      if (signal.aborted) throw signal.reason;
    }
  }
  throw new Error("Dataset unavailable");
}

const validAtlas = (atlas: AtlasDataset) => Array.isArray(atlas?.programs) &&
  atlas.programs.some((program) => program.id === "computer-science" && program.structured_requirements) &&
  Array.isArray(atlas.minors) && Array.isArray(atlas.compatibility) && Array.isArray(atlas.program_tables) &&
  Array.isArray(atlas.unresolved_references) && Boolean(atlas.shared_requirements);
const validCourses = (courses: CourseRecord[]) => Array.isArray(courses) && courses.length > 0 &&
  courses.some((course) => course?.code === "CPS 109") &&
  courses.every((course) => Array.isArray(course?.prerequisites) && Array.isArray(course.corequisites) &&
    Array.isArray(course.antirequisites) && Array.isArray(course.restrictions));

async function loadFullMapData(signal: AbortSignal) {
  const [atlas, catalogue] = await Promise.all([
    loadDataset<AtlasDataset>(atlasUrls, signal, validAtlas),
    loadDataset<{ courses: CourseRecord[] }>(courseUrls, signal, (data) => validCourses(data?.courses)),
  ]);
  return { atlas, courses: catalogue.courses };
}

async function loadInitialMapData(signal: AbortSignal) {
  const response = await fetch(new URL(bootstrapUrl, document.baseURI), { signal });
  // The standalone Pages build supplies the bootstrap. Other entry points may
  // serve the original datasets only.
  if (response.status === 404 || (response.ok && response.headers.get("Content-Type")?.includes("text/html"))) {
    return { ...await loadFullMapData(signal), full: true };
  }
  if (!response.ok) throw new Error("Map data unavailable");
  const data = await response.json();
  if (!validAtlas(data?.atlas) || !validCourses(data?.courses)) throw new Error("Invalid map data");
  return { ...data, full: false } as { atlas: AtlasDataset; courses: CourseRecord[]; full: boolean };
}

function courseLookup<Value>(courseMap: Map<string, CourseRecord>, calculate: (course: CourseRecord) => Value) {
  const results = new Map<string, Value>();
  return {
    get(code: string) {
      const course = courseMap.get(code);
      if (!course) return undefined;
      if (!results.has(code)) results.set(code, calculate(course));
      return results.get(code);
    },
  };
}
// Reference-only fallback: show no course choices unless the official list can be verified.
const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const requirementStart = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES\s*[*†¶]*|CORE ELECTIVES?(?:\s+(?:ENGLISH|PHILOSOPHY)\s+GROUP\s*\d+|\s+GROUP\s*\d+|\s+\([^:()]+\))?\s*[*†¶]*|OPEN ELECTIVES?\s*[*†¶]*|REQUIRED GROUP(?:\s*(?:\d+|[IVX]+|PRACTICUM))?(?:\s+\([^:()]+\))?\s*[*†¶]*(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/gi;

function cleanMinorName(name: string) { return name.replace(/\s*\(opens in new window\)\s*/gi, "").trim(); }
function requirementCount(text: string) {
  const numeric = text.match(/\b(\d+)\s+(?:courses?|open electives?|of the following)/i)?.[1];
  if (numeric) return Number(numeric);
  const word = text.match(/\b(one|two|three|four|five|six|seven|eight)\s+(?:courses?|open electives?|of the following)/i)?.[1]?.toLowerCase();
  return word ? numberWords[word] : 1;
}
function splitRequirements(text: string) {
  const starts = [...text.matchAll(requirementStart)].map((match) => match.index ?? 0);
  if (!starts.length) return [];
  return starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length).trim());
}
function sharedKey(text: string) {
  if (/Table A|Lower Level Liberal/i.test(text)) return "lower_liberal";
  if (/Table B|Upper Level Liberal/i.test(text)) return "upper_liberal";
  if (/OPEN ELECTIVE/i.test(text)) return "open_elective";
  return "";
}
function slotLabel(text: string) {
  if (/^Core or Open Elective/i.test(text)) return "Core or Open Elective";
  if (/^Upper Liberal or Core Elective/i.test(text)) return "Upper Liberal or Core Elective";
  const key = sharedKey(text);
  if (key === "lower_liberal") return "Lower Liberal";
  if (key === "upper_liberal") return "Upper Liberal";
  if (key === "open_elective") return "Open Elective";
  if (/(?:Aircraft|Avionics|Spacecraft) Stream Core Elective/i.test(text)) return text.match(/(?:Aircraft|Avionics|Spacecraft) Stream Core Elective/i)?.[0] ?? "Stream Core Elective";
  if (/CORE ELECTIVE/i.test(text)) return "Core Elective";
  if (/REQUIRED GROUP/i.test(text)) return text.match(/REQUIRED GROUP\s*\d*/i)?.[0]?.replace(/\s+/g, " ") ?? "Required Group";
  if (/REQUIRED SCIENCE GROUP/i.test(text)) return "Science Course";
  if (/STUDIO COURSE/i.test(text)) return "Studio Course";
  if (/PROFESSION/i.test(text)) return "Professional Elective";
  if (/STREAM ELECTIVE/i.test(text)) return "Stream Elective";
  return "Course Choice";
}
function programRestrictions(program: AtlasProgram, requirement?: SharedRequirement) {
  return requirement ? restrictionsForProgram(program.name, requirement.restrictions) as RestrictionRule[] : [];
}
function programTables(text: string, links: EvidenceLink[], tables: AtlasTable[]) {
  return resolveAcademicTables(academicTableReferences(text, links), tables) as AtlasTable[];
}
function allowedForRequirement(text: string, program: AtlasProgram, atlas: AtlasDataset, courses: CourseRecord[], links: EvidenceLink[] = [], activeContext: string[] = []) {
  const key = sharedKey(text);
  if (key) {
    const shared = atlas.shared_requirements[key];
    const allowed = shared.course_codes ?? [];
    const restrictions = programRestrictions(program, shared);
    return { codes: allowed.filter((code) => { const course = courses.find((item) => item.code === code); return course ? permittedByRestrictions(course, restrictions, activeContext) : false; }), source: shared.source, restrictions, groups: {}, rules: [] };
  }
  const tables = programTables(text, links, atlas.program_tables);
  return { codes: [...new Set(tables.flatMap((table) => table.course_codes))], source: tables[0]?.source, restrictions: [], groups: Object.fromEntries(tables.flatMap((table) => table.groups.flatMap((group) => group.course_codes.map((code) => [code, group.label])))), rules: tables.flatMap((table) => table.rules) };
}
function blocksToItems(blocks: EvidenceBlock[], rowKey: string, program: AtlasProgram, atlas: AtlasDataset, courses: CourseRecord[], courseMap: Map<string, CourseRecord>, activeContext: string[]) {
  const items: MapItem[] = [];
  let pending: { text: string; codes: string[]; source?: string; restrictions: RestrictionRule[]; links: EvidenceLink[] } | null = null;
  const addSlots = (text: string, codes: string[], source?: string, restrictions: RestrictionRule[] = [], groups: Record<string, string> = {}, rules: string[] = []) => {
    let label = slotLabel(text);
    if (/LIBERAL STUDIES/i.test(text) && label === "Course Choice" && codes.length) {
      const records = codes.map((code) => courseMap.get(code)).filter(Boolean) as CourseRecord[];
      if (records.length === codes.length && records.every((record) => record.sections.includes("Lower Liberal Studies"))) label = "Lower Liberal";
      if (records.length === codes.length && records.every((record) => record.sections.includes("Upper Liberal Studies"))) label = "Upper Liberal";
    }
    const count = requirementCount(text);
    for (let index = 1; index <= count; index += 1) items.push({ id: `${rowKey}-${label}-${items.length}-${index}`, code: count > 1 ? `${label} ${index}` : label, name: "Search allowed courses", type: "slot", allowedCodes: [...new Set(codes)], allowedGroups: groups, source, evidence: text, restrictions, rules });
  };
  const flush = () => { if (pending) addSlots(pending.text, pending.codes, pending.source, pending.restrictions); pending = null; };
  for (const block of blocks) {
    const text = block.text.trim();
    if (!text || /^Note:|^Students must/i.test(text)) continue;
    if (pending && /LIBERAL STUDIES/i.test(pending.text) && /Table [AB]|Lower Level Liberal|Upper Level Liberal/i.test(text)) {
      const merged = `${pending.text} ${text}`; const links = [...pending.links, ...(block.links ?? [])]; const allow = allowedForRequirement(merged, program, atlas, courses, links, activeContext); addSlots(merged, allow.codes, allow.source, allow.restrictions, allow.groups, allow.rules); pending = null; continue;
    }
    if (/^CORE ELECTIVE\/OPEN ELECTIVE\s*:/i.test(text)) {
      flush();
      const core = allowedForRequirement(text.replace(/^CORE ELECTIVE\/OPEN ELECTIVE/i, "CORE ELECTIVE"), program, atlas, courses, block.links, activeContext);
      const open = allowedForRequirement("OPEN ELECTIVE: One Open Elective", program, atlas, courses, [], activeContext);
      addSlots(text.replace(/^CORE ELECTIVE\/OPEN ELECTIVE/i, "Core or Open Elective"), [...core.codes, ...open.codes], core.source ?? open.source, [...core.restrictions, ...open.restrictions], core.groups, core.rules);
      const item = items.at(-1); if (item && open.source && open.source !== item.source) item.additionalSources = [{ label: "Official TMU Open Elective rules", url: open.source }];
      continue;
    }
    if (/^LIBERAL STUDIES\/CORE ELECTIVE\s*:/i.test(text)) {
      flush();
      const liberal = allowedForRequirement("LIBERAL STUDIES: One course from Table B - Upper Level Liberal Studies", program, atlas, courses, [], activeContext);
      const core = allowedForRequirement(text.replace(/^LIBERAL STUDIES\/CORE ELECTIVE/i, "CORE ELECTIVE"), program, atlas, courses, block.links, activeContext);
      addSlots(text.replace(/^LIBERAL STUDIES\/CORE ELECTIVE/i, "Upper Liberal or Core Elective"), [...liberal.codes, ...core.codes], liberal.source, [...liberal.restrictions, ...core.restrictions], core.groups, core.rules);
      const item = items.at(-1); if (item && core.source && core.source !== item.source) item.additionalSources = [{ label: "Official TMU Core Elective table", url: core.source }];
      continue;
    }
    const requirements = splitRequirements(text);
    if (requirements.length) {
      flush();
      for (const requirement of requirements) {
        const allow = allowedForRequirement(requirement, program, atlas, courses, block.links, activeContext);
        if (allow.codes.length || sharedKey(requirement) || /Table\s+[IVX]+/i.test(requirement)) addSlots(requirement, allow.codes, allow.source, allow.restrictions, allow.groups, allow.rules);
        else pending = { text: requirement, codes: [], source: program.source, restrictions: [], links: block.links ?? [] };
      }
      continue;
    }
    if (pending && /^[A-Z][A-Za-z0-9 /&()'-]+\s*:\s*$/.test(text)) { flush(); continue; }
    const codes = block.course_codes ?? [];
    if (!codes.length || /^\*|^†|^‡/.test(text)) continue;
    if (pending) { pending.codes.push(...codes); continue; }
    if (codes.length > 1 || /\bOR\b/i.test(text)) { addSlots(text, codes, program.source); continue; }
    const code = codes[0]; if (!text.startsWith(code)) continue;
    const record = courseMap.get(code);
    items.push({ id: `${rowKey}-${code}`, code, name: record?.name ?? text.slice(code.length).replace(/^[*†‡\s-]+/, ""), type: "course", source: record?.source });
  }
  flush();
  return items.filter((item, index, all) => item.type === "slot" || all.findIndex((candidate) => candidate.type === "course" && candidate.code === item.code) === index);
}
export default function Home() {
  const [atlas, setAtlas] = useState<AtlasDataset | null>(null);
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [initialAttempt, setInitialAttempt] = useState(0);
  const [initialError, setInitialError] = useState(false);
  const [fullAttempt, setFullAttempt] = useState(0);
  const [fullError, setFullError] = useState(false);
  const [fullReady, setFullReady] = useState(false);
  const [programId, setProgramId] = useState("computer-science");
  const [pathKey, setPathKey] = useState("");
  const [minorName, setMinorName] = useState("");
  const [view, setView] = useState<"map" | "minors" | "search">("map");
  const [searchTrail, setSearchTrail] = useState<string[]>([]);
  const searchCode = searchTrail.at(-1) ?? "";
  const inspectSearchResult = useCallback((code: string) => setSearchTrail(code ? [code] : []), []);
  const [dark, setDark] = useState(false);
  const [eligibility, setEligibility] = useState(false);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [selected, setInspectedItem] = useState<MapItem | null>(null);
  const [previousCourses, setPreviousCourses] = useState<MapItem[]>([]);
  const setSelected = useCallback((item: MapItem | null) => {
    setPreviousCourses([]);
    setInspectedItem(item);
  }, []);
  const [pendingProgramId, setPendingProgramId] = useState<string | null>(null);
  const [pendingPathKey, setPendingPathKey] = useState<string | null>(null);
  const programCancelRef = useRef<HTMLButtonElement>(null);
  const pathCancelRef = useRef<HTMLButtonElement>(null);
  const pathSelectRef = useRef<HTMLSelectElement>(null);
  const [query, setQuery] = useState("");
  const [slotSelections, setSlotSelections] = useState<Record<string, string>>({});
  const [structuredPlanner, setStructuredPlanner] = useState<any>(() => createStructuredPlannerState());
  const [placements, setPlacements] = useState<Record<string, any>>(() => createCoursePlacementState());
  const [placementTarget, setPlacementTarget] = useState<string | null>(null);
  const [pendingPlacement, setPendingPlacement] = useState<string | null>(null);
  const [minorPanel, setMinorPanel] = useState(false);
  const [connectionLines, setConnectionLines] = useState<ConnectionLine[]>([]);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapDetailsRef = useRef<HTMLElement>(null);
  const courseBackdropRef = useRef<HTMLDivElement>(null);
  const courseOpenerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    loadInitialMapData(signal)
      .then(({ atlas: atlasData, courses: courseData, full }) => {
        if (controller.signal.aborted) return;
        const computerScience = atlasData.programs.find((item) => item.id === "computer-science");
        const codes = new Set(courseData.map((course) => course.code));
        setStructuredPlanner((current: any) => defaultCsIntroChoice(current, computerScience, codes));
        setAtlas(atlasData);
        setCourses(courseData);
        setFullReady(full);
      })
      .catch(() => { if (!controller.signal.aborted) setInitialError(true); });
    return () => controller.abort();
  }, [initialAttempt]);

  const mapReady = Boolean(atlas);
  useEffect(() => {
    if (!mapReady || fullReady) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    loadFullMapData(signal).then(({ atlas: fullAtlas, courses: fullCourses }) => {
      if (controller.signal.aborted) return;
      setAtlas(fullAtlas);
      setCourses(fullCourses);
      setFullReady(true);
    }).catch(() => { if (!controller.signal.aborted) setFullError(true); });
    return () => controller.abort();
  }, [mapReady, fullReady, fullAttempt]);

  const courseMap = useMemo(() => new Map(courses.map((course) => [course.code, course])), [courses]);
  const catalogueCodes = useMemo(() => new Set(courses.map((course) => course.code)), [courses]);
  const programNames = useMemo(() => atlas?.program_names ?? atlas?.programs.map((item) => item.name) ?? [], [atlas]);
  const unresolvedReferences = useMemo(() => atlas?.unresolved_references ?? [], [atlas]);
  const parsedPrerequisites = useMemo(() => courseLookup(courseMap, (course) =>
    course.prerequisites.map((source) => parsePrerequisiteExpression(source, catalogueCodes, {
      programNames, unresolvedReferences, dependentCourseCode: course.code,
    }))), [catalogueCodes, courseMap, programNames, unresolvedReferences]);
  const program = atlas?.programs.find((item) => item.id === programId) ?? atlas?.programs.find((item) => item.name === "Computer Science") ?? atlas?.programs[0];
  const pathOptions = useMemo(() => { if (!program) return []; const structured = structuredPathOptions(program).filter((option: { label: string }) => !/common/i.test(option.label)); if (structured.length) return structured; const options = new Map<string, string>(); for (const sequence of program.sequences) if (!/common/i.test(sequence.path_label)) options.set(sequence.path_key, sequence.path_label); if (!options.size) options.set("all", program.name); return [...options].map(([key, label]) => ({ key, label })); }, [program]);
  const activePathKey = pathOptions.some((option) => option.key === pathKey) ? pathKey : pathOptions[0]?.key ?? "all";
  const activePath = pathOptions.find((option) => option.key === activePathKey)?.label ?? activePathKey;
  const missingPathTerms = program?.curriculum_paths?.find(({ key }) => key === activePathKey)?.missing_terms ?? [];
  const prerequisiteContext = useMemo(() => buildPrerequisiteContext({ catalogueCodes, programNames, activeProgram: program?.name ?? "", activePath, completedCourses: completed }), [activePath, catalogueCodes, completed, program?.name, programNames]);
  const prerequisiteStatuses = useMemo(() => courseLookup(courseMap, (course) =>
    evaluateCoursePrerequisites(parsedPrerequisites.get(course.code), prerequisiteContext)), [courseMap, parsedPrerequisites, prerequisiteContext]);
  const sequences = useMemo(() => { if (!program) return []; const exact = program.sequences.filter((sequence) => sequence.path_key === activePathKey); const common = program.sequences.filter((sequence) => /common/i.test(sequence.path_label)); const selectedSequences = [...common, ...exact].length ? [...common, ...exact] : program.sequences; return selectedSequences.filter((sequence, index, all) => all.findIndex((candidate) => candidate.period === sequence.period && candidate.path_key === sequence.path_key) === index); }, [activePathKey, program]);
  const rows = useMemo<MapRow[]>(() => {
    if (!program || !atlas) return [];
    if (program.structured_requirements) return structuredProgramRows(program, activePathKey).map((row: any) => ({ ...row, items: [] }));
    return sequences.flatMap((sequence) => { const activeContext = [sequence.path_label, sequence.audience_label, ...sequence.context]; return sequence.semesters.length ? sequence.semesters.map((semester) => { const key = `${sequence.path_key}-${sequence.period}-${semester.number}`; return { key, title: `Semester ${semester.number}`, subtitle: `Year ${Math.ceil(semester.number / 2)}`, items: blocksToItems(semester.blocks, key, program, atlas, courses, courseMap, activeContext), fallback: true }; }) : (() => { const key = `${sequence.path_key}-${sequence.period}`; return [{ key, title: sequence.period, subtitle: "Published together by TMU", items: blocksToItems(sequence.period_blocks, key, program, atlas, courses, courseMap, activeContext), fallback: true }]; })(); }).filter((row, index, all) => all.findIndex((candidate) => candidate.title === row.title && JSON.stringify(candidate.items) === JSON.stringify(row.items)) === index);
  }, [activePathKey, atlas, courseMap, courses, program, sequences]);

  const compatibleMinors = useMemo(() => { if (!atlas || !program) return []; const statuses = new Map(atlas.compatibility.filter((item) => item.program === program.name).map((item) => [item.minor, item.status])); return atlas.minors.filter((minor) => statuses.get(minor.name) !== "officially_excluded"); }, [atlas, program]);
  const activeMinorName = compatibleMinors.some((minor) => minor.name === minorName) ? minorName : "";
  const minor = useMemo(() => {
    const selectedMinor = compatibleMinors.find((item) => item.name === activeMinorName);
    return selectedMinor && { ...selectedMinor, structured_requirements: minorScopeForProgram(selectedMinor.structured_requirements, program?.id) };
  }, [activeMinorName, compatibleMinors, program?.id]);
  const minorCodes = useMemo(() => new Set<string>(minor?.structured_requirements?.groups?.flatMap((group: any) => group.candidates?.map((candidate: any) => candidate.course_code).filter(Boolean) ?? []) ?? minor?.groups.flatMap((group) => group.options.flatMap((option) => option.course_codes)) ?? []), [minor]);
  const requirementOptions = useMemo(() => ({
    atlas, courses, courseMap, program, activeContext: [activePath], admissionCohort: structuredPlanner.admissionCohort,
  }), [activePath, atlas, courseMap, courses, program, structuredPlanner.admissionCohort]);
  const structuredOfficialCourses = useMemo(() => rows.flatMap((row) => (row.requirements ?? []).flatMap(({ occurrence, definition }) => activePlannedCourseOccurrences(definition, occurrence.id, structuredPlanner, {
    ...requirementOptions, activePath: row.pathLabel ?? activePath, slotContext: electiveSlotContext(row),
  }).map((entry: any) => ({ ...entry, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id })))), [activePath, requirementOptions, rows, structuredPlanner]);
  const legacyOfficialCourses = useMemo(() => rows.flatMap((row) => row.items.flatMap((item) => { const code = item.type === "course" ? item.code : slotSelections[item.id]; return code ? [{ code, semesterKey: row.key, semesterLabel: row.title, occurrenceId: item.id, definitionId: item.id, renderId: item.id, sourceKind: item.type === "course" ? "fixed" : "selected" }] : []; })), [rows, slotSelections]);
  const activePlan = useMemo(() => buildActivePlanProjection({ officialCourses: structuredOfficialCourses, legacyCourses: legacyOfficialCourses, placements }), [legacyOfficialCourses, placements, structuredOfficialCourses]);
  const hiddenCourseRenderIds = useMemo(() => { const hidden = new Set<string>(); for (const placement of Object.values(placements) as any[]) if (placement.kind === "moved" && placement.origin?.renderId) hidden.add(placement.origin.renderId); for (const conflict of activePlan.conflicts) conflict.origins.slice(1).forEach((origin: any) => hidden.add(origin.renderId)); return hidden; }, [activePlan.conflicts, placements]);
  const displayedItems = useMemo(() => activePlan.visible.map((entry: any) => ({ id: entry.renderId ?? `placement-${entry.code}`, code: entry.code, name: courseMap.get(entry.code)?.name ?? entry.code, type: "course" as const })), [activePlan.visible, courseMap]);
  const selectedRecord = selected?.type === "course" ? courseMap.get(selected.code) : undefined;
  const selectedParsedPrerequisites = useMemo(() => selectedRecord ? parsedPrerequisites.get(selectedRecord.code) ?? [] : [], [parsedPrerequisites, selectedRecord]);
  const selectedPrerequisiteStatus = selectedRecord ? prerequisiteStatuses.get(selectedRecord.code) ?? "none" : "none";
  const selectedExplanation = useMemo(() => prerequisiteExplanation(selectedParsedPrerequisites, completed), [completed, selectedParsedPrerequisites]);
  const directBefore = useMemo(() => prerequisiteCourseReferences(selectedParsedPrerequisites), [selectedParsedPrerequisites]);
  const directAfter = useMemo(() => selected?.type === "course" ? displayedItems.flatMap((item) => { const code = courseCodeForMapItem(item, slotSelections); return code && prerequisiteCourseReferences(parsedPrerequisites.get(code)).includes(selected.code) ? [code] : []; }) : [], [displayedItems, parsedPrerequisites, selected, slotSelections]);
  const focusedCode = selected?.type === "course" ? selected.code : null;
  const courseFocus = (code: string) => {
    if (!focusedCode) return undefined;
    if (code === focusedCode) return "selected";
    return directBefore.includes(code) || directAfter.includes(code) ? "connected" : "unrelated";
  };
  const clearCourseFocus = useCallback(() => {
    setSelected(null);
    courseOpenerRef.current?.focus({ preventScroll: true });
  }, [setSelected]);
  const closeAddCourse = useCallback(() => {
    setPlacementTarget(null);
    setPendingPlacement(null);
    setQuery("");
    courseOpenerRef.current?.focus({ preventScroll: true });
  }, []);
  const cancelPathSwitch = useCallback(() => {
    setPendingPathKey(null);
    pathSelectRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (view !== "map" || (!pendingProgramId && !pendingPathKey && !focusedCode && !placementTarget)) return;
    if (pendingProgramId) programCancelRef.current?.focus({ preventScroll: true });
    if (pendingPathKey) pathCancelRef.current?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (pendingProgramId) setPendingProgramId(null);
      else if (pendingPathKey) cancelPathSwitch();
      else if (placementTarget) closeAddCourse();
      else clearCourseFocus();
      event.preventDefault();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [view, focusedCode, pendingProgramId, pendingPathKey, placementTarget, cancelPathSwitch, clearCourseFocus, closeAddCourse]);
  const slotResults = useMemo(() => { if (selected?.type !== "slot" || !selected.allowedCodes?.length) return []; const allowed = new Set(selected.allowedCodes); const normalized = query.trim().toLowerCase(); return courses.filter((course) => allowed.has(course.code)).filter((course) => !normalized || `${course.code} ${course.name} ${(course.topic_tags_inferred ?? []).join(" ")}`.toLowerCase().includes(normalized)).sort((a, b) => Number(minorCodes.has(b.code)) - Number(minorCodes.has(a.code)) || a.code.localeCompare(b.code)).slice(0, 30); }, [courses, minorCodes, query, selected]);

  useLayoutEffect(() => {
    const container = mapRef.current;
    if (!container || selected?.type !== "course") { setConnectionLines([]); return; }
    const draw = () => {
      const bounds = container.getBoundingClientRect();
      const originNode = container.querySelector<HTMLElement>(`.course-node[data-code="${CSS.escape(selected.code)}"]`);
      // Use the visible part of each tile so endpoints stay inside independently scrolling tracks.
      const visibleTile = (node: HTMLElement) => {
        const tile = node.getBoundingClientRect();
        const track = node.closest(".semester-courses")?.getBoundingClientRect() ?? bounds;
        const left = Math.max(tile.left, track.left) - bounds.left;
        const right = Math.min(tile.right, track.right) - bounds.left;
        if (right - left < 1) return null;
        return { x: (left + right) / 2, y: tile.top - bounds.top + tile.height / 2, halfWidth: (right - left) / 2, halfHeight: tile.height / 2 };
      };
      const origin = originNode && visibleTile(originNode);
      if (!origin) { setConnectionLines([]); return; }
      const edge = (a: NonNullable<ReturnType<typeof visibleTile>>, b: NonNullable<ReturnType<typeof visibleTile>>) => {
        const dx = b.x - a.x, dy = b.y - a.y;
        if (!dx && !dy) return a;
        const ratio = Math.min(a.halfWidth / Math.abs(dx), a.halfHeight / Math.abs(dy));
        return { x: a.x + dx * ratio, y: a.y + dy * ratio };
      };
      const lines: ConnectionLine[] = [];
      for (const node of container.querySelectorAll<HTMLElement>(".course-node[data-code]")) {
        const code = node.dataset.code ?? "";
        if (!code || code === selected.code) continue;
        const incoming = (node.dataset.codes ?? code).split(",").some((candidate) => directBefore.includes(candidate));
        const outgoing = directAfter.includes(code);
        if (!incoming && !outgoing) continue;
        const target = visibleTile(node);
        if (!target) continue;
        const a = edge(origin, target), b = edge(target, origin);
        if (incoming) lines.push({ x1: b.x, y1: b.y, x2: a.x, y2: a.y, from: code, to: selected.code, direction: "incoming" });
        if (outgoing) lines.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, from: selected.code, to: code, direction: "outgoing" });
      }
      setConnectionLines(lines);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(container);
    container.querySelectorAll(".semester-courses").forEach((track) => observer.observe(track));
    window.addEventListener("resize", draw);
    container.addEventListener("scroll", draw, true);
    return () => {

      observer.disconnect();
      window.removeEventListener("resize", draw);
      container.removeEventListener("scroll", draw, true);
    };
  }, [directAfter, directBefore, rows, selected, activePlan]);

  const applyContextState = (next: any) => { setProgramId(next.programId); setPathKey(next.pathKey); setMinorName(next.minorName); setCompleted(next.completed); setSlotSelections(next.slotSelections); setStructuredPlanner(next.structuredPlanner); setPlacements(next.placements); setSelected(next.selected); setMinorPanel(next.minorPanel); setQuery(next.query); setPlacementTarget(next.placementTarget); setPendingPlacement(next.pendingPlacement); };
  const contextSnapshot = () => ({ programId: program?.id ?? programId, pathKey: activePathKey, minorName, completed, slotSelections, structuredPlanner, placements, selected, minorPanel, query, placementTarget, pendingPlacement });
  const switchProgram = (id: string) => {
    const current = contextSnapshot();
    const next = programContextTransition(current, id);
    if (next !== current) {
      const target = atlas?.programs.find((item) => item.id === id);
      applyContextState({ ...next, structuredPlanner: defaultCsIntroChoice(next.structuredPlanner, target, catalogueCodes) });
    }
    setPendingProgramId(null);
  };
  const chooseProgram = (id: string) => {
    if (id === (program?.id ?? programId)) return;
    setPendingPathKey(null);
    if (hasProgramPlanningChanges(contextSnapshot())) setPendingProgramId(id);
    else switchProgram(id);
  };
  const choosePath = (nextPathKey: string, confirmed = false) => {
    if (!program || nextPathKey === activePathKey) return;
    setPendingProgramId(null);
    const nextRows = structuredProgramRows(program, nextPathKey).map((row: any) => ({ ...row, items: [] }));
    const nextPathLabel = structuredPathOptions(program).find((option: any) => option.key === nextPathKey)?.label ?? nextPathKey;
    const optionsForRow = (row: any) => ({ atlas, courses, program, activeContext: [row.pathLabel ?? nextPathLabel], admissionCohort: ADMISSION_COHORTS.UNSPECIFIED, courseMap });
    const identities = structuredPlannerIdentitiesForRows(nextRows, structuredPlanner, optionsForRow);
    const currentIdentities = structuredPlannerIdentitiesForRows(rows, structuredPlanner, (row: any) => ({ atlas, courses, program, activeContext: [row.pathLabel ?? activePath], admissionCohort: structuredPlanner.admissionCohort, courseMap }));
    const nextStructuredPlanner = carryCsFirstSemesterChoices(structuredPlanner, pruneStructuredPlannerForRows(structuredPlanner, identities, { resetCohort: true, previousIdentities: currentIdentities }), program.id, rows, nextRows);
    const nextPrerequisiteContext = buildPrerequisiteContext({ catalogueCodes, programNames, activeProgram: program.name, activePath: nextPathLabel, completedCourses: completed });
    const nextPrerequisiteStatuses = courseLookup(courseMap, (course) =>
      evaluateCoursePrerequisites(parsedPrerequisites.get(course.code), nextPrerequisiteContext));
    const semesterKeyMap = new Map(rows.flatMap((currentRow) => { const matches = nextRows.filter((nextRow: any) => currentRow.placement?.term === nextRow.placement?.term && currentRow.placement?.term_kind === nextRow.placement?.term_kind); return matches.length === 1 ? [[currentRow.key, matches[0].key]] : []; }));
    const nextOfficialOrigins = nextRows.flatMap((row: any) => (row.requirements ?? []).flatMap(({ occurrence, definition }: any) => activePlannedCourseOccurrences(definition, occurrence.id, nextStructuredPlanner, {
      ...optionsForRow(row), activePath: row.pathLabel ?? nextPathLabel, slotContext: electiveSlotContext(row),
    }).map((entry: any) => ({ ...entry, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id }))));
    const nextPlacements = prunePlacementsForPath(placements, { validSemesterKeys: new Set(nextRows.map((row: any) => row.key)), semesterKeyMap, nextOfficialOrigins, prerequisiteStatuses: nextPrerequisiteStatuses });
    const next = pathContextTransition(contextSnapshot(), nextPathKey, { structuredPlanner: nextStructuredPlanner, placements: nextPlacements, slotSelections: {} });
    if (!confirmed && pathTransitionDiscardsPlan(contextSnapshot(), next)) {
      setPendingPathKey(nextPathKey);
      return;
    }
    applyContextState(next);
    setPendingPathKey(null);
    if (confirmed) pathSelectRef.current?.focus({ preventScroll: true });
  };
  const chooseItem = (item: MapItem) => { setSelected(item); setQuery(""); };
  const courseInspectionItem = (code: string, id = `catalogue-${code}`): MapItem => {
    const course = courseMap.get(code);
    return { id, code, name: course?.name ?? "Catalogue details unavailable", type: "course", source: course?.source };
  };
  const openCourse = (code: string) => chooseItem(courseInspectionItem(code));
  const followCourseLink = (code: string, browse: boolean) => {
    if (browse) setSearchTrail((trail) => [...trail, code]);
    else if (selected?.type === "course") {
      setPreviousCourses((trail) => [...trail, selected]);
      setInspectedItem(courseInspectionItem(code));
    }
  };
  const backToPreviousCourse = (browse: boolean) => {
    if (browse) setSearchTrail((trail) => trail.slice(0, -1));
    else {
      setInspectedItem(previousCourses.at(-1) ?? null);
      setPreviousCourses((trail) => trail.slice(0, -1));
    }
  };
  const toggleCompleted = (code: string) => setCompleted((previous) => toggleCompletedCourse(previous, code));
  const selectForSlot = (slot: MapItem, course: CourseRecord) => {
    if (slot.structuredInstanceId) {
      const row = rows.find(({ key }) => key === slot.officialSemesterKey);
      if (slot.openElective && !row) return;
      const allowedCodes = slot.openElective && row ? selectableCandidates(slot.requirementNode, {
        ...requirementOptions, activeContext: [row.pathLabel ?? activePath], slotContext: electiveSlotContext(row),
      }).filter((candidate: any) => candidate.selectable).map((candidate: any) => candidate.code) : slot.allowedCodes ?? [];
      const alreadyHere = (structuredPlanner.selections?.[slot.structuredInstanceId] ?? []).includes(course.code);
      const duplicateElsewhere = activePlan.originsByCode.has(course.code) && !alreadyHere;
      if (duplicateElsewhere || !allowedCodes.includes(course.code)) return;
      setStructuredPlanner((current: any) => updateRequirementSelection(current, slot.structuredInstanceId, course.code, slot.maximum ?? 1, allowedCodes));
      if (alreadyHere) setPlacements((current) => detachPlacementFromOfficialOrigin(current, course.code));
      else if (placements[course.code] && slot.officialSemesterKey && slot.definitionId) setPlacements((current) => attachPlacementToOfficialOrigin(current, course.code, { semesterKey: slot.officialSemesterKey, occurrenceId: slot.originOccurrenceId ?? slot.structuredInstanceId, definitionId: slot.definitionId, renderId: `${slot.structuredInstanceId}-${course.code}`, sourceKind: "selected" }));
      return;
    }
    const alreadyHere = slotSelections[slot.id] === course.code;
    if (alreadyHere) { setSlotSelections((current) => { const next = { ...current }; delete next[slot.id]; return next; }); setPlacements((current) => detachPlacementFromOfficialOrigin(current, course.code)); return; }
    if (activePlan.originsByCode.has(course.code) || !courseCanFillSlot(slot, course.code, slotSelections)) return;
    setSlotSelections((current) => ({ ...current, [slot.id]: course.code }));
    if (placements[course.code] && slot.officialSemesterKey) setPlacements((current) => attachPlacementToOfficialOrigin(current, course.code, { semesterKey: slot.officialSemesterKey, occurrenceId: slot.id, definitionId: slot.definitionId ?? slot.id, renderId: slot.id, sourceKind: "selected" }));
    setSelected({ id: `${slot.id}-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source });
  };
  const prerequisiteState = (item: MapItem) => prerequisiteStateForMapItem(item, slotSelections, completed, prerequisiteStatuses);
  const prerequisiteClass = (item: MapItem) => { if (!eligibility) return ""; const status = prerequisiteState(item); return status ? ` prerequisite-${status}` : ""; };
  const selectedSlot = selected?.type === "slot" ? selected : null;
  const selectedSlotCodes = selectedSlot?.structuredInstanceId ? (structuredPlanner.selections?.[selectedSlot.structuredInstanceId] ?? [])
    .filter((code: string) => selectedSlot.allowedCodes?.includes(code)) : selectedSlot ? [slotSelections[selectedSlot.id]].filter(Boolean) : [];
  const unavailableSlotResults = useMemo(() => {
    const candidates = selected?.type === "slot" ? selected.unavailableCandidates ?? [] : [];
    if (!selected?.openElective) return candidates;
    const text = query.trim().toLowerCase();
    if (!text) return [];
    return candidates.filter(({ code }) => `${code ?? ""} ${courseMap.get(code ?? "")?.name ?? ""}`.toLowerCase().includes(text)).slice(0, 30);
  }, [courseMap, query, selected]);
  const placementResults = useMemo(() => { if (!placementTarget) return []; const normalized = query.trim().toLowerCase(); return courses.filter((course) => !normalized || `${course.code} ${course.name} ${(course.topic_tags_inferred ?? []).join(" ")}`.toLowerCase().includes(normalized)).sort((a, b) => a.code.localeCompare(b.code)).slice(0, 40); }, [courses, placementTarget, query]);
  const submitPlacement = (course: CourseRecord, acknowledged = false) => {
    if (!placementTarget) return;
    const officialOrigins = activePlan.originsByCode.get(course.code) ?? [];
    const result = placeCourse({ placements, code: course.code, destinationSemesterKey: placementTarget, officialOrigins, catalogueCodes, prerequisiteStatus: prerequisiteStatuses.get(course.code), manualCheckAcknowledged: acknowledged });
    if (result.status === "confirmation_required") { setPendingPlacement(course.code); return; }
    if (result.status === "placed") { setPlacements(result.placements); setPendingPlacement(null); setQuery(""); }
  };
  const changeCohort = (cohort: string) => {
    const cohortState = setAdmissionCohort(structuredPlanner, cohort, "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/");
    const identities = structuredPlannerIdentitiesForRows(rows, cohortState, (row: MapRow) => ({
      ...requirementOptions, activeContext: [row.pathLabel ?? activePath], admissionCohort: cohort,
    }));
    const nextPlanner = { ...pruneStructuredPlannerForRows(cohortState, identities), scopeAssignments: cohortState.scopeAssignments };
    const retained = new Set(Object.values(nextPlanner.selections ?? {}).flat() as string[]);
    const removed = new Set((Object.values(structuredPlanner.selections ?? {}).flat() as string[]).filter((code) => !retained.has(code)));
    setStructuredPlanner(nextPlanner);
    setPlacements((current) => Object.fromEntries(Object.entries(current).filter(([code, placement]: [string, any]) => !(removed.has(code) && placement.kind === "moved"))));
    setSelected(null); setPlacementTarget(null); setPendingPlacement(null); setQuery("");
  };

  const panelOpen = Boolean(selected || placementTarget || (minorPanel && minor));
  useMobileCourseSheet(view === "map" && (selected?.type === "course" || Boolean(placementTarget)), mapDetailsRef, courseOpenerRef, courseBackdropRef);
  useLayoutEffect(() => {
    const panel = mapDetailsRef.current;
    if (!panel || (!focusedCode && !placementTarget)) return;
    panel.scrollTo(0, 0);
    if (panel.contains(document.activeElement) || (panel.getAttribute("aria-modal") === "true" && document.activeElement === document.body)) {
      panel.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [focusedCode, placementTarget]);
  const overlap = useMemo(() => majorOverlap(rows, {
    atlas, courses, courseMap, program, activeContext: [activePath], admissionCohort: structuredPlanner.admissionCohort,
  }), [activePath, atlas, courseMap, courses, program, rows, structuredPlanner.admissionCohort]);
  const searchRecord = courseMap.get(searchCode);
  const catalogueDependents = useMemo(() => searchCode ? courses.filter((course) =>
    prerequisiteCourseReferences(parsedPrerequisites.get(course.code)).includes(searchCode)
  ).map((course) => course.code) : [], [courses, parsedPrerequisites, searchCode]);
  const changeView = (next: typeof view) => {
    if (next === view) return;
    setSelected(null);
    setMinorPanel(false);
    setPlacementTarget(null);
    setPendingPlacement(null);
    setPendingProgramId(null);
    setPendingPathKey(null);
    setQuery("");
    inspectSearchResult("");
    setView(next);
  };
  const retryInitial = () => { setInitialError(false); setInitialAttempt((attempt) => attempt + 1); };
  const retryFull = () => { setFullError(false); setFullAttempt((attempt) => attempt + 1); };
  const dataNotice = initialError
    ? <p role="alert">The program map could not load. <button type="button" onClick={retryInitial}>Retry</button></p>
    : fullError
      ? <p role="alert">The full catalogue and program list could not load. <button type="button" onClick={retryFull}>Retry</button></p>
      : <p role="status">{!mapReady ? "Loading programs…" : view === "map" ? "Loading other majors and minors. The Computer Science map is ready." : view === "search" ? "Course codes and titles are ready. Loading full descriptions and minor listings…" : "Loading minor requirements…"}</p>;
  const searchField = (entries?: string[]) => !Array.isArray(entries)
    ? "Data unavailable in the loaded catalogue."
    : entries.join("; ") || "None listed in the catalogue record.";
  const searchRelationships = searchRecord && <div className="catalogue-relationships">
    <h4>Where this course is listed</h4>
    <p><strong>{program?.name ?? "Selected major"}</strong>{program && activePath ? ` · ${activePath}` : ""}</p>
    {overlap.placements.has(searchCode)
      ? <ul>{[...overlap.placements.get(searchCode)!].map((label: string) => <li key={label}>{label}</li>)}</ul>
      : <p>No verified required-course or core-elective listing for this path.</p>}
    <h4>Minors</h4>
    {(() => {
      const listings = minorCourseListings(atlas?.minors ?? [], searchCode);
      return listings.length ? <ul>{listings.map(({ name, required }) =>
        <li key={name}>{cleanMinorName(name)} · {required ? "Required course" : "Listed option"}</li>)}</ul>
        : <p>{fullReady ? "No listing found in the loaded minor groups." : fullError ? "Minor listings are unavailable. Retry loading the catalogue to see them." : "Loading minor listings…"}</p>;
    })()}
    <p>Check the official rules for eligibility and whether the course can count toward both credentials.</p>
  </div>;
  const courseLinks = (codes: string[], browse: boolean, empty: string) => codes.length ?
    <span className="prerequisite-links">{codes.map((code) => courseMap.has(code)
      ? <button key={code} type="button" onClick={() => followCourseLink(code, browse)}>{code}{!browse && completed.has(code) ? " — completed" : ""}</button>
      : <span key={code}>{code}</span>)}</span> : empty;
  function renderCourseDetails(selected: MapItem, browse = false) {
    const record = browse ? courseMap.get(selected.code) : selectedRecord;
    return <>{!browse && <button className="panel-close" type="button" onClick={clearCourseFocus}>Close</button>}{(browse ? searchTrail.length > 1 : previousCourses.length > 0) && <button className="previous-course" type="button" onClick={() => backToPreviousCourse(browse)}>Back to previous course</button>}<p className="panel-label">Course details</p><h3>{selected.code}</h3><p className="panel-course-name">{selected.name}</p>{!browse && <><button className="completion-control" type="button" aria-pressed={completed.has(selected.code)} onClick={() => toggleCompleted(selected.code)}>{completed.has(selected.code) ? "Remove completed" : "Mark completed"}</button>{placements[selected.code] && <div className="placement-controls"><strong>{placements[selected.code].kind === "moved" ? `Moved from ${placements[selected.code].origin?.semesterLabel ?? "official semester"}` : "Extra course"}</strong><label>Move to semester<select aria-label={`Move ${selected.code} to semester`} value={placements[selected.code].destinationSemesterKey} onChange={(event) => { const course = courseMap.get(selected.code); if (!course) return; const result = placeCourse({ placements, code: course.code, destinationSemesterKey: event.target.value, officialOrigins: activePlan.originsByCode.get(course.code) ?? [], catalogueCodes, prerequisiteStatus: prerequisiteStatuses.get(course.code), manualCheckAcknowledged: placements[selected.code].manualCheckAcknowledged }); if (result.status === "placed") setPlacements(result.placements); }}>{rows.filter((row) => /^Semester \d+$/.test(row.title)).map((row) => <option key={row.key} value={row.key}>{row.title}</option>)}</select></label><button type="button" aria-label={`Remove ${selected.code} from plan`} onClick={() => { setPlacements((current) => removeCoursePlacement(current, selected.code)); setSelected(null); }}>Remove from plan</button><p>Removing a moved required course restores it to its official semester.</p></div>}</>}<p className="panel-copy">{record?.description || (browse ? fullReady || fullError ? "Description unavailable in the loaded catalogue." : "Loading the course description…" : "")}</p>{!browse && <section className={`prerequisite-summary prerequisite-${selectedPrerequisiteStatus}`} aria-label={`Prerequisite status: ${PREREQUISITE_STATUS_TEXT[selectedPrerequisiteStatus]}`}><strong>Prerequisite status</strong><p>{PREREQUISITE_STATUS_TEXT[selectedPrerequisiteStatus]}</p></section>}<dl><div><dt>Official prerequisite text</dt><dd>{browse ? searchField(record?.prerequisites) : selectedRecord?.prerequisites.join("; ") || "No prerequisites listed."}</dd></div>{!browse && selectedExplanation.logic.length > 0 && <div><dt>How the requirements combine</dt><dd>{selectedExplanation.logic.map((entry, index) => <p key={index}>{entry.text}</p>)}</dd></div>}{!browse && <>{selectedExplanation.missingCourses.length > 0 && <div><dt>Missing known course requirements</dt><dd>{selectedExplanation.missingCourses.join(", ")}<small>AND/OR choices are shown above; not every listed course is necessarily required.</small></dd></div>}{selectedExplanation.satisfiedCourses.length > 0 && <div><dt>Satisfied known course requirements</dt><dd>{selectedExplanation.satisfiedCourses.join(", ")}</dd></div>}{selectedExplanation.manualConditions.length > 0 && <div><dt>Requirements to check manually</dt><dd>{selectedExplanation.manualConditions.map((condition, index) => <p key={`${condition.category}-${index}`}><strong>{condition.label}:</strong> {condition.text}</p>)}</dd></div>}{selectedExplanation.unknownReferences.length > 0 && <div><dt>Courses not found in the current catalogue</dt><dd>{selectedExplanation.unknownReferences.map((reference, index) => <p className="unknown-reference" key={`${reference.code}-${index}`}>{reference.code} — check this official course reference manually.</p>)}</dd></div>}{selectedExplanation.warnings.length > 0 && <div><dt>Items to check manually</dt><dd>{selectedExplanation.warnings.map((warning) => <p key={warning}>{warning}</p>)}</dd></div>}{selectedExplanation.annotations.length > 0 && <div><dt>Relevant source notes</dt><dd>{selectedExplanation.annotations.map((annotation) => <p key={annotation}>{annotation}</p>)}</dd></div>}</>}<div><dt>Corequisites</dt><dd>{browse ? searchField(record?.corequisites) : selectedRecord?.corequisites.join("; ") || "None listed"}</dd></div><div><dt>Antirequisites</dt><dd>{browse ? searchField(record?.antirequisites) : selectedRecord?.antirequisites.join("; ") || "None listed"}</dd></div><div><dt>Restrictions and notes</dt><dd>{browse ? searchField(record?.restrictions) : selectedRecord?.restrictions.join(" ") || "No restriction listed"}</dd></div>{browse && Boolean(record?.custom_requisites?.length) && <div><dt>Other requisites</dt><dd>{record?.custom_requisites?.join("; ")}</dd></div>}<div><dt>Requires</dt><dd>{courseLinks(browse ? prerequisiteCourseReferences(parsedPrerequisites.get(selected.code)) : directBefore, browse, "No known catalogue course references")}</dd></div><div><dt>Prerequisite for</dt><dd>{courseLinks(browse ? catalogueDependents : [...new Set(directAfter)], browse, browse ? "No dependent courses found in the loaded catalogue." : "No direct dependent course shown on this map")}<small>{browse ? "These courses reference this code in their prerequisites. Check the official wording for combinations and other conditions." : "Arrows show direct references in official prerequisites. See the official wording for combinations and other conditions."}</small></dd></div></dl>{browse && searchRelationships}{(record?.source || !browse) && <a className="official-link" href={record?.source || program?.source} target="_blank" rel="noreferrer">Official TMU course page</a>}{browse && !record?.source && <p>Official course link unavailable.</p>}</>;
  }
  const detailPanel = <>{panelOpen && <aside className={`detail-panel${placementTarget ? " add-course-panel" : ""}`} ref={mapDetailsRef} aria-label={placementTarget ? "Add a course" : selected?.type === "course" ? "Course details" : undefined} aria-live="polite">
        {placementTarget && <><button className="panel-close" type="button" onClick={closeAddCourse}>Close</button><p className="panel-label">Add a course</p><h3>{rows.find((row) => row.key === placementTarget)?.title}</h3><p className="panel-copy">Search the current course catalogue. A course already required or selected elsewhere will be moved here; any other course will be labelled Extra course.</p><p className="placement-disclaimer">Placing a course in this semester does not prove it is offered then or guarantee TMU enrolment eligibility.</p><label className="slot-search">Search all courses<input value={query} onChange={(event) => { setQuery(event.target.value); setPendingPlacement(null); }} placeholder="Course code, title or topic" /></label>{pendingPlacement && <div className="placement-confirmation" role="alert"><strong>Check requirements manually</strong><p>{pendingPlacement} has requirements this planner cannot verify automatically. Review its official course details before placing it.</p><button type="button" onClick={() => { const course = courseMap.get(pendingPlacement); if (course) submitPlacement(course, true); }}>Place course after manual review</button><button type="button" onClick={() => setPendingPlacement(null)}>Cancel</button></div>}<div className="slot-results placement-results">{!placementResults.length && <p role="status">No courses match. Try a course code or part of its title.</p>}{placementResults.map((course) => { const status = prerequisiteStatuses.get(course.code) ?? "none"; const origins = activePlan.originsByCode.get(course.code) ?? []; const existing = placements[course.code]; const alreadyHere = existing?.destinationSemesterKey === placementTarget || (!existing && origins.length === 1 && origins[0].semesterKey === placementTarget); const ambiguous = !existing && origins.length > 1; const disabled = status === "unmet" || ambiguous || alreadyHere; const action = alreadyHere ? "Already in this semester" : ambiguous ? "Multiple requirements" : status === "unmet" ? "Prerequisites not met" : existing || origins.length === 1 ? "Move here" : "Add course"; return <article key={course.code}><button type="button" onClick={() => { setSelected({ id: `catalogue-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source }); setPlacementTarget(null); }}><strong>{course.code}</strong><span>{course.name}</span><small>{PREREQUISITE_STATUS_TEXT[status]}</small>{ambiguous && <small>Connected to multiple active requirements; the planner cannot choose an origin.</small>}</button><button className="select-course" type="button" disabled={disabled} onClick={() => submitPlacement(course)}>{action}</button></article>; })}</div></>}
        {selected?.type === "course" && !placementTarget && renderCourseDetails(selected)}
        {selectedSlot && <><button className="panel-close" type="button" onClick={() => setSelected(null)}>Close</button><p className="panel-label">Requirement search</p><h3>{selectedSlot.code}</h3><p className="panel-copy">{selectedSlot.openElective ? "You can plan courses that meet the published Open Elective rules for this slot. Check enrolment requisites and availability with TMU." : "Results include only courses allowed for this official requirement. Selecting a course plans it; it does not mark the course completed."}</p>{selectedSlotCodes.length > 0 && <div className="selected-choice"><strong>Planned selections:</strong>{selectedSlotCodes.map((code: string) => <p key={code}>{code} {courseMap.get(code)?.name}<button type="button" aria-label={`Remove ${code} from ${selectedSlot.code}`} onClick={() => { const course = courseMap.get(code); if (course) selectForSlot(selectedSlot, course); }}>Remove</button></p>)}</div>}<label className="slot-search">Search allowed courses<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Course code, title or topic" /></label><div className="slot-results">{slotResults.map((course) => { const alreadyHere = selectedSlotCodes.includes(course.code); const duplicate = activePlan.originsByCode.has(course.code) && !alreadyHere; const atMaximum = Boolean(selectedSlot.structuredInstanceId && selectedSlotCodes.length >= (selectedSlot.maximum ?? 1) && !alreadyHere); return <article key={course.code} className={minorCodes.has(course.code) ? "minor-result" : ""}><button type="button" onClick={() => setSelected({ id: `${selectedSlot.id}-detail-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source })}><strong>{course.code}</strong><span>{course.name}</span>{selectedSlot.allowedGroups?.[course.code] && <small>{selectedSlot.allowedGroups[course.code]}</small>}{minorCodes.has(course.code) && <small>Counts toward selected minor</small>}</button><button className="select-course" type="button" disabled={duplicate || atMaximum} aria-label={`${alreadyHere ? "Remove" : "Select"} ${course.code} for ${selectedSlot.code}`} onClick={() => selectForSlot(selectedSlot, course)}>{alreadyHere ? "Remove" : duplicate ? "Already selected" : atMaximum ? "Maximum selected" : "Select"}</button></article>; })}{!selectedSlot.allowedCodes?.length && <p>{selectedSlot.openElective ? "No courses can be counted automatically for this requirement. Search for a course to see the applicable rule." : "This official requirement cannot currently be displayed safely. No substitute course list is shown."}</p>}{selectedSlot.allowedCodes?.length && slotResults.length === 0 && <p>No allowed course matches this search.</p>}</div>{unavailableSlotResults.length > 0 && <div className="restriction-note">
          <strong>{selectedSlot.openElective ? "Courses that cannot count here" : "Unavailable official courses"}</strong>
          {unavailableSlotResults.map((candidate, index) => <p key={`${candidate.code}-${index}`}>
            <strong>{candidate.code ?? "Official reference"}</strong> {selectedSlot.openElective && courseMap.get(candidate.code ?? "")?.name}
            {candidate.eligibility === "ineligible" ? " · Ineligible" : candidate.eligibility === "unverified" ? " · Reference only" : ""}
            . {studentFacingReview(candidate.reason, "TMU lists this course, but the planner cannot currently confirm that it applies here. Check the official source.")}
            {candidate.evidenceSource && <> <a href={candidate.evidenceSource} target="_blank" rel="noreferrer">Official evidence</a></>}
          </p>)}
        </div>}{selectedSlot.source && <a className="official-link" href={selectedSlot.source} target="_blank" rel="noreferrer">View official TMU table or rules</a>}{selectedSlot.rules?.length ? <div className="restriction-note"><strong>Official table rules</strong>{selectedSlot.rules.map((text) => <p key={text}>{text}</p>)}</div> : null}{selectedSlot.restrictions?.length ? <div className="restriction-note"><strong>Official restrictions and conditions</strong>{selectedSlot.restrictions.map((rule) => <p key={`${rule.program_label}-${rule.text}`}>{rule.text}<small>{rule.clauses.every((clause) => clause.status === "enforced") ? "Applied to these results" : "Some official rules require manual review"}</small></p>)}</div> : null}</>}
        {minorPanel && minor && <><button className="panel-close" type="button" onClick={() => setMinorPanel(false)}>Close</button><p className="panel-label">Minor planner</p><h3>{cleanMinorName(minor.name)}</h3>{minor.structured_requirements ? <StructuredRequirementView node={minor.structured_requirements} instanceId={minor.structured_requirements.id} owner={minor.name} plannerState={structuredPlanner} setPlannerState={setStructuredPlanner} adapterOptions={{ atlas, courses, program, activeContext: [activePath], admissionCohort: structuredPlanner.admissionCohort }} courseMap={courseMap} completed={completed} eligibility={eligibility} prerequisiteStatuses={prerequisiteStatuses} minorCodes={minorCodes} onOpenCourse={openCourse} onOpenChoice={(choice) => { setSelected(choice); setMinorPanel(false); }} /> : <div className="legacy-warning" role="alert">The official minor requirements cannot currently be displayed safely. The reference-only information is not selectable.</div>}</>}
        <div className="minor-summary"><strong>{minor ? cleanMinorName(minor.name) : "No minor selected"}</strong>{minor ? <><p>{minor.required_course_count ? `${minor.required_course_count} courses are required.` : "See the official curriculum groups for the required total."} Highlighted courses occur in the official minor curriculum.</p></> : <p>Select a compatible minor to reveal possible curriculum overlap.</p>}</div>
  </aside>}</>;
  return <main id="top" className={dark ? "atlas-site bulletin-map dark" : "atlas-site bulletin-map"}>
    <header className="atlas-header">
      <a className="atlas-brand" href="#top" onClick={() => setView("map")}><strong>TMU Program Map</strong></a>
      <nav aria-label="Site navigation">
        <button className="bulletin-nav-view" type="button" aria-current={view === "map" ? "page" : undefined} onClick={() => changeView("map")}>Program Map</button>
        <button className="bulletin-nav-view" type="button" aria-current={view === "minors" ? "page" : undefined} onClick={() => changeView("minors")}>Minors</button>
        <button className="bulletin-nav-view" type="button" aria-current={view === "search" ? "page" : undefined} onClick={() => changeView("search")}>Search</button>
        <a href="https://www.torontomu.ca/calendar/2026-2027/" target="_blank" rel="noreferrer">Official TMU Calendar</a>
        <a href="./guide.html">Guide</a>
        <a href="./about.html">About</a>
        <button type="button" onClick={() => setDark((value) => !value)}>{dark ? "Light mode" : "Dark mode"}</button>
      </nav>
    </header>
    {view !== "map" && !fullReady && <div className="bulletin-notice">{dataNotice}</div>}
    <div hidden={view !== "search" || !mapReady}>
      <CatalogueBrowser active={view === "search" && mapReady} courses={courses} selectedCode={searchCode} inspect={inspectSearchResult}
        details={searchRecord ? renderCourseDetails({ id: searchCode, code: searchCode, name: searchRecord.name, type: "course" }, true) : null} />
    </div>
    <div hidden={view !== "minors" || !fullReady}>
      <MinorsBrowser minors={atlas?.minors ?? []} majorName={program?.name} program={program} overlap={overlap} courseMap={courseMap} parsedPrerequisites={parsedPrerequisites} displayName={cleanMinorName} />
    </div>
    <div hidden={view !== "map"}>
    <section className="atlas-toolbar" id="program-map"><label>Major<select disabled={!fullReady} value={program?.id ?? ""} onChange={(event) => chooseProgram(event.target.value)}>{atlas?.programs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Path<select ref={pathSelectRef} value={activePathKey} onChange={(event) => choosePath(event.target.value)}>{pathOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label><label>Minor overlay<select disabled={!fullReady} value={activeMinorName} onChange={(event) => { setMinorName(event.target.value); setStructuredPlanner((current: any) => ({ ...current, scopeAssignments: {} })); setMinorPanel(false); setSelected(null); setPlacementTarget(null); setPendingPlacement(null); setQuery(""); }}><option value="">No minor selected</option>{compatibleMinors.map((item) => <option key={item.name} value={item.name}>{cleanMinorName(item.name)}</option>)}</select></label>{minor && <button className="eligibility" type="button" onClick={() => {
      setMinorPanel(true);
      setSelected(null);
      setPlacementTarget(null);
      setPendingPlacement(null);
      setQuery("");
    }}>View Minor Courses</button>}{program?.id === "media-production" && <label>Admission cohort<select aria-label="Media Production admission cohort" value={structuredPlanner.admissionCohort} onChange={(event) => changeCohort(event.target.value)}><option value={ADMISSION_COHORTS.UNSPECIFIED}>Not specified</option><option value={ADMISSION_COHORTS.BEFORE_FALL_2026}>Before Fall 2026</option><option value={ADMISSION_COHORTS.FALL_2026_OR_LATER}>Fall 2026 or later</option></select></label>}<button className={eligibility ? "eligibility active" : "eligibility"} type="button" aria-pressed={eligibility} onClick={() => setEligibility((value) => !value)}>{eligibility ? "Prerequisite check: On" : "Prerequisite check"}</button></section>
    {pendingProgramId && <section className="major-switch-confirmation" aria-label="Confirm major switch">
      <p role="status">Switch to {atlas?.programs.find((item) => item.id === pendingProgramId)?.name}? This clears your current plan and completion marks.</p>
      <button ref={programCancelRef} type="button" onClick={() => setPendingProgramId(null)}>Keep current major</button>
      <button type="button" onClick={() => switchProgram(pendingProgramId)}>Switch major and clear plan</button>
    </section>}
    {pendingPathKey && <section className="major-switch-confirmation" aria-label="Confirm path switch">
      <p role="status">Switch to {pathOptions.find(({ key }) => key === pendingPathKey)?.label}? Some choices or placements in your current plan will be cleared.</p>
      <button ref={pathCancelRef} type="button" onClick={cancelPathSwitch}>Keep current path</button>
      <button type="button" onClick={() => choosePath(pendingPathKey, true)}>Switch path</button>
    </section>}
    {mapReady && <p className="refresh-notice">Refreshing resets your plan, including your major, path, choices, placements, minor overlay and completion marks.</p>}
    {eligibility && <p className="prerequisite-disclaimer">This prerequisite check is a planning aid, not an enrolment eligibility decision. Verify corequisites, antirequisites, grades, standing, program restrictions, permission requirements and current enrolment rules with TMU.</p>}
    <section className="program-heading"><div><p>2026–2027 Undergraduate Calendar</p><h1>{program?.name ?? (initialError ? "Program Map unavailable" : "Loading programs")}</h1>{program && <a href={program.source} target="_blank" rel="noreferrer">Official TMU program source</a>}</div><div className="map-legend"><span><i className="required-swatch" />Required</span><span><i className="choice-swatch" />Choice</span><span><i className="minor-swatch" />Minor overlap</span><span><i className="incoming-swatch" />Requires</span><span><i className="outgoing-swatch" />Prerequisite for</span></div></section>
    {view === "map" && !fullReady && <div className="bulletin-notice">{dataNotice}</div>}
    {missingPathTerms.length > 0 && <p className="bulletin-notice">
      Semesters {missingPathTerms.join(", ")} are not yet verified in this map for the selected cohort.{" "}
      <a href="https://www.torontomu.ca/calendar/2026-2027/policies-and-procedures/enrolment-records/curriculum_info/" target="_blank" rel="noreferrer">TMU curriculum policy</a>.
    </p>}
    <div className={`atlas-workspace${panelOpen ? " has-panel" : ""}`}>
    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Close and Escape provide keyboard dismissal. */}
    <div className="semester-map" data-course-focused={focusedCode ? "true" : undefined} ref={mapRef} onClick={(event) => {
      if (focusedCode && event.target instanceof Element && !event.target.closest("button, a, input, select, textarea, label, summary, [role='button']")) setSelected(null);
    }} onClickCapture={(event) => {
      const tile = (event.target as Element).closest<HTMLElement>("button.course-node, button.inline-option, button.add-course-control, button.mobile-add-course");
      if (tile) courseOpenerRef.current = tile;
    }}><svg className="connection-layer" aria-hidden="true"><defs><marker id="arrow-in" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker><marker id="arrow-out" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker></defs>{connectionLines.map((line, index) => <line key={index} className={line.direction} data-from={line.from} data-to={line.to} markerEnd={`url(#arrow-${line.direction === "incoming" ? "in" : "out"})`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />)}</svg>{program && !program.structured_requirements && <p className="legacy-warning" role="alert">The official requirements for this program cannot currently be displayed safely. A reference-only view is shown and may be incomplete.</p>}{rows.map((row) => {
      const placedHere = activePlan.visible.filter((entry: any) => placements[entry.code] && entry.semesterKey === row.key);
      const requirements = row.requirements ?? [];
      const lead = requirements[0];
      const heading = lead?.definition?.informational_purpose === "structural_heading" ? lead : null;
      const isSemesterNote = ({ definition }: (typeof requirements)[number]) =>
        definition?.type === "manual_condition" ||
        (definition?.type === "informational" && !["structural_heading", "archived_required_course"].includes(definition.informational_purpose));
      const notes = requirements.filter(isSemesterNote);
      const renderRequirement = ({ occurrence, definition }: (typeof requirements)[number]) => {
        const group = csFirstSemesterChoice(program?.id, row.title, { occurrence, definition });
        if (group) {
          const chosen = csChoiceSelection(structuredPlanner, group);
          const origin = csChoiceOrigin(structuredPlanner, group);
          const onMap = chosen && origin && !hiddenCourseRenderIds.has(origin.renderId) && !placements[chosen];
          const updateChoice = (code: string | null) => {
            if (code === chosen || (code && (!courseMap.has(code) || activePlan.originsByCode.has(code)))) return;
            const next = changeCsChoice(structuredPlanner, group, code);
            const nextOrigin = csChoiceOrigin(next, group);
            setStructuredPlanner(next);
            setPlacements((current) => {
              const cleared = chosen ? removeCoursePlacement(current, chosen) : current;
              return code && nextOrigin && cleared[code]
                ? attachPlacementToOfficialOrigin(cleared, code, { ...nextOrigin, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id })
                : cleared;
            });
            if (!code) setSelected(null);
          };
          const label = group.kind === "science" ? "Science" : "Intro programming";
          return <fieldset className="semester-inline-choice" key={occurrence.id}>
            <legend>{label} · Choose 1</legend>
            {group.options.map((option: { code: string }) => {
              const course = courseMap.get(option.code);
              const picked = chosen === option.code;
              const visible = picked && onMap;
              return <button key={option.code} type="button" className={visible ? "inline-option course-node" : "inline-option"}
                aria-pressed={picked} disabled={!course || (!picked && activePlan.originsByCode.has(option.code))}
                data-code={visible ? option.code : undefined}
                data-focus={visible ? courseFocus(option.code) : undefined}
                onClick={() => {
                  if (!picked) updateChoice(option.code);
                  setPlacementTarget(null);
                  setMinorPanel(false);
                  openCourse(option.code);
                }}>
                <strong>{option.code}</strong><span>{course?.name ?? "Catalogue details unavailable"}</span>
                {picked && <small>{completed.has(option.code) ? "Selected · Completed" : "Selected · Planned"}</small>}
              </button>;
            })}
            {chosen && <div className="inline-choice-actions">
              <button type="button" aria-label={`Clear ${label.toLowerCase()} choice`} onClick={() => updateChoice(null)}>Clear</button>
            </div>}
          </fieldset>;
        }
        return (
        <StructuredRequirementView key={occurrence.id} node={definition} instanceId={occurrence.id} occurrenceId={occurrence.id} semesterKey={row.key} owner={program?.name ?? "Program"} plannerState={structuredPlanner} setPlannerState={setStructuredPlanner} adapterOptions={{ ...requirementOptions, activeContext: [row.pathLabel ?? activePath], slotContext: electiveSlotContext(row) }} courseMap={courseMap} completed={completed} eligibility={eligibility} prerequisiteStatuses={prerequisiteStatuses} minorCodes={minorCodes} hiddenCourseRenderIds={hiddenCourseRenderIds} courseFocus={courseFocus} onOpenCourse={(code, id) => { const course = courseMap.get(code); setSelected({ id: id ?? `catalogue-${code}`, code, name: course?.name ?? "Catalogue details unavailable", type: "course", source: course?.source }); setPlacementTarget(null); setQuery(""); }} onOpenChoice={(choice) => { setSelected(choice); setPlacementTarget(null); setQuery(""); }} />
      );
      };
      const canAdd = /^Semester \d+$/.test(row.title);
      const addCourse = () => {
        setPlacementTarget(row.key);
        setSelected(null);
        setMinorPanel(false);
        setPendingPlacement(null);
        setQuery("");
      };
      return <section className="semester-row" key={row.key} data-year={row.subtitle.match(/^Year (\d+)$/)?.[1]}>
        <div className="semester-title" id={`term-label-${row.key}`}>
          <span>{row.subtitle}</span><strong>{row.title}</strong>
          {heading && renderRequirement(heading)}
          {canAdd && <button className="mobile-add-course" type="button" aria-label={`Add a course to ${row.title}`} onClick={addCourse}>+ Add course</button>}
        </div>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The scroll track needs a keyboard focus target. */}
        <div role="region" aria-labelledby={`term-label-${row.key}`} tabIndex={0} className={`semester-courses${row.requirements ? " structured-requirements" : ""}`}>
          {requirements.filter((requirement) => requirement !== heading && !isSemesterNote(requirement)).map(renderRequirement)}
          {row.items.map((item) => { const chosenCode = item.type === "slot" ? slotSelections[item.id] : ""; const display = chosenCode ? courseMap.get(chosenCode) : null; const shownCode = display?.code ?? item.code; if (hiddenCourseRenderIds.has(item.id) && shownCode) return null; const shownName = display?.name ?? item.name; const nodeCodes = item.type === "course" ? item.code : chosenCode; const state = prerequisiteState(item); const planningLabel = chosenCode ? `${item.code} · Planned course` : item.type === "course" ? "Required course" : "Elective choice"; return <button key={item.id} data-focus={courseFocus(shownCode)} data-code={shownCode} data-codes={nodeCodes} type="button" aria-label={`${shownCode} ${shownName}. ${planningLabel}${eligibility && state ? `. ${PREREQUISITE_STATUS_TEXT[state]}` : ""}`} className={`course-node ${item.type}${minorCodes.has(shownCode) ? " minor-match" : ""}${selected?.id === item.id ? " selected" : ""}${prerequisiteClass(item)}`} onClick={() => chooseItem(item.type === "slot" ? { ...item, officialSemesterKey: row.key, definitionId: item.id } : item)}><strong>{shownCode}</strong><span>{shownName}</span><small>{planningLabel}</small>{minorCodes.has(shownCode) && <small>Counts toward selected minor</small>}{eligibility && state && <small className="prerequisite-state-text">{PREREQUISITE_STATUS_TEXT[state]}</small>}</button>; })}{placedHere.map((entry: any) => { const course = courseMap.get(entry.code); const status = completed.has(entry.code) ? "completed" : prerequisiteStatuses.get(entry.code) ?? "none"; const placementLabel = entry.kind === "moved" ? `Moved from ${entry.origin?.semesterLabel ?? "official semester"}` : "Extra course"; return <button key={`placement-${entry.code}`} data-focus={courseFocus(entry.code)} data-code={entry.code} data-codes={entry.code} type="button" aria-label={`${entry.code} ${course?.name ?? "Catalogue details unavailable"}. ${placementLabel}`} className={`course-node course placed-course ${entry.kind}${eligibility ? ` prerequisite-${status}` : ""}`} onClick={() => { chooseItem(courseInspectionItem(entry.code, `placement-${entry.code}`)); setPlacementTarget(null); }}><strong>{entry.code}</strong><span>{course?.name}</span><small>{placementLabel}</small>{completed.has(entry.code) && <small>Completed</small>}{eligibility && <small className="prerequisite-state-text">{PREREQUISITE_STATUS_TEXT[status]}</small>}</button>; })}
          {canAdd && <button className="add-course-control" type="button" aria-label={`Add a course to ${row.title}`} onClick={addCourse}><span aria-hidden="true">+</span><span className="add-course-label">Add course</span></button>}
        </div>
        {notes.length > 0 && <div className="semester-notes">{notes.map(renderRequirement)}</div>}
        {row.placement?.curriculum_notes?.length > 0 && <div className="semester-notes">
          {row.placement.curriculum_notes.map((note: string) => <p key={note}>{note}</p>)}
        </div>}
        {row.placement?.source_url && row.placement.source_url !== program?.source && <div className="semester-notes">
          <p><a href={row.placement.source_url} target="_blank" rel="noreferrer">Official archived requirements</a></p>
          {row.placement.archive_notes?.map(({ label, url }: { label: string; url: string }) =>
            <p key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></p>)}
        </div>}
      </section>;
    })}</div>
      {focusedCode && !placementTarget && <div className="course-sheet-backdrop" aria-hidden="true" ref={courseBackdropRef} onClick={clearCourseFocus} />}
      {detailPanel}
    </div>
    </div>
    <div className="bulletin-notice"><p className="site-disclaimer">TMU Program Map is an independent planning tool and is not affiliated with or endorsed by Toronto Metropolitan University. Information is linked to official TMU sources, but requirements and course availability may change. Always confirm important academic decisions using your Academic Advisement Report, the current Undergraduate Calendar and your program department.</p></div>
  </main>;
}
