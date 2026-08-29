"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";

type CourseRecord = { code: string; name: string; description: string; sections: string[]; prerequisites: string[]; corequisites: string[]; antirequisites: string[]; restrictions: string[]; source: string; requisite_text?: string; open_elective_status?: string; topic_tags_inferred?: string[] };
type EvidenceBlock = { text: string; course_codes: string[] };
type AtlasSemester = { number: number; blocks: EvidenceBlock[] };
type AtlasSequence = { period: string; context: string[]; semesters: AtlasSemester[]; period_blocks: EvidenceBlock[]; display_mode: "semester" | "published_period"; path_key: string; path_label: string };
type AtlasProgram = { id: string; name: string; title: string; source: string; sequences: AtlasSequence[] };
type MinorOption = { text: string; course_codes: string[] };
type MinorGroup = { label: string; options: MinorOption[] };
type AtlasMinor = { name: string; title: string; required_course_count: number | null; exclusions: string[]; groups: MinorGroup[]; notes: string[]; source: string };
type AtlasTable = { name: string; title: string; course_codes: string[]; rules: string[]; groups: { label: string; course_codes: string[] }[]; source: string };
type SharedRequirement = { label: string; source: string; course_codes?: string[]; restrictions: { program_label: string; text: string }[] };
type Compatibility = { program: string; minor: string; status: string };
type AtlasDataset = { programs: AtlasProgram[]; minors: AtlasMinor[]; program_tables: AtlasTable[]; compatibility: Compatibility[]; shared_requirements: Record<string, SharedRequirement> };
type MapItem = { id: string; code: string; name: string; type: "course" | "slot"; allowedCodes?: string[]; allowedGroups?: Record<string, string>; source?: string; additionalSources?: { label: string; url: string }[]; evidence?: string; restrictions?: string[]; rules?: string[] };
type MapRow = { key: string; title: string; subtitle: string; items: MapItem[] };
type ConnectionLine = { x1: number; y1: number; x2: number; y2: number; direction: "incoming" | "outgoing" };

