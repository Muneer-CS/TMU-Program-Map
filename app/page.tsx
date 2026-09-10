"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { pathContextTransition, programContextTransition, toggleCompletedCourse } from "./planner-context.mjs";
import {
  attachPlacementToOfficialOrigin,
  buildActivePlanProjection,
  createCoursePlacementState,
  detachPlacementFromOfficialOrigin,
  placeCourse,
  prunePlacementsForPath,
  removeCoursePlacement,
} from "./course-placement.mjs";
import StructuredRequirementView from "./structured-requirement-view";
import { studentFacingReview } from "./student-facing-language.mjs";
import {
  activeChoiceCount,
  activePlannedCourseOccurrences,
  ADMISSION_COHORTS,
  createStructuredPlannerState,
  setAdmissionCohort,
  pruneStructuredPlannerForRows,
  structuredPlannerIdentitiesForRows,
  structuredPathOptions,
  structuredProgramRows,
  updateRequirementSelection,
} from "./structured-requirements.mjs";

type CourseRecord = { code: string; name: string; description: string; sections: string[]; prerequisites: string[]; corequisites: string[]; antirequisites: string[]; restrictions: string[]; source: string; requisite_text?: string; open_elective_status?: string; topic_tags_inferred?: string[] };
type EvidenceLink = { text: string; url: string };
type EvidenceBlock = { text: string; course_codes: string[]; links?: EvidenceLink[] };
type AtlasSemester = { number: number; blocks: EvidenceBlock[] };
type AtlasSequence = { period: string; context: string[]; audience_label?: string; semesters: AtlasSemester[]; period_blocks: EvidenceBlock[]; display_mode: "semester" | "published_period"; path_key: string; path_label: string };
type AtlasProgram = { id: string; name: string; title: string; source: string; sequences: AtlasSequence[]; structured_requirements?: any };
type MinorOption = { text: string; course_codes: string[] };
type MinorGroup = { label: string; options: MinorOption[] };
type AtlasMinor = { name: string; title: string; required_course_count: number | null; exclusions: string[]; groups: MinorGroup[]; notes: string[]; source: string; structured_requirements?: any };
type AtlasTable = { name: string; title: string; course_codes: string[]; rules: string[]; groups: { label: string; course_codes: string[] }[]; source: string; structured_candidates?: any[] };
type RestrictionClause = { text: string; status: "enforced" | "conditional" | "informational" | "unresolved"; categories: string[]; explicit_codes: string[]; prefixes: string[]; ranges: { prefix: string; minimum: number; maximum: number }[]; exceptions: string[]; conditions: { admission?: { year: number; direction: string }; scopes: string[] } };
type RestrictionRule = { program_label: string; text: string; source: string; association_status: "exact" | "alias" | "grouped" | "unresolved"; matched_programs: string[]; unresolved_parts: string[]; clauses: RestrictionClause[] };
type SharedRequirement = { label: string; source: string; course_codes?: string[]; restrictions: RestrictionRule[] };
type Compatibility = { program: string; minor: string; status: string };
type UnresolvedReference = { code: string; classification: string; occurrences: { page: string; source_url: string; text: string }[] };
type AtlasDataset = { programs: AtlasProgram[]; minors: AtlasMinor[]; program_tables: AtlasTable[]; compatibility: Compatibility[]; shared_requirements: Record<string, SharedRequirement>; unresolved_references: UnresolvedReference[] };
type MapItem = { id: string; code: string; name: string; type: "course" | "slot"; allowedCodes?: string[]; allowedGroups?: Record<string, string>; source?: string; additionalSources?: { label: string; url: string }[]; evidence?: string; restrictions?: RestrictionRule[]; rules?: string[]; structuredInstanceId?: string; originOccurrenceId?: string; officialSemesterKey?: string; definitionId?: string; maximum?: number; unavailableCandidates?: { code?: string; reason?: string }[] };
type MapRow = { key: string; title: string; subtitle: string; items: MapItem[]; requirements?: { occurrence: any; definition: any }[]; pathLabel?: string; placement?: any; fallback?: boolean };
type ConnectionLine = { x1: number; y1: number; x2: number; y2: number; direction: "incoming" | "outgoing" };

