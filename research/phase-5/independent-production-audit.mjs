import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createStructuredPlannerState,
  groupedWarnings,
  scopeAssignmentAllowed,
  selectableCandidates,
  structuredProgramRows,
} from "../../app/structured-requirements.mjs";
import { resolveAcademicTables } from "../../app/academic-table-resolution.mjs";

const root = new URL("../../", import.meta.url);
const load = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const atlas = await load("public/data/course-atlas.json");
const electives = await load("public/data/electives.json");
const linked = await load("research/phase-4b/ambiguous-linked-prose-inventory.json");
const generation = await load("research/phase-4c/structured-requirement-generation-report.json");
const readiness = await load("research/phase-4c/structured-ui-readiness-report.json");
const catalogue = new Map(electives.courses.map((course) => [course.code, course]));

assert.equal(atlas.programs.length, 72);
assert.equal(atlas.minors.length, 69);
assert.equal(atlas.program_tables.length, 130);
assert.ok(atlas.programs.every((program) => program.structured_requirements?.type === "all_of"));
assert.ok(atlas.minors.every((minor) => minor.structured_requirements?.type === "selection_scope"));

const allNodes = [];
function visit(node, owner) {
  if (!node || typeof node !== "object") return;
  if (node.type) allNodes.push({ owner, node });
  for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach((child) => visit(child, owner));
}
atlas.programs.forEach((program) => visit(program.structured_requirements, `program:${program.name}`));
atlas.minors.forEach((minor) => visit(minor.structured_requirements, `minor:${minor.name}`));

let occurrenceCount = 0;
let missingDefinitions = 0;
let missingPlacementFields = 0;
for (const program of atlas.programs) {
  const definitions = new Map(program.structured_requirements.definitions.map((node) => [node.id, node]));
  assert.equal(definitions.size, program.structured_requirements.definitions.length);
  for (const path of program.structured_requirements.children) for (const term of path.children) {
    for (const field of ["program_id", "path_key", "path_label", "academic_year", "period", "term", "term_kind", "order"])
      if (term.placement?.[field] == null) missingPlacementFields += 1;
    for (const occurrence of term.children) {
      occurrenceCount += 1;
      if (!definitions.has(occurrence.definition_id)) missingDefinitions += 1;
      if (!occurrence.source_occurrence_ids?.length) missingPlacementFields += 1;
    }
  }
}
assert.equal(missingDefinitions, 0);
assert.equal(missingPlacementFields, 0);
assert.equal(readiness.unmapped_occurrences, 0);
assert.equal(readiness.multiply_mapped_occurrences, 0);
assert.equal(readiness.orphan_definitions, 0);