const courseUrls = ["data/electives.json", "electives.json"];
const atlasUrls = ["data/course-atlas.json", "course-atlas.json"];
const courseCodePattern = /\b[A-Z]{2,4} \d{3}\b/g;
const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const requirementStart = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES|CORE ELECTIVE(?:\s+GROUP\s*\d+|\s*\(PRACTICUM\))?\s*[†¶*]?|OPEN ELECTIVES?\s*[†¶*]?|REQUIRED GROUP\s*\d*\s*[†¶*]?(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/gi;

function codesIn(texts: string[] = []) { return [...new Set(texts.flatMap((text) => text.match(courseCodePattern) ?? []))]; }
function cleanMinorName(name: string) { return name.replace(/\s*\(opens in new window\)\s*/gi, "").trim(); }
function requirementCount(text: string) {
  const numeric = text.match(/\b(\d+)\s+(?:courses?|open electives?)/i)?.[1];
  if (numeric) return Number(numeric);
  const word = text.match(/\b(one|two|three|four|five|six|seven|eight)\s+(?:courses?|open electives?)/i)?.[1]?.toLowerCase();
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
  if (!requirement) return [];
  const name = program.name.toLowerCase();
  return requirement.restrictions.filter((rule) => {
    const labels = rule.program_label.toLowerCase();
    return labels === name || labels.split(/,|\band\b/).some((label) => label.trim() === name) || name.includes(labels) || labels.includes(name);
  }).map((rule) => rule.text);
}
function permittedByRestrictions(course: CourseRecord, restrictions: string[]) {
  const code = course.code;
  const prefix = code.split(" ")[0];
  for (const text of restrictions) {
    const exceptions = codesIn([text.match(/(?:except(?:ion)?(?: of)?|other than)[\s\S]*/i)?.[0] ?? ""]);
    const explicit = codesIn([text.split(/except(?:ion)?|other than/i)[0]]);
    if (explicit.includes(code) && /not available|cannot|may not|No /i.test(text)) return false;
    const range = text.match(/(?:any\s+)?([A-Z]{2,4}) courses? between \1 (\d{3}) and \1 (\d{3})/i);
    if (range && prefix === range[1].toUpperCase()) {
      const number = Number(code.split(" ")[1]);
      if (number >= Number(range[2]) && number <= Number(range[3]) && !exceptions.includes(code)) return false;
    }
    const prefixRule = text.match(/(?:any|No)\s+([A-Z]{2,4})(?:\s+or\s+([A-Z]{2,4}))?\s+courses?/i);
    if (prefixRule && [prefixRule[1], prefixRule[2]].filter(Boolean).map((item) => item.toUpperCase()).includes(prefix) && !exceptions.includes(code)) return false;
    const namedPrefix = text.match(/\b([A-Z]{2,4}) courses are not available/i)?.[1];
    if (namedPrefix?.toUpperCase() === prefix) return false;
  }
  return true;
}
function programTables(program: AtlasProgram, text: string, tables: AtlasTable[]) {
  const roman = text.match(/Table\s+([IVX]+)/i)?.[1]?.toUpperCase();
  if (!roman) return [];
  const own = tables.filter((table) => table.source.startsWith(program.source));
  return own.filter((table) => new RegExp(`tables?[\\s\\S]*\\b${roman}\\b`, "i").test(`${table.name} ${table.title}`));
}
function allowedForRequirement(text: string, program: AtlasProgram, atlas: AtlasDataset, courses: CourseRecord[]) {
  const key = sharedKey(text);
  if (key) {
    const shared = atlas.shared_requirements[key];
    const allowed = key === "open_elective" ? courses.filter((course) => course.open_elective_status === "eligible" || course.sections.includes("Open Elective")).map((course) => course.code) : shared.course_codes ?? [];
    const restrictions = programRestrictions(program, shared);
    return { codes: allowed.filter((code) => { const course = courses.find((item) => item.code === code); return course ? permittedByRestrictions(course, restrictions) : false; }), source: shared.source, restrictions, groups: {}, rules: [] };
  }
  const tables = programTables(program, text, atlas.program_tables);
  return { codes: [...new Set(tables.flatMap((table) => table.course_codes))], source: tables[0]?.source, restrictions: [], groups: Object.fromEntries(tables.flatMap((table) => table.groups.flatMap((group) => group.course_codes.map((code) => [code, group.label])))), rules: tables.flatMap((table) => table.rules) };
}
function blocksToItems(blocks: EvidenceBlock[], rowKey: string, program: AtlasProgram, atlas: AtlasDataset, courses: CourseRecord[], courseMap: Map<string, CourseRecord>) {
  const items: MapItem[] = [];
  let pending: { text: string; codes: string[]; source?: string; restrictions: string[] } | null = null;
  const addSlots = (text: string, codes: string[], source?: string, restrictions: string[] = [], groups: Record<string, string> = {}, rules: string[] = []) => {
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
      const merged = `${pending.text} ${text}`; const allow = allowedForRequirement(merged, program, atlas, courses); addSlots(merged, allow.codes, allow.source, allow.restrictions, allow.groups, allow.rules); pending = null; continue;
    }
    if (/^CORE ELECTIVE\/OPEN ELECTIVE\s*:/i.test(text)) {
      flush();
      const core = allowedForRequirement(text.replace(/^CORE ELECTIVE\/OPEN ELECTIVE/i, "CORE ELECTIVE"), program, atlas, courses);
      const open = allowedForRequirement("OPEN ELECTIVE: One Open Elective", program, atlas, courses);
      addSlots(text.replace(/^CORE ELECTIVE\/OPEN ELECTIVE/i, "Core or Open Elective"), [...core.codes, ...open.codes], core.source ?? open.source, [...core.restrictions, ...open.restrictions], core.groups, core.rules);
      const item = items.at(-1); if (item && open.source && open.source !== item.source) item.additionalSources = [{ label: "Official TMU Open Elective rules", url: open.source }];
      continue;
    }
    if (/^LIBERAL STUDIES\/CORE ELECTIVE\s*:/i.test(text)) {
      flush();
      const liberal = allowedForRequirement("LIBERAL STUDIES: One course from Table B - Upper Level Liberal Studies", program, atlas, courses);
      const core = allowedForRequirement(text.replace(/^LIBERAL STUDIES\/CORE ELECTIVE/i, "CORE ELECTIVE"), program, atlas, courses);
      addSlots(text.replace(/^LIBERAL STUDIES\/CORE ELECTIVE/i, "Upper Liberal or Core Elective"), [...liberal.codes, ...core.codes], liberal.source, [...liberal.restrictions, ...core.restrictions], core.groups, core.rules);
      const item = items.at(-1); if (item && core.source && core.source !== item.source) item.additionalSources = [{ label: "Official TMU Core Elective table", url: core.source }];
      continue;
    }
    const requirements = splitRequirements(text);
    if (requirements.length) {
      flush();
      for (const requirement of requirements) {
        const allow = allowedForRequirement(requirement, program, atlas, courses);
        if (allow.codes.length || sharedKey(requirement) || /Table\s+[IVX]+/i.test(requirement)) addSlots(requirement, allow.codes, allow.source, allow.restrictions, allow.groups, allow.rules);
        else pending = { text: requirement, codes: [], source: program.source, restrictions: [] };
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
function requirementMet(course: CourseRecord | undefined, completed: Set<string>) {
  if (!course?.prerequisites.length) return true;
  return course.prerequisites.every((group) => { const codes = codesIn([group]); return codes.length > 0 && (/\bor\b/i.test(group) ? codes.some((code) => completed.has(code)) : codes.every((code) => completed.has(code))); });
}

function ExportMap({ exportRef, program, pathLabel, minorName, rows, courseMap, slotSelections, completed, minorCodes, dark }: { exportRef: React.RefObject<HTMLElement | null>; program?: AtlasProgram; pathLabel: string; minorName: string; rows: MapRow[]; courseMap: Map<string, CourseRecord>; slotSelections: Record<string, string>; completed: Set<string>; minorCodes: Set<string>; dark: boolean }) {
  return <section ref={exportRef} className={dark ? "map-export-surface dark" : "map-export-surface"} aria-hidden="true">
    <header><div className="export-brand"><span>PM</span><div><strong>TMU Program Map</strong><small>Independent student project - not affiliated with Toronto Metropolitan University</small></div></div><div><strong>{program?.name}</strong><span>{pathLabel}</span>{minorName && <span>Minor overlay: {minorName}</span>}</div></header>
    <div className="export-legend"><span><i className="required-swatch" />Required</span><span><i className="choice-swatch" />Choice</span><span><i className="minor-swatch" />Minor overlap</span><span><i className="completed-swatch" />Completed</span></div>
    <div className="export-rows">{rows.map((row) => <section className="export-row" key={row.key}><div className="semester-title"><strong>{row.title}</strong><span>{row.subtitle}</span></div><div className="semester-courses">{row.items.map((item) => { const chosenCode = item.type === "slot" ? slotSelections[item.id] : ""; const record = chosenCode ? courseMap.get(chosenCode) : undefined; const code = record?.code ?? item.code; const name = record?.name ?? item.name; return <div key={item.id} className={`course-node ${item.type}${minorCodes.has(code) ? " minor-match" : ""}${completed.has(code) ? " completed-export" : ""}`}><strong>{code}</strong><span>{name}</span>{chosenCode && <small>{item.code}</small>}{minorCodes.has(code) && <small>Counts toward selected minor</small>}{completed.has(code) && <small>Completed</small>}</div>; })}</div></section>)}</div>
    <footer><span>2026-2027 Undergraduate Calendar</span><span>Planning aid only - always confirm with official TMU sources.</span></footer>
  </section>;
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
  const [minorSelections, setMinorSelections] = useState<Set<string>>(new Set());
  const [minorPanel, setMinorPanel] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [connectionLines, setConnectionLines] = useState<ConnectionLine[]>([]);
  const mapRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const load = async <T,>(urls: string[]) => { for (const url of urls) { const response = await fetch(new URL(url, document.baseURI)); if (response.ok) return response.json() as Promise<T>; } throw new Error("Dataset unavailable"); };
    Promise.all([load<AtlasDataset>(atlasUrls), load<{ courses: CourseRecord[] }>(courseUrls)]).then(([atlasData, courseData]) => { setAtlas(atlasData); setCourses(courseData.courses); }).catch(() => { setAtlas(null); setCourses([]); });
  }, []);

  const courseMap = useMemo(() => new Map(courses.map((course) => [course.code, course])), [courses]);
  const program = atlas?.programs.find((item) => item.id === programId) ?? atlas?.programs.find((item) => item.name === "Computer Science") ?? atlas?.programs[0];
  const pathOptions = useMemo(() => { if (!program) return []; const options = new Map<string, string>(); for (const sequence of program.sequences) if (!/common/i.test(sequence.path_label)) options.set(sequence.path_key, sequence.path_label); if (!options.size) options.set("all", program.name); return [...options].map(([key, label]) => ({ key, label })); }, [program]);
  const activePathKey = pathOptions.some((option) => option.key === pathKey) ? pathKey : pathOptions[0]?.key ?? "all";
  const sequences = useMemo(() => { if (!program) return []; const exact = program.sequences.filter((sequence) => sequence.path_key === activePathKey); const common = program.sequences.filter((sequence) => /common/i.test(sequence.path_label)); const selectedSequences = [...common, ...exact].length ? [...common, ...exact] : program.sequences; return selectedSequences.filter((sequence, index, all) => all.findIndex((candidate) => candidate.period === sequence.period && candidate.path_key === sequence.path_key) === index); }, [activePathKey, program]);
  const rows = useMemo<MapRow[]>(() => { if (!program || !atlas) return []; return sequences.flatMap((sequence) => sequence.semesters.length ? sequence.semesters.map((semester) => { const key = `${sequence.path_key}-${sequence.period}-${semester.number}`; return { key, title: `Semester ${semester.number}`, subtitle: `Year ${Math.ceil(semester.number / 2)}`, items: blocksToItems(semester.blocks, key, program, atlas, courses, courseMap) }; }) : (() => { const key = `${sequence.path_key}-${sequence.period}`; return [{ key, title: sequence.period, subtitle: "Published together by TMU", items: blocksToItems(sequence.period_blocks, key, program, atlas, courses, courseMap) }]; })()).filter((row, index, all) => all.findIndex((candidate) => candidate.title === row.title && JSON.stringify(candidate.items) === JSON.stringify(row.items)) === index); }, [atlas, courseMap, courses, program, sequences]);

  const compatibleMinors = useMemo(() => { if (!atlas || !program) return []; const statuses = new Map(atlas.compatibility.filter((item) => item.program === program.name).map((item) => [item.minor, item.status])); return atlas.minors.filter((minor) => statuses.get(minor.name) !== "officially_excluded"); }, [atlas, program]);
  const activeMinorName = compatibleMinors.some((minor) => minor.name === minorName) ? minorName : "";
  const minor = compatibleMinors.find((item) => item.name === activeMinorName);
  const minorCodes = useMemo(() => new Set(minor?.groups.flatMap((group) => group.options.flatMap((option) => option.course_codes)) ?? []), [minor]);
  const displayedItems = useMemo(() => rows.flatMap((row) => row.items), [rows]);
  const displayedCourses = useMemo(() => displayedItems.filter((item) => item.type === "course"), [displayedItems]);
  const selectedRecord = selected?.type === "course" ? courseMap.get(selected.code) : undefined;
  const directBefore = useMemo(() => codesIn(selectedRecord?.prerequisites ?? []), [selectedRecord]);
  const directAfter = useMemo(() => selected?.type === "course" ? displayedCourses.filter((item) => codesIn(courseMap.get(item.code)?.prerequisites ?? []).includes(selected.code)).map((item) => item.code) : [], [courseMap, displayedCourses, selected]);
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

  const resetPlanner = () => { setSelected(null); setCompleted(new Set()); setSlotSelections({}); setMinorSelections(new Set()); setMinorPanel(false); setQuery(""); };
  const chooseProgram = (id: string) => { setProgramId(id); setMinorName(""); resetPlanner(); };
  const chooseItem = (item: MapItem) => { if (eligibility && item.type === "course") setCompleted((previous) => { const next = new Set(previous); if (next.has(item.code)) next.delete(item.code); else next.add(item.code); return next; }); setSelected(item); setQuery(""); };
  const selectForSlot = (slot: MapItem, course: CourseRecord) => { if (Object.entries(slotSelections).some(([id, code]) => id !== slot.id && code === course.code)) return; setSlotSelections((current) => ({ ...current, [slot.id]: course.code })); setSelected({ id: `${slot.id}-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source }); };
  const eligibilityClass = (item: MapItem) => { if (!eligibility || item.type !== "course") return ""; if (completed.has(item.code)) return " completed"; return requirementMet(courseMap.get(item.code), completed) ? " available" : " locked"; };
  const exportPlan = async () => {
    if (!program || !exportRef.current || exporting) return;
    setExporting(true);
    try {
      const width = exportRef.current.scrollWidth;
      const height = exportRef.current.scrollHeight;
      const dataUrl = await toPng(exportRef.current, { cacheBust: true, pixelRatio: 2, width, height, backgroundColor: dark ? "#111418" : "#f6f7f8" });
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `${program.id}-program-map.png`;
      link.click();
    } finally {
      setExporting(false);
    }
  };
  const selectedSlot = selected?.type === "slot" ? selected : null;
  const selectedSlotCourse = selectedSlot ? courseMap.get(slotSelections[selectedSlot.id]) : undefined;

  return <main className={dark ? "atlas-site dark" : "atlas-site"}>
    <header className="atlas-header"><a className="atlas-brand" href="#top"><span>PM</span><div><strong>TMU Program Map</strong><small>Independent student project - not affiliated with Toronto Metropolitan University</small></div></a><nav><a href="#program-map">Programs</a><a href="./guide.html">Guide</a><a href="./about.html">About</a><span className="calendar-label">2026-2027 calendar</span><button type="button" onClick={() => setDark((value) => !value)}>{dark ? "Light mode" : "Dark mode"}</button></nav></header>
    <section className="atlas-intro" id="top"><p className="atlas-kicker">Undergraduate degree planning</p><h1>See the whole program.<br />Understand every choice.</h1><p>TMU Program Map helps Toronto Metropolitan University undergraduate students understand their programs in one place. Choose your program to view its full course sequence, explore requirement options, check course details and see how prerequisites connect.</p></section>
    <section className="atlas-toolbar" id="program-map"><label>Program<select value={program?.id ?? ""} onChange={(event) => chooseProgram(event.target.value)}>{atlas?.programs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Path<select value={activePathKey} onChange={(event) => { setPathKey(event.target.value); resetPlanner(); }}>{pathOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label><label>Minor overlay<select value={activeMinorName} onChange={(event) => { setMinorName(event.target.value); setMinorSelections(new Set()); setMinorPanel(false); }}><option value="">No minor selected</option>{compatibleMinors.map((item) => <option key={item.name} value={item.name}>{cleanMinorName(item.name)}</option>)}</select></label><button className={eligibility ? "eligibility active" : "eligibility"} type="button" onClick={() => setEligibility((value) => !value)}>{eligibility ? "Eligibility mode: On" : "Eligibility mode"}</button><button className="export-button" type="button" onClick={exportPlan} disabled={exporting}>{exporting ? "Creating image..." : "Export map image"}</button></section>
    <section className="program-heading"><div><p>{program?.title}</p><h2>{program?.name ?? "Loading programs"}</h2></div><div className="map-legend"><span><i className="required-swatch" />Required</span><span><i className="choice-swatch" />Choice</span><span><i className="minor-swatch" />Minor overlap</span><span><i className="incoming-swatch" />Requires</span><span><i className="outgoing-swatch" />Unlocks</span></div></section>
    <div className="atlas-workspace"><div className="semester-map" ref={mapRef}><svg className="connection-layer" aria-hidden="true"><defs><marker id="arrow-in" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker><marker id="arrow-out" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" /></marker></defs>{connectionLines.map((line, index) => <line key={index} className={line.direction} markerEnd={`url(#arrow-${line.direction === "incoming" ? "in" : "out"})`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />)}</svg>{rows.map((row) => <section className="semester-row" key={row.key}><div className="semester-title"><strong>{row.title}</strong><span>{row.subtitle}</span></div><div className="semester-courses">{row.items.map((item) => { const chosenCode = item.type === "slot" ? slotSelections[item.id] : ""; const display = chosenCode ? courseMap.get(chosenCode) : null; const shownCode = display?.code ?? item.code; const shownName = display?.name ?? item.name; const nodeCodes = item.type === "course" ? item.code : chosenCode; const related = selected?.type === "course" && (directBefore.includes(item.code) || directAfter.includes(item.code)); return <button key={item.id} data-code={shownCode} data-codes={nodeCodes} type="button" className={`course-node ${item.type}${minorCodes.has(shownCode) ? " minor-match" : ""}${related ? " related" : ""}${selected?.id === item.id ? " selected" : ""}${eligibilityClass(item)}`} onClick={() => chooseItem(item)}><strong>{shownCode}</strong><span>{shownName}</span>{chosenCode && <small>{item.code}</small>}{minorCodes.has(shownCode) && <small>Counts toward selected minor</small>}{eligibility && item.type === "course" && <small>{completed.has(item.code) ? "Completed" : requirementMet(courseMap.get(item.code), completed) ? "Available" : "Prerequisite needed"}</small>}</button>; })}</div></section>)}</div>
      <aside className="detail-panel" aria-live="polite">
        {!selected && !minorPanel && <><p className="panel-label">Program overview</p><h3>{program?.name}</h3><p className="panel-copy">Select a course to inspect its official information and direct connections. Select a requirement slot to search only its permitted choices.</p><dl><div><dt>Calendar</dt><dd>2026-2027 Undergraduate Calendar</dd></div><div><dt>Displayed</dt><dd>{rows.length} academic periods and {displayedItems.filter((item) => item.type === "slot").length} choice slots</dd></div><div><dt>Completed</dt><dd>{completed.size} courses marked</dd></div></dl>{program && <a className="official-link" href={program.source} target="_blank" rel="noreferrer">Official TMU program source</a>}</>}
        {selected?.type === "course" && <><button className="panel-close" type="button" onClick={() => setSelected(null)}>Close</button><p className="panel-label">Course details</p><h3>{selected.code}</h3><p className="panel-course-name">{selected.name}</p><p className="panel-copy">{selectedRecord?.description}</p><dl><div><dt>Prerequisites</dt><dd>{selectedRecord?.prerequisites.join("; ") || "None listed"}</dd></div><div><dt>Corequisites</dt><dd>{selectedRecord?.corequisites.join("; ") || "None listed"}</dd></div><div><dt>Antirequisites</dt><dd>{selectedRecord?.antirequisites.join("; ") || "None listed"}</dd></div><div><dt>Restrictions and notes</dt><dd>{selectedRecord?.restrictions.join(" ") || "No restriction listed"}</dd></div><div><dt>Requires on this map</dt><dd>{directBefore.join(", ") || "No direct prerequisite course shown"}</dd></div><div><dt>Unlocks on this map</dt><dd>{directAfter.join(", ") || "No immediate dependent course shown"}</dd></div></dl><a className="official-link" href={selectedRecord?.source || program?.source} target="_blank" rel="noreferrer">Official TMU course page</a></>}
        {selectedSlot && <><button className="panel-close" type="button" onClick={() => setSelected(null)}>Close</button><p className="panel-label">Requirement search</p><h3>{selectedSlot.code}</h3><p className="panel-copy">Search results are restricted to the official courses permitted for this exact requirement and program.</p>{selectedSlotCourse && <p className="selected-choice"><strong>Selected:</strong> {selectedSlotCourse.code} {selectedSlotCourse.name}</p>}<label className="slot-search">Search allowed courses<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Course code, title or topic" /></label><div className="slot-results">{slotResults.map((course) => { const duplicate = Object.values(slotSelections).includes(course.code) && slotSelections[selectedSlot.id] !== course.code; return <article key={course.code} className={minorCodes.has(course.code) ? "minor-result" : ""}><button type="button" onClick={() => setSelected({ id: `${selectedSlot.id}-detail-${course.code}`, code: course.code, name: course.name, type: "course", source: course.source })}><strong>{course.code}</strong><span>{course.name}</span>{selectedSlot.allowedGroups?.[course.code] && <small>{selectedSlot.allowedGroups[course.code]}</small>}{minorCodes.has(course.code) && <small>Counts toward selected minor</small>}</button><button className="select-course" type="button" disabled={duplicate} onClick={() => selectForSlot(selectedSlot, course)}>{duplicate ? "Already selected" : "Select"}</button></article>; })}{!selectedSlot.allowedCodes?.length && <p>This requirement has no verified selectable course list in the official data, so TMU Program Map does not display results.</p>}{selectedSlot.allowedCodes?.length && slotResults.length === 0 && <p>No allowed course matches this search.</p>}</div>{selectedSlot.source && <a className="official-link" href={selectedSlot.source} target="_blank" rel="noreferrer">View official TMU table or rules</a>}{selectedSlot.rules?.length ? <div className="restriction-note"><strong>Official table rules</strong>{selectedSlot.rules.map((text) => <p key={text}>{text}</p>)}</div> : null}{selectedSlot.restrictions?.length ? <div className="restriction-note"><strong>Program restrictions</strong>{selectedSlot.restrictions.map((text) => <p key={text}>{text}</p>)}</div> : null}</>}
        {minorPanel && minor && <><button className="panel-close" type="button" onClick={() => setMinorPanel(false)}>Close</button><p className="panel-label">Minor planner</p><h3>{cleanMinorName(minor.name)}</h3><p className="panel-course-name">{minorSelections.size} of {minor.required_course_count ?? "the required"} courses selected</p><div className="minor-groups">{minor.groups.filter((group) => group.options.some((option) => option.course_codes.length)).map((group) => <section key={group.label}><strong>{group.label}</strong>{group.options.filter((option) => option.course_codes.length).map((option) => <div key={option.text}><span>{option.text}</span>{option.course_codes.map((code) => <button key={code} type="button" className={minorSelections.has(code) ? "picked" : ""} onClick={() => setMinorSelections((current) => { const next = new Set(current); if (next.has(code)) next.delete(code); else next.add(code); return next; })}>{minorSelections.has(code) ? "Selected" : "Select"} {code}</button>)}</div>)}</section>)}</div><a className="official-link" href={minor.source} target="_blank" rel="noreferrer">Official TMU minor source</a></>}
        <div className="minor-summary"><strong>{minor ? cleanMinorName(minor.name) : "No minor selected"}</strong>{minor ? <><p>{minor.required_course_count ? `${minor.required_course_count} courses are required.` : "See the official curriculum groups for the required total."} Highlighted courses occur in the official minor curriculum.</p><button type="button" onClick={() => { setMinorPanel(true); setSelected(null); }}>View Minor Courses</button></> : <p>Select a compatible minor to reveal possible curriculum overlap.</p>}</div>
      </aside></div>
    <ExportMap exportRef={exportRef} program={program} pathLabel={pathOptions.find((option) => option.key === activePathKey)?.label ?? ""} minorName={minor ? cleanMinorName(minor.name) : ""} rows={rows} courseMap={courseMap} slotSelections={slotSelections} completed={completed} minorCodes={minorCodes} dark={dark} />
    <section className="atlas-guide" id="guide"><p className="atlas-kicker">Quick start</p><div><article><strong>1</strong><h3>Choose a program</h3><p>Select your program and curriculum path to view the full published course sequence.</p></article><article><strong>2</strong><h3>Explore the map</h3><p>Click courses for details and connections. Click requirement slots to search only officially permitted choices.</p></article><article><strong>3</strong><h3>Plan and export</h3><p>Try a minor overlay or Eligibility Mode, then export the complete customized program map as an image.</p></article></div><a className="guide-page-link" href="./guide.html">Read the complete guide</a><p className="site-disclaimer">TMU Program Map is an independent planning tool and is not affiliated with or endorsed by Toronto Metropolitan University. Information is linked to official TMU sources, but requirements and course availability may change. Always confirm important academic decisions using your Academic Advisement Report, the current Undergraduate Calendar and your program department.</p></section>
    <footer><div><strong>TMU Program Map</strong><span>Built to make TMU program planning easier to understand.</span></div><a href="https://www.torontomu.ca/calendar/2026-2027/" target="_blank" rel="noreferrer">Official TMU Calendar</a></footer>
  </main>;
}