const courseUrls = ["data/electives.json", "electives.json"];
const atlasUrls = ["data/course-atlas.json", "course-atlas.json"];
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
    const allowed = key === "open_elective" ? courses.filter((course) => course.open_elective_status === "eligible" || course.sections.includes("Open Elective")).map((course) => course.code) : shared.course_codes ?? [];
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
  const [programId, setProgramId] = useState("computer-science");
  const [pathKey, setPathKey] = useState("");
  const [minorName, setMinorName] = useState("");
  const [dark, setDark] = useState(false);
  const [eligibility, setEligibility] = useState(false);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<MapItem | null>(null);
  const [query, setQuery] = useState("");
  const [slotSelections, setSlotSelections] = useState<Record<string, string>>({});
  const [structuredPlanner, setStructuredPlanner] = useState<any>(() => createStructuredPlannerState());
  const [placements, setPlacements] = useState<Record<string, any>>(() => createCoursePlacementState());
  const [placementTarget, setPlacementTarget] = useState<string | null>(null);
  const [pendingPlacement, setPendingPlacement] = useState<string | null>(null);
  const [minorPanel, setMinorPanel] = useState(false);
  const [connectionLines, setConnectionLines] = useState<ConnectionLine[]>([]);
  const mapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = async <T,>(urls: string[]) => { for (const url of urls) { const response = await fetch(new URL(url, document.baseURI)); if (response.ok) return response.json() as Promise<T>; } throw new Error("Dataset unavailable"); };
    Promise.all([load<AtlasDataset>(atlasUrls), load<{ courses: CourseRecord[] }>(courseUrls)]).then(([atlasData, courseData]) => { setAtlas(atlasData); setCourses(courseData.courses); }).catch(() => { setAtlas(null); setCourses([]); });
  }, []);

  const courseMap = useMemo(() => new Map(courses.map((course) => [course.code, course])), [courses]);
  const catalogueCodes = useMemo(() => new Set(courses.map((course) => course.code)), [courses]);
  const programNames = useMemo(() => atlas?.programs.map((item) => item.name) ?? [], [atlas]);
  const unresolvedReferences = useMemo(() => atlas?.unresolved_references ?? [], [atlas]);
  const parsedPrerequisites = useMemo(() => new Map(courses.map((course) => [course.code, course.prerequisites.map((source) => parsePrerequisiteExpression(source, catalogueCodes, { programNames, unresolvedReferences, dependentCourseCode: course.code }))])), [catalogueCodes, courses, programNames, unresolvedReferences]);
  const program = atlas?.programs.find((item) => item.id === programId) ?? atlas?.programs.find((item) => item.name === "Computer Science") ?? atlas?.programs[0];
  const pathOptions = useMemo(() => { if (!program) return []; const structured = structuredPathOptions(program).filter((option: { label: string }) => !/common/i.test(option.label)); if (structured.length) return structured; const options = new Map<string, string>(); for (const sequence of program.sequences) if (!/common/i.test(sequence.path_label)) options.set(sequence.path_key, sequence.path_label); if (!options.size) options.set("all", program.name); return [...options].map(([key, label]) => ({ key, label })); }, [program]);
  const activePathKey = pathOptions.some((option) => option.key === pathKey) ? pathKey : pathOptions[0]?.key ?? "all";
  const activePath = pathOptions.find((option) => option.key === activePathKey)?.label ?? activePathKey;
  const prerequisiteContext = useMemo(() => buildPrerequisiteContext({ catalogueCodes, programNames, activeProgram: program?.name ?? "", activePath, completedCourses: completed }), [activePath, catalogueCodes, completed, program?.name, programNames]);
  const prerequisiteStatuses = useMemo(() => new Map(courses.map((course) => [course.code, evaluateCoursePrerequisites(parsedPrerequisites.get(course.code), prerequisiteContext)])), [courses, parsedPrerequisites, prerequisiteContext]);
  const sequences = useMemo(() => { if (!program) return []; const exact = program.sequences.filter((sequence) => sequence.path_key === activePathKey); const common = program.sequences.filter((sequence) => /common/i.test(sequence.path_label)); const selectedSequences = [...common, ...exact].length ? [...common, ...exact] : program.sequences; return selectedSequences.filter((sequence, index, all) => all.findIndex((candidate) => candidate.period === sequence.period && candidate.path_key === sequence.path_key) === index); }, [activePathKey, program]);
  const rows = useMemo<MapRow[]>(() => {
    if (!program || !atlas) return [];
    if (program.structured_requirements) return structuredProgramRows(program, activePathKey).map((row: any) => ({ ...row, items: [] }));
    return sequences.flatMap((sequence) => { const activeContext = [sequence.path_label, sequence.audience_label, ...sequence.context]; return sequence.semesters.length ? sequence.semesters.map((semester) => { const key = `${sequence.path_key}-${sequence.period}-${semester.number}`; return { key, title: `Semester ${semester.number}`, subtitle: `Year ${Math.ceil(semester.number / 2)}`, items: blocksToItems(semester.blocks, key, program, atlas, courses, courseMap, activeContext), fallback: true }; }) : (() => { const key = `${sequence.path_key}-${sequence.period}`; return [{ key, title: sequence.period, subtitle: "Published together by TMU", items: blocksToItems(sequence.period_blocks, key, program, atlas, courses, courseMap, activeContext), fallback: true }]; })(); }).filter((row, index, all) => all.findIndex((candidate) => candidate.title === row.title && JSON.stringify(candidate.items) === JSON.stringify(row.items)) === index);
  }, [activePathKey, atlas, courseMap, courses, program, sequences]);

  const compatibleMinors = useMemo(() => { if (!atlas || !program) return []; const statuses = new Map(atlas.compatibility.filter((item) => item.program === program.name).map((item) => [item.minor, item.status])); return atlas.minors.filter((minor) => statuses.get(minor.name) !== "officially_excluded"); }, [atlas, program]);
  const activeMinorName = compatibleMinors.some((minor) => minor.name === minorName) ? minorName : "";
  const minor = compatibleMinors.find((item) => item.name === activeMinorName);
  const minorCodes = useMemo(() => new Set<string>(minor?.structured_requirements?.groups?.flatMap((group: any) => group.candidates?.map((candidate: any) => candidate.course_code).filter(Boolean) ?? []) ?? minor?.groups.flatMap((group) => group.options.flatMap((option) => option.course_codes)) ?? []), [minor]);
  const structuredOfficialCourses = useMemo(() => rows.flatMap((row) => (row.requirements ?? []).flatMap(({ occurrence, definition }) => activePlannedCourseOccurrences(definition, occurrence.id, structuredPlanner, { activePath: row.pathLabel ?? activePath, admissionCohort: structuredPlanner.admissionCohort }).map((entry: any) => ({ ...entry, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id })))), [activePath, rows, structuredPlanner]);
  const legacyOfficialCourses = useMemo(() => rows.flatMap((row) => row.items.flatMap((item) => { const code = item.type === "course" ? item.code : slotSelections[item.id]; return code ? [{ code, semesterKey: row.key, semesterLabel: row.title, occurrenceId: item.id, definitionId: item.id, renderId: item.id, sourceKind: item.type === "course" ? "fixed" : "selected" }] : []; })), [rows, slotSelections]);
  const activePlan = useMemo(() => buildActivePlanProjection({ officialCourses: structuredOfficialCourses, legacyCourses: legacyOfficialCourses, placements }), [legacyOfficialCourses, placements, structuredOfficialCourses]);
  const hiddenCourseRenderIds = useMemo(() => { const hidden = new Set<string>(); for (const placement of Object.values(placements) as any[]) if (placement.kind === "moved" && placement.origin?.renderId) hidden.add(placement.origin.renderId); for (const conflict of activePlan.conflicts) conflict.origins.slice(1).forEach((origin: any) => hidden.add(origin.renderId)); return hidden; }, [activePlan.conflicts, placements]);
  const structuredChoiceCount = useMemo(() => rows.reduce((total, row) => total + (row.requirements ?? []).reduce((rowTotal, { occurrence, definition }) => rowTotal + activeChoiceCount(definition, occurrence.id, structuredPlanner, { activePath: row.pathLabel ?? activePath, admissionCohort: structuredPlanner.admissionCohort }), 0), 0), [activePath, rows, structuredPlanner]);
  const displayedItems = useMemo(() => activePlan.visible.map((entry: any) => ({ id: entry.renderId ?? `placement-${entry.code}`, code: entry.code, name: courseMap.get(entry.code)?.name ?? entry.code, type: "course" as const })), [activePlan.visible, courseMap]);
  const selectedRecord = selected?.type === "course" ? courseMap.get(selected.code) : undefined;
  const selectedParsedPrerequisites = useMemo(() => selectedRecord ? parsedPrerequisites.get(selectedRecord.code) ?? [] : [], [parsedPrerequisites, selectedRecord]);
  const selectedPrerequisiteStatus = selectedRecord ? prerequisiteStatuses.get(selectedRecord.code) ?? "none" : "none";
  const selectedExplanation = useMemo(() => prerequisiteExplanation(selectedParsedPrerequisites, completed), [completed, selectedParsedPrerequisites]);
  const directBefore = useMemo(() => prerequisiteCourseReferences(selectedParsedPrerequisites), [selectedParsedPrerequisites]);
  const directAfter = useMemo(() => selected?.type === "course" ? displayedItems.flatMap((item) => { const code = courseCodeForMapItem(item, slotSelections); return code && prerequisiteCourseReferences(parsedPrerequisites.get(code)).includes(selected.code) ? [code] : []; }) : [], [displayedItems, parsedPrerequisites, selected, slotSelections]);
  const slotResults = useMemo(() => { if (selected?.type !== "slot" || !selected.allowedCodes?.length) return []; const allowed = new Set(selected.allowedCodes); const normalized = query.trim().toLowerCase(); return courses.filter((course) => allowed.has(course.code)).filter((course) => !normalized || `${course.code} ${course.name} ${(course.topic_tags_inferred ?? []).join(" ")}`.toLowerCase().includes(normalized)).sort((a, b) => Number(minorCodes.has(b.code)) - Number(minorCodes.has(a.code)) || a.code.localeCompare(b.code)).slice(0, 30); }, [courses, minorCodes, query, selected]);

  useLayoutEffect(() => {
    const container = mapRef.current;
    if (!container || selected?.type !== "course") { setConnectionLines([]); return; }
    const draw = () => {
      const bounds = container.getBoundingClientRect(); const originNode = container.querySelector<HTMLElement>(`.course-node[data-code="${CSS.escape(selected.code)}"]`); if (!originNode) { setConnectionLines([]); return; }
      const origin = originNode.getBoundingClientRect(); const originPoint = { x: origin.left - bounds.left + origin.width / 2, y: origin.top - bounds.top + origin.height / 2 };
      const lines: ConnectionLine[] = [];
      for (const node of container.querySelectorAll<HTMLElement>(".course-node")) {
        const nodeCodes = (node.dataset.codes ?? node.dataset.code ?? "").split(",").filter(Boolean); const target = node.getBoundingClientRect(); const point = { x: target.left - bounds.left + target.width / 2, y: target.top - bounds.top + target.height / 2 };
        if (nodeCodes.some((code) => directBefore.includes(code))) lines.push({ x1: point.x, y1: point.y, x2: originPoint.x, y2: originPoint.y, direction: "incoming" });
        if (directAfter.includes(node.dataset.code ?? "")) lines.push({ x1: originPoint.x, y1: originPoint.y, x2: point.x, y2: point.y, direction: "outgoing" });
      }
      setConnectionLines(lines);
    };
    const frame = requestAnimationFrame(draw); const observer = new ResizeObserver(draw); observer.observe(container); window.addEventListener("resize", draw); return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener("resize", draw); };
  }, [directAfter, directBefore, rows, selected]);

  const applyContextState = (next: any) => { setProgramId(next.programId); setPathKey(next.pathKey); setMinorName(next.minorName); setCompleted(next.completed); setSlotSelections(next.slotSelections); setStructuredPlanner(next.structuredPlanner); setPlacements(next.placements); setSelected(next.selected); setMinorPanel(next.minorPanel); setQuery(next.query); setPlacementTarget(next.placementTarget); setPendingPlacement(next.pendingPlacement); };
  const contextSnapshot = () => ({ programId: program?.id ?? programId, pathKey: activePathKey, minorName, completed, slotSelections, structuredPlanner, placements, selected, minorPanel, query, placementTarget, pendingPlacement });
  const chooseProgram = (id: string) => { const current = contextSnapshot(); const next = programContextTransition(current, id); if (next !== current) applyContextState(next); };
  const choosePath = (nextPathKey: string) => {
    if (!program || nextPathKey === activePathKey) return;
    const nextRows = structuredProgramRows(program, nextPathKey).map((row: any) => ({ ...row, items: [] }));
    const nextPathLabel = structuredPathOptions(program).find((option: any) => option.key === nextPathKey)?.label ?? nextPathKey;
    const optionsForRow = (row: any) => ({ atlas, courses, program, activeContext: [row.pathLabel ?? nextPathLabel], admissionCohort: ADMISSION_COHORTS.UNSPECIFIED, courseMap });
    const identities = structuredPlannerIdentitiesForRows(nextRows, structuredPlanner, optionsForRow);
    const currentIdentities = structuredPlannerIdentitiesForRows(rows, structuredPlanner, (row: any) => ({ atlas, courses, program, activeContext: [row.pathLabel ?? activePath], admissionCohort: structuredPlanner.admissionCohort, courseMap }));
    const nextStructuredPlanner = pruneStructuredPlannerForRows(structuredPlanner, identities, { resetCohort: true, previousIdentities: currentIdentities });
    const nextPrerequisiteContext = buildPrerequisiteContext({ catalogueCodes, programNames, activeProgram: program.name, activePath: nextPathLabel, completedCourses: completed });
    const nextPrerequisiteStatuses = new Map(courses.map((course) => [course.code, evaluateCoursePrerequisites(parsedPrerequisites.get(course.code), nextPrerequisiteContext)]));
    const semesterKeyMap = new Map(rows.flatMap((currentRow) => { const matches = nextRows.filter((nextRow: any) => currentRow.placement?.term === nextRow.placement?.term && currentRow.placement?.term_kind === nextRow.placement?.term_kind); return matches.length === 1 ? [[currentRow.key, matches[0].key]] : []; }));
    const nextOfficialOrigins = nextRows.flatMap((row: any) => (row.requirements ?? []).flatMap(({ occurrence, definition }: any) => activePlannedCourseOccurrences(definition, occurrence.id, nextStructuredPlanner, { activePath: row.pathLabel ?? nextPathLabel, admissionCohort: nextStructuredPlanner.admissionCohort }).map((entry: any) => ({ ...entry, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id }))));
    const nextPlacements = prunePlacementsForPath(placements, { validSemesterKeys: new Set(nextRows.map((row: any) => row.key)), semesterKeyMap, nextOfficialOrigins, prerequisiteStatuses: nextPrerequisiteStatuses });
    const next = pathContextTransition(contextSnapshot(), nextPathKey, { structuredPlanner: nextStructuredPlanner, placements: nextPlacements, slotSelections: {} });
    applyContextState(next);
  };
  const chooseItem = (item: MapItem) => { setSelected(item); setQuery(""); };
  const openCourse = (code: string) => { const course = courseMap.get(code); if (course) { setSelected({ id: `catalogue-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source }); setQuery(""); } };
  const toggleCompleted = (code: string) => setCompleted((previous) => toggleCompletedCourse(previous, code));
  const selectForSlot = (slot: MapItem, course: CourseRecord) => {
    if (slot.structuredInstanceId) {
      const alreadyHere = (structuredPlanner.selections?.[slot.structuredInstanceId] ?? []).includes(course.code);
      const duplicateElsewhere = activePlan.originsByCode.has(course.code) && !alreadyHere;
      if (duplicateElsewhere || !slot.allowedCodes?.includes(course.code)) return;
      setStructuredPlanner((current: any) => updateRequirementSelection(current, slot.structuredInstanceId, course.code, slot.maximum ?? 1, slot.allowedCodes ?? []));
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
  const selectedSlotCodes = selectedSlot?.structuredInstanceId ? structuredPlanner.selections?.[selectedSlot.structuredInstanceId] ?? [] : selectedSlot ? [slotSelections[selectedSlot.id]].filter(Boolean) : [];
  const placementResults = useMemo(() => { if (!placementTarget) return []; const normalized = query.trim().toLowerCase(); return courses.filter((course) => !normalized || `${course.code} ${course.name} ${(course.topic_tags_inferred ?? []).join(" ")}`.toLowerCase().includes(normalized)).sort((a, b) => a.code.localeCompare(b.code)).slice(0, 40); }, [courses, placementTarget, query]);
  const submitPlacement = (course: CourseRecord, acknowledged = false) => {
    if (!placementTarget) return;
    const officialOrigins = activePlan.originsByCode.get(course.code) ?? [];
    const result = placeCourse({ placements, code: course.code, destinationSemesterKey: placementTarget, officialOrigins, catalogueCodes, prerequisiteStatus: prerequisiteStatuses.get(course.code), manualCheckAcknowledged: acknowledged });
    if (result.status === "confirmation_required") { setPendingPlacement(course.code); return; }
    if (result.status === "placed") { setPlacements(result.placements); setPendingPlacement(null); setQuery(""); }
  };
  const changeCohort = (cohort: string) => {
    const nextPlanner = setAdmissionCohort(structuredPlanner, cohort, "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/");
    const retained = new Set(Object.values(nextPlanner.selections ?? {}).flat() as string[]);
    const removed = new Set((Object.values(structuredPlanner.selections ?? {}).flat() as string[]).filter((code) => !retained.has(code)));
    setStructuredPlanner(nextPlanner);
    setPlacements((current) => Object.fromEntries(Object.entries(current).filter(([code, placement]: [string, any]) => !(removed.has(code) && placement.kind === "moved"))));
    setSelected(null); setPlacementTarget(null); setPendingPlacement(null); setQuery("");
  };

  return <main className={dark ? "atlas-site dark" : "atlas-site"}>
    <header className="atlas-header"><a className="atlas-brand" href="#top"><span>PM</span><div><strong>TMU Program Map</strong><small>Independent student project - not affiliated with Toronto Metropolitan University</small></div></a><nav><a href="#program-map">Programs</a><a href="./guide.html">Guide</a><a href="./about.html">About</a><span className="calendar-label">2026-2027 calendar</span><button type="button" onClick={() => setDark((value) => !value)}>{dark ? "Light mode" : "Dark mode"}</button></nav></header>
    <section className="atlas-intro" id="top"><p className="atlas-kicker">Undergraduate degree planning</p><h1>See the whole program.<br />Understand every choice.</h1><p>TMU Program Map helps Toronto Metropolitan University undergraduate students understand their programs in one place. Choose your program to view its full course sequence, explore requirement options, check course details and see how prerequisites connect.</p></section>
    <section className="atlas-toolbar" id="program-map"><label>Program<select value={program?.id ?? ""} onChange={(event) => chooseProgram(event.target.value)}>{atlas?.programs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Path<select value={activePathKey} onChange={(event) => choosePath(event.target.value)}>{pathOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label><label>Minor overlay<select value={activeMinorName} onChange={(event) => { setMinorName(event.target.value); setStructuredPlanner((current: any) => ({ ...current, scopeAssignments: {} })); setMinorPanel(false); }}><option value="">No minor selected</option>{compatibleMinors.map((item) => <option key={item.name} value={item.name}>{cleanMinorName(item.name)}</option>)}</select></label>{program?.id === "media-production" && <label>Admission cohort<select aria-label="Media Production admission cohort" value={structuredPlanner.admissionCohort} onChange={(event) => changeCohort(event.target.value)}><option value={ADMISSION_COHORTS.UNSPECIFIED}>Not specified</option><option value={ADMISSION_COHORTS.BEFORE_FALL_2026}>Before Fall 2026</option><option value={ADMISSION_COHORTS.FALL_2026_OR_LATER}>Fall 2026 or later</option></select></label>}<button className={eligibility ? "eligibility active" : "eligibility"} type="button" aria-pressed={eligibility} onClick={() => setEligibility((value) => !value)}>{eligibility ? "Prerequisite check: On" : "Prerequisite check"}</button></section>
    {eligibility && <p className="prerequisite-disclaimer">This prerequisite check is a planning aid, not an enrolment eligibility decision. Verify corequisites, antirequisites, grades, standing, program restrictions, permission requirements and current enrolment rules with TMU.</p>}
    <section className="program-heading"><div><p>{program?.title}</p><h2>{program?.name ?? "Loading programs"}</h2></div><div className="map-legend"><span><i className="required-swatch" />Required</span><span><i className="choice-swatch" />Choice</span><span><i className="minor-swatch" />Minor overlap</span><span><i className="incoming-swatch" />Requires</span><span><i className="outgoing-swatch" />Unlocks</span></div></section>
    <div className="atlas-workspace"><div className="semester-map" ref={mapRef}><svg className="connection-layer" aria-hidden="true"><defs><marker id="arrow-in" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker><marker id="arrow-out" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker></defs>{connectionLines.map((line, index) => <line key={index} className={line.direction} markerEnd={`url(#arrow-${line.direction === "incoming" ? "in" : "out"})`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />)}</svg>{!program?.structured_requirements && <p className="legacy-warning" role="alert">The official requirements for this program cannot currently be displayed safely. A reference-only view is shown and may be incomplete.</p>}{rows.map((row) => {
      const placedHere = activePlan.visible.filter((entry: any) => placements[entry.code] && entry.semesterKey === row.key);
      return <section className="semester-row" key={row.key}><div className="semester-title"><strong>{row.title}</strong><span>{row.subtitle}</span>{/^Semester \d+$/.test(row.title) && <button className="add-course-control" type="button" aria-label={`Add a course to ${row.title}`} onClick={() => { setPlacementTarget(row.key); setSelected(null); setMinorPanel(false); setPendingPlacement(null); setQuery(""); }}>+ Add course</button>}</div><div className={`semester-courses${row.requirements ? " structured-requirements" : ""}`}>{row.requirements?.map(({ occurrence, definition }) => <StructuredRequirementView key={occurrence.id} node={definition} instanceId={occurrence.id} occurrenceId={occurrence.id} semesterKey={row.key} owner={program?.name ?? "Program"} plannerState={structuredPlanner} setPlannerState={setStructuredPlanner} adapterOptions={{ atlas, courses, program, activeContext: [row.pathLabel ?? activePath], admissionCohort: structuredPlanner.admissionCohort }} courseMap={courseMap} completed={completed} eligibility={eligibility} prerequisiteStatuses={prerequisiteStatuses} minorCodes={minorCodes} hiddenCourseRenderIds={hiddenCourseRenderIds} onOpenCourse={(code, id) => { const course = courseMap.get(code); setSelected({ id: id ?? `catalogue-${code}`, code, name: course?.name ?? "Catalogue details unavailable", type: "course", source: course?.source }); setPlacementTarget(null); setQuery(""); }} onOpenChoice={(choice) => { setSelected(choice); setPlacementTarget(null); setQuery(""); }} />)}{row.items.map((item) => { const chosenCode = item.type === "slot" ? slotSelections[item.id] : ""; const display = chosenCode ? courseMap.get(chosenCode) : null; const shownCode = display?.code ?? item.code; if (hiddenCourseRenderIds.has(item.id) && shownCode) return null; const shownName = display?.name ?? item.name; const nodeCodes = item.type === "course" ? item.code : chosenCode; const state = prerequisiteState(item); const related = selected?.type === "course" && (directBefore.includes(shownCode) || directAfter.includes(shownCode)); const planningLabel = chosenCode ? `${item.code} · Planned course` : item.type === "course" ? "Required course" : "Elective choice"; return <button key={item.id} data-code={shownCode} data-codes={nodeCodes} type="button" aria-label={`${shownCode} ${shownName}. ${planningLabel}${eligibility && state ? `. ${PREREQUISITE_STATUS_TEXT[state]}` : ""}`} className={`course-node ${item.type}${minorCodes.has(shownCode) ? " minor-match" : ""}${related ? " related" : ""}${selected?.id === item.id ? " selected" : ""}${prerequisiteClass(item)}`} onClick={() => chooseItem(item.type === "slot" ? { ...item, officialSemesterKey: row.key, definitionId: item.id } : item)}><strong>{shownCode}</strong><span>{shownName}</span><small>{planningLabel}</small>{minorCodes.has(shownCode) && <small>Counts toward selected minor</small>}{eligibility && state && <small className="prerequisite-state-text">{PREREQUISITE_STATUS_TEXT[state]}</small>}</button>; })}{placedHere.map((entry: any) => { const course = courseMap.get(entry.code); const status = completed.has(entry.code) ? "completed" : prerequisiteStatuses.get(entry.code) ?? "none"; const placementLabel = entry.kind === "moved" ? `Moved from ${entry.origin?.semesterLabel ?? "official semester"}` : "Extra course"; return <button key={`placement-${entry.code}`} data-code={entry.code} data-codes={entry.code} type="button" aria-label={`${entry.code} ${course?.name ?? "Catalogue details unavailable"}. ${placementLabel}`} className={`course-node course placed-course ${entry.kind}${eligibility ? ` prerequisite-${status}` : ""}`} onClick={() => { setSelected({ id: `placement-${entry.code}`, code: entry.code, name: course?.name ?? "Catalogue details unavailable", type: "course", source: course?.source }); setPlacementTarget(null); }}><strong>{entry.code}</strong><span>{course?.name}</span><small>{placementLabel}</small>{completed.has(entry.code) && <small>Completed</small>}{eligibility && <small className="prerequisite-state-text">{PREREQUISITE_STATUS_TEXT[status]}</small>}</button>; })}</div></section>;
    })}</div>
      <aside className="detail-panel" aria-live="polite">
        {!selected && !minorPanel && !placementTarget && <><p className="panel-label">Program overview</p><h3>{program?.name}</h3><p className="panel-copy">Select a course to inspect its official information and direct connections. Select a requirement slot to search only its permitted choices.</p><dl><div><dt>Calendar</dt><dd>2026-2027 Undergraduate Calendar</dd></div><div><dt>Displayed</dt><dd>{rows.length} academic periods and {program?.structured_requirements ? structuredChoiceCount : displayedItems.filter((item) => item.type === "slot").length} active choice slots</dd></div><div><dt>Completed</dt><dd>{completed.size} courses marked</dd></div></dl>{program && <a className="official-link" href={program.source} target="_blank" rel="noreferrer">Official TMU program source</a>}</>}
        {placementTarget && <><button className="panel-close" type="button" onClick={() => { setPlacementTarget(null); setPendingPlacement(null); setQuery(""); }}>Close</button><p className="panel-label">Add a course</p><h3>{rows.find((row) => row.key === placementTarget)?.title}</h3><p className="panel-copy">Search the current course catalogue. A course already required or selected elsewhere will be moved here; any other course will be labelled Extra course.</p><p className="placement-disclaimer">Placing a course in this semester does not prove it is offered then or guarantee TMU enrolment eligibility.</p><label className="slot-search">Search all courses<input value={query} onChange={(event) => { setQuery(event.target.value); setPendingPlacement(null); }} placeholder="Course code, title or topic" /></label>{pendingPlacement && <div className="placement-confirmation" role="alert"><strong>Check requirements manually</strong><p>{pendingPlacement} has requirements this planner cannot verify automatically. Review its official course details before placing it.</p><button type="button" onClick={() => { const course = courseMap.get(pendingPlacement); if (course) submitPlacement(course, true); }}>Place course after manual review</button><button type="button" onClick={() => setPendingPlacement(null)}>Cancel</button></div>}<div className="slot-results placement-results">{placementResults.map((course) => { const status = prerequisiteStatuses.get(course.code) ?? "none"; const origins = activePlan.originsByCode.get(course.code) ?? []; const existing = placements[course.code]; const alreadyHere = existing?.destinationSemesterKey === placementTarget || (!existing && origins.length === 1 && origins[0].semesterKey === placementTarget); const ambiguous = !existing && origins.length > 1; const disabled = status === "unmet" || ambiguous || alreadyHere; const action = alreadyHere ? "Already in this semester" : ambiguous ? "Multiple requirements" : status === "unmet" ? "Prerequisites not met" : existing || origins.length === 1 ? "Move here" : "Add course"; return <article key={course.code}><button type="button" onClick={() => { setSelected({ id: `catalogue-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source }); setPlacementTarget(null); }}><strong>{course.code}</strong><span>{course.name}</span><small>{PREREQUISITE_STATUS_TEXT[status]}</small>{ambiguous && <small>Connected to multiple active requirements; the planner cannot choose an origin.</small>}</button><button className="select-course" type="button" disabled={disabled} onClick={() => submitPlacement(course)}>{action}</button></article>; })}</div></>}
        {selected?.type === "course" && !placementTarget && <><button className="panel-close" type="button" onClick={() => setSelected(null)}>Close</button><p className="panel-label">Course details</p><h3>{selected.code}</h3><p className="panel-course-name">{selected.name}</p><button className="completion-control" type="button" aria-pressed={completed.has(selected.code)} onClick={() => toggleCompleted(selected.code)}>{completed.has(selected.code) ? "Remove completed" : "Mark completed"}</button>{placements[selected.code] && <div className="placement-controls"><strong>{placements[selected.code].kind === "moved" ? `Moved from ${placements[selected.code].origin?.semesterLabel ?? "official semester"}` : "Extra course"}</strong><label>Move to semester<select aria-label={`Move ${selected.code} to semester`} value={placements[selected.code].destinationSemesterKey} onChange={(event) => { const course = courseMap.get(selected.code); if (!course) return; const result = placeCourse({ placements, code: course.code, destinationSemesterKey: event.target.value, officialOrigins: activePlan.originsByCode.get(course.code) ?? [], catalogueCodes, prerequisiteStatus: prerequisiteStatuses.get(course.code), manualCheckAcknowledged: placements[selected.code].manualCheckAcknowledged }); if (result.status === "placed") setPlacements(result.placements); }}>{rows.filter((row) => /^Semester \d+$/.test(row.title)).map((row) => <option key={row.key} value={row.key}>{row.title}</option>)}</select></label><button type="button" aria-label={`Remove ${selected.code} from plan`} onClick={() => { setPlacements((current) => removeCoursePlacement(current, selected.code)); setSelected(null); }}>Remove from plan</button><p>Removing a moved required course restores it to its official semester.</p></div>}<p className="panel-copy">{selectedRecord?.description}</p><section className={`prerequisite-summary prerequisite-${selectedPrerequisiteStatus}`} aria-label={`Prerequisite status: ${PREREQUISITE_STATUS_TEXT[selectedPrerequisiteStatus]}`}><strong>Prerequisite status</strong><p>{PREREQUISITE_STATUS_TEXT[selectedPrerequisiteStatus]}</p></section><dl><div><dt>Official prerequisite text</dt><dd>{selectedRecord?.prerequisites.join("; ") || "No prerequisites listed."}</dd></div>{selectedExplanation.logic.length > 0 && <div><dt>How the requirements combine</dt><dd>{selectedExplanation.logic.map((entry, index) => <p key={index}>{entry.text}</p>)}</dd></div>}<div><dt>Known prerequisite courses</dt><dd>{directBefore.length ? <span className="prerequisite-links">{directBefore.map((code) => <button key={code} type="button" onClick={() => openCourse(code)}>{code}{completed.has(code) ? " — completed" : " — inspect"}</button>)}</span> : "No known catalogue course references"}</dd></div>{selectedExplanation.missingCourses.length > 0 && <div><dt>Missing known course requirements</dt><dd>{selectedExplanation.missingCourses.join(", ")}<small>AND/OR choices are shown above; not every listed course is necessarily required.</small></dd></div>}{selectedExplanation.satisfiedCourses.length > 0 && <div><dt>Satisfied known course requirements</dt><dd>{selectedExplanation.satisfiedCourses.join(", ")}</dd></div>}{selectedExplanation.manualConditions.length > 0 && <div><dt>Requirements to check manually</dt><dd>{selectedExplanation.manualConditions.map((condition, index) => <p key={`${condition.category}-${index}`}><strong>{condition.label}:</strong> {condition.text}</p>)}</dd></div>}{selectedExplanation.unknownReferences.length > 0 && <div><dt>Courses not found in the current catalogue</dt><dd>{selectedExplanation.unknownReferences.map((reference, index) => <p className="unknown-reference" key={`${reference.code}-${index}`}>{reference.code} — check this official course reference manually.</p>)}</dd></div>}{selectedExplanation.warnings.length > 0 && <div><dt>Items to check manually</dt><dd>{selectedExplanation.warnings.map((warning) => <p key={warning}>{warning}</p>)}</dd></div>}{selectedExplanation.annotations.length > 0 && <div><dt>Relevant source notes</dt><dd>{selectedExplanation.annotations.map((annotation) => <p key={annotation}>{annotation}</p>)}</dd></div>}<div><dt>Corequisites</dt><dd>{selectedRecord?.corequisites.join("; ") || "None listed"}</dd></div><div><dt>Antirequisites</dt><dd>{selectedRecord?.antirequisites.join("; ") || "None listed"}</dd></div><div><dt>Restrictions and notes</dt><dd>{selectedRecord?.restrictions.join(" ") || "No restriction listed"}</dd></div><div><dt>Requires on this map</dt><dd>{directBefore.join(", ") || "No direct prerequisite course shown"}</dd></div><div><dt>Unlocks on this map</dt><dd>{directAfter.join(", ") || "No immediate dependent course shown"}</dd></div></dl><a className="official-link" href={selectedRecord?.source || program?.source} target="_blank" rel="noreferrer">Official TMU course page</a></>}
        {selectedSlot && <><button className="panel-close" type="button" onClick={() => setSelected(null)}>Close</button><p className="panel-label">Requirement search</p><h3>{selectedSlot.code}</h3><p className="panel-copy">Results include only courses allowed for this official requirement. Selecting a course plans it; it does not mark the course completed.</p>{selectedSlotCodes.length > 0 && <div className="selected-choice"><strong>Planned selections:</strong>{selectedSlotCodes.map((code: string) => <p key={code}>{code} {courseMap.get(code)?.name}<button type="button" aria-label={`Remove ${code} from ${selectedSlot.code}`} onClick={() => { const course = courseMap.get(code); if (course) selectForSlot(selectedSlot, course); }}>Remove</button></p>)}</div>}<label className="slot-search">Search allowed courses<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Course code, title or topic" /></label><div className="slot-results">{slotResults.map((course) => { const alreadyHere = selectedSlotCodes.includes(course.code); const duplicate = activePlan.originsByCode.has(course.code) && !alreadyHere; const atMaximum = Boolean(selectedSlot.structuredInstanceId && selectedSlotCodes.length >= (selectedSlot.maximum ?? 1) && !alreadyHere); return <article key={course.code} className={minorCodes.has(course.code) ? "minor-result" : ""}><button type="button" onClick={() => setSelected({ id: `${selectedSlot.id}-detail-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source })}><strong>{course.code}</strong><span>{course.name}</span>{selectedSlot.allowedGroups?.[course.code] && <small>{selectedSlot.allowedGroups[course.code]}</small>}{minorCodes.has(course.code) && <small>Counts toward selected minor</small>}</button><button className="select-course" type="button" disabled={duplicate || atMaximum} aria-label={`${alreadyHere ? "Remove" : "Select"} ${course.code} for ${selectedSlot.code}`} onClick={() => selectForSlot(selectedSlot, course)}>{alreadyHere ? "Remove" : duplicate ? "Already selected" : atMaximum ? "Maximum selected" : "Select"}</button></article>; })}{!selectedSlot.allowedCodes?.length && <p>This official requirement cannot currently be displayed safely. No substitute course list is shown.</p>}{selectedSlot.allowedCodes?.length && slotResults.length === 0 && <p>No allowed course matches this search.</p>}</div>{selectedSlot.unavailableCandidates?.length ? <div className="restriction-note"><strong>Unavailable official courses</strong>{selectedSlot.unavailableCandidates.map((candidate, index) => <p key={`${candidate.code}-${index}`}>{candidate.code ?? "Official reference"}: {studentFacingReview(candidate.reason, "TMU lists this course, but the planner cannot currently confirm that it applies here. Check the official source.")}</p>)}</div> : null}{selectedSlot.source && <a className="official-link" href={selectedSlot.source} target="_blank" rel="noreferrer">View official TMU table or rules</a>}{selectedSlot.rules?.length ? <div className="restriction-note"><strong>Official table rules</strong>{selectedSlot.rules.map((text) => <p key={text}>{text}</p>)}</div> : null}{selectedSlot.restrictions?.length ? <div className="restriction-note"><strong>Official restrictions and conditions</strong>{selectedSlot.restrictions.map((rule) => <p key={`${rule.program_label}-${rule.text}`}>{rule.text}<small>{rule.clauses.every((clause) => clause.status === "enforced") ? "Applied to these results" : "Some official rules require manual review"}</small></p>)}</div> : null}</>}
        {minorPanel && minor && <><button className="panel-close" type="button" onClick={() => setMinorPanel(false)}>Close</button><p className="panel-label">Minor planner</p><h3>{cleanMinorName(minor.name)}</h3>{minor.structured_requirements ? <StructuredRequirementView node={minor.structured_requirements} instanceId={minor.structured_requirements.id} owner={minor.name} plannerState={structuredPlanner} setPlannerState={setStructuredPlanner} adapterOptions={{ atlas, courses, program, activeContext: [activePath], admissionCohort: structuredPlanner.admissionCohort }} courseMap={courseMap} completed={completed} eligibility={eligibility} prerequisiteStatuses={prerequisiteStatuses} minorCodes={minorCodes} onOpenCourse={openCourse} onOpenChoice={(choice) => { setSelected(choice); setMinorPanel(false); }} /> : <div className="legacy-warning" role="alert">The official minor requirements cannot currently be displayed safely. The reference-only information is not selectable.</div>}</>}
        <div className="minor-summary"><strong>{minor ? cleanMinorName(minor.name) : "No minor selected"}</strong>{minor ? <><p>{minor.required_course_count ? `${minor.required_course_count} courses are required.` : "See the official curriculum groups for the required total."} Highlighted courses occur in the official minor curriculum.</p><button type="button" onClick={() => { setMinorPanel(true); setSelected(null); }}>View Minor Courses</button></> : <p>Select a compatible minor to reveal possible curriculum overlap.</p>}</div>
      </aside></div>
    <section className="atlas-guide" id="guide"><p className="atlas-kicker">Quick start</p><div><article><strong>1</strong><h3>Choose a program</h3><p>Select your program and curriculum path to view the full published course sequence.</p></article><article><strong>2</strong><h3>Explore the map</h3><p>Click courses for details and connections. Click requirement slots to search only officially permitted choices.</p></article><article><strong>3</strong><h3>Try planning modes</h3><p>Use a compatible minor overlay or the prerequisite check to explore courses that may support your academic plan.</p></article></div><a className="guide-page-link" href="./guide.html">Read the complete guide</a><p className="site-disclaimer">TMU Program Map is an independent planning tool and is not affiliated with or endorsed by Toronto Metropolitan University. Information is linked to official TMU sources, but requirements and course availability may change. Always confirm important academic decisions using your Academic Advisement Report, the current Undergraduate Calendar and your program department.</p></section>
    <footer><div><strong>TMU Program Map</strong><span>Built to make TMU program planning easier to understand.</span></div><a href="https://www.torontomu.ca/calendar/2026-2027/" target="_blank" rel="noreferrer">Official TMU Calendar</a></footer>
  </main>;
}