const tableSources = new Set(atlas.program_tables.map((table) => table.source));
assert.equal(tableSources.size, atlas.program_tables.length);
for (const table of atlas.program_tables) {
  assert.match(table.source, /^https:\/\/www\.torontomu\.ca\//);
  const references = [table.source];
  assert.deepEqual(resolveAcademicTables(references, atlas.program_tables), [table]);
  assert.deepEqual(resolveAcademicTables([`${table.source}not-the-same`], atlas.program_tables), []);
}
let exactTableReferences = 0;
for (const { node } of allNodes.filter(({ node }) => node.type === "table_reference")) {
  exactTableReferences += 1;
  const resolved = resolveAcademicTables([node.table_url], atlas.program_tables);
  assert.ok(resolved.length <= 1);
  if (resolved.length) assert.equal(resolved[0].source, node.table_url);
}
for (const requirement of Object.values(atlas.shared_requirements)) {
  assert.match(requirement.source, /^https:\/\/www\.torontomu\.ca\//);
}
assert.equal(atlas.shared_requirements.lower_liberal.course_codes.length, 131);
assert.equal(atlas.shared_requirements.upper_liberal.course_codes.length, 242);
assert.equal("course_codes" in atlas.shared_requirements.open_elective, false);
const sharedCounts = { liberal: 0, open: 0 };
const sharedExactFailures = [];
function auditShared(node, owner) {
  if (!node || typeof node !== "object") return;
  const kind = /^(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:/i.test(node.raw_text ?? "") ? "liberal"
    : /^OPEN ELECTIVES?\s*[*†¶]*\s*:/i.test(node.raw_text ?? "") ? "open" : null;
  if (kind && !["table_reference", "all_of", "bundle"].includes(node.type)) {
    sharedCounts[kind] += 1;
    const tableChildren = (node.children ?? []).filter((child) => child.type === "table_reference");
    const expected = kind === "liberal"
      ? new Set([atlas.shared_requirements.lower_liberal.source, atlas.shared_requirements.upper_liberal.source])
      : new Set([atlas.shared_requirements.open_elective.source]);
    const explicitCandidates = /from the following/i.test(node.raw_text) && (node.children ?? []).every((child) => child.type === "course_reference");
    if (!(node.type === "choose_n" && (explicitCandidates || (tableChildren.length === 1 && expected.has(tableChildren[0].table_url))))) sharedExactFailures.push([owner, node.id, node.raw_text]);
  }
  for (const child of node.children ?? []) auditShared(child, owner);
}
for (const program of atlas.programs) for (const definition of program.structured_requirements.definitions) auditShared(definition, program.name);
assert.deepEqual(sharedCounts, { liberal: 594, open: 411 });
assert.deepEqual(sharedExactFailures, []);

const warnings = [
  ...atlas.programs.flatMap((program) => groupedWarnings(`program:${program.name}`, program.structured_requirements)),
  ...atlas.minors.flatMap((minor) => groupedWarnings(`minor:${minor.name}`, minor.structured_requirements)),
];
assert.equal(warnings.length, 17);
const missingCatalogueWarnings = warnings.filter((node) => /absent from the current catalogue/i.test(node.diagnostic ?? node.validation?.diagnostic ?? ""));
const equivalentWarnings = warnings.filter((node) => node.raw_text === "or equivalent");
const staleSourceWarnings = warnings.filter((node) => /2021-2022/i.test(node.diagnostic ?? ""));
assert.equal(missingCatalogueWarnings.length, 15);
assert.equal(equivalentWarnings.length, 1);
assert.equal(staleSourceWarnings.length, 1);
assert.ok(missingCatalogueWarnings.every((node) => !catalogue.has(node.raw_text)));

const sixCourseMinors = atlas.minors.filter((minor) => minor.structured_requirements.constraints.some((constraint) =>
  constraint.min === 6 && constraint.max === 6 && constraint.target_group_ids.length === minor.structured_requirements.groups.length,
));
assert.equal(sixCourseMinors.length, 69);
const zeroMinimum = atlas.minors.flatMap((minor) => minor.structured_requirements.constraints.map((constraint) => ({ minor: minor.name, constraint }))).filter(({ constraint }) => constraint.min === 0);
assert.equal(zeroMinimum.length, 9);
assert.ok(zeroMinimum.every(({ constraint }) => constraint.optional));
assert.deepEqual(zeroMinimum.filter(({ constraint }) => /minimum of zero|no minimum/i.test(constraint.raw_text)).map(({ minor }) => minor).sort(), ["Biology", "Black Studies", "Law", "Public Relations"]);
const overlapping = atlas.minors.filter((minor) => {
  const seen = new Set();
  return minor.structured_requirements.groups.some((group) => group.candidates.some((candidate) => seen.has(candidate.course_code) || !seen.add(candidate.course_code)));
});
assert.equal(overlapping.length, 12);

const physics = atlas.minors.find((minor) => minor.name === "Physics").structured_requirements;
assert.deepEqual(physics.groups.map((group) => group.candidates.length), [4, 2, 20]);
assert.deepEqual(physics.constraints.slice(0, 3).map(({ min, max }) => [min, max]), [[2, 2], [1, 1], [3, 3]]);
const physicsCondition = physics.evidence_nodes.find((node) => /if not already taken/i.test(node.raw_text));
assert.deepEqual(physicsCondition.condition_attachment.target_group_ids, ["physics-group-3"]);
assert.deepEqual(physicsCondition.condition_attachment.target_candidate_ids.map((id) => physics.groups[2].candidates.find((candidate) => candidate.id === id).raw_text), ["PCS 228 *", "PCS 300 *"]);
let state = createStructuredPlannerState();
for (const code of ["PCS 120", "PCS 130"]) state = { ...state, scopeAssignments: { ...state.scopeAssignments, [physics.id]: { ...(state.scopeAssignments[physics.id] ?? {}), [code]: "physics-group-1" } } };
assert.equal(scopeAssignmentAllowed(state, physics, "physics-group-1", "PCS 125"), false);

const media = atlas.programs.find((program) => program.id === "media-production");
const mediaRows = structuredProgramRows(media, "full-time-four-year-program-for-students-admitted-fall-2026-and-after");
assert.ok(mediaRows.some((row) => row.title === "Semester 7"));
assert.ok(mediaRows.some((row) => row.title === "Semester 8"));
const mediaTable = atlas.program_tables.find((table) => table.source === "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/");
const rta210 = mediaTable.structured_candidates.find((node) => JSON.stringify(node).includes("RTA 210"));
assert.ok(rta210 && JSON.stringify(rta210).includes("admission_cohort"));
const staleMedia = warnings.find((node) => /2021-2022/i.test(node.diagnostic ?? ""));
assert.ok(staleMedia && staleMedia.type === "unresolved");

const socProgram = atlas.programs.find((program) => program.id === "criminology-and-sociology-double-major");
const socNode = socProgram.structured_requirements.definitions.find((node) => node.id === "crm-soc-required-group-1-alternatives");
const socCandidates = selectableCandidates(socNode, { atlas, courses: electives.courses, courseMap: catalogue, program: socProgram });
assert.ok(socCandidates.some((candidate) => candidate.code === "SOC 411" && candidate.selectable));
assert.ok(groupedWarnings(socProgram.name, socNode).some((node) => node.raw_text === "or equivalent"));

assert.equal(linked.counts.unique_records, 23);
assert.equal(linked.counts.repeated_occurrences, 64);
assert.equal(atlas.structured_compatibility_omissions.length, 18);
assert.equal(generation.compatibility_omissions.length, 18);
assert.equal(generation.counts.linked_prose_records, 23);
assert.equal(atlas.compatibility.length, 72 * 69);
const compatibilityStatuses = Object.fromEntries([...new Set(atlas.compatibility.map((entry) => entry.status))].map((status) => [status, atlas.compatibility.filter((entry) => entry.status === status).length]));
assert.equal(Object.values(compatibilityStatuses).reduce((sum, count) => sum + count, 0), 4968);

const sourceUrls = new Set();
function collectUrls(value) {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (["source", "source_url", "table_url", "program_source", "minor_source"].includes(key) && typeof child === "string") sourceUrls.add(child);
    else if (Array.isArray(child)) child.forEach(collectUrls);
    else if (child && typeof child === "object") collectUrls(child);
  }
}
collectUrls(atlas);
assert.deepEqual([...sourceUrls].filter((url) => !url.startsWith("https://")), []);

console.log(JSON.stringify({
  verdict: "audit assertions passed",
  programs: atlas.programs.length,
  minors: atlas.minors.length,
  structured_nodes: allNodes.length,
  structured_occurrences: occurrenceCount,
  exact_program_table_references_checked: exactTableReferences,
  unique_program_tables_checked: tableSources.size,
  exact_shared_requirements_checked: sharedCounts,
  unresolved_warnings: { total: warnings.length, catalogue_missing: missingCatalogueWarnings.length, unidentified_equivalent: equivalentWarnings.length, stale_source: staleSourceWarnings.length },
  minor_scopes: { exact_six_course_constraints: sixCourseMinors.length, zero_minimum_groups: zeroMinimum.length, overlapping_candidate_minors: overlapping.length },
  linked_prose: linked.counts,
  structured_compatibility_omissions: atlas.structured_compatibility_omissions.length,
  compatibility_statuses: compatibilityStatuses,
  https_source_urls: sourceUrls.size,
}, null, 2));
