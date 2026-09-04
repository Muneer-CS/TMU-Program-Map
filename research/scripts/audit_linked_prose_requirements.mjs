import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateSelectionScope } from "./selection_scope_validation.mjs";

const root = new URL("../../", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const atlas = await readJson("public/data/course-atlas.json");
const catalogue = await readJson("public/data/electives.json");
const inventory = await readJson("research/phase-4b/ambiguous-linked-prose-inventory.json");
const fixtures = await readJson("research/phase-4b/structured-requirement-fixtures.json");
const cardinalityFixtures = await readJson("research/phase-4b/cardinality-fixtures.json");
const minorCardinalityAudit = await readJson("research/phase-4b/minor-cardinality-audit.json");

// This intentionally mirrors only the production forms already modeled as flat
// slots. The audit finds linked prose outside that grammar without interpreting it.
const modeledHeading = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES\s*[*†¶]*|CORE ELECTIVES?(?:\s+(?:ENGLISH|PHILOSOPHY)\s+GROUP\s*\d+|\s+GROUP\s*\d+|\s+\([^:()]+\))?\s*[*†¶]*|OPEN ELECTIVES?\s*[*†¶]*|REQUIRED GROUP(?:\s*(?:\d+|[IVX]+|PRACTICUM))?(?:\s+\([^:()]+\))?\s*[*†¶]*(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/i;
const tableSources = new Set(atlas.program_tables.map((table) => table.source));
const tableRegistry = new Map(atlas.program_tables.map((table) => [table.source, table]));
const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
const discovered = [];

for (const program of atlas.programs) {
  for (const sequence of program.sequences) {
    const blockGroups = [
      ...sequence.semesters.map((semester) => semester.blocks),
      sequence.period_blocks ?? [],
    ];
    for (const blocks of blockGroups) {
      for (const block of blocks) {
        const links = (block.links ?? []).filter((link) => tableSources.has(link.url));
        if (!links.length || modeledHeading.test(block.text)) continue;
        discovered.push({ program: program.name, period: sequence.period, raw_text: block.text, links });
      }
    }
  }
}

const key = (record) => JSON.stringify([record.program, record.period, record.raw_text, record.links]);
const unique = [...new Map(discovered.map((record) => [key(record), record])).values()];
const expected = inventory.records.map((record) => ({
  program: record.program.name,
  period: record.placement.period,
  raw_text: record.raw_text,
  links: record.links.map(({ label, url }) => ({ text: label, url })),
}));

const migratedLinkedProse = atlas.programs.flatMap((program) => program.structured_requirements?.reviewed_evidence ?? []);
if (migratedLinkedProse.length) {
  assert.equal(migratedLinkedProse.length, 23, "Structured linked-prose migration count changed");
  assert.equal(migratedLinkedProse.reduce((sum, record) => sum + record.source_occurrences.length, 0), 64, "Reviewed occurrence provenance count changed");
  assert.ok(migratedLinkedProse.every((record) => record.semantic_definition_ids.length > 0), "Reviewed evidence must name its semantic parent definition");
  assert.deepEqual(new Set(migratedLinkedProse.map((node) => node.id)), new Set(inventory.records.map((record) => record.id)), "Structured migration no longer matches the reviewed inventory");
  const executableIds = new Set(inventory.records.filter((record) => record.classification.primary !== "informational").map((record) => record.id));
  assert.ok(atlas.structured_compatibility_omissions.filter((record) => executableIds.has(record.requirement_id)).length === executableIds.size, "Ambiguous executable records must be omitted from flat compatibility output");
} else {
  assert.equal(discovered.length, 64, "Repeated linked-prose occurrence count changed");
  assert.equal(unique.length, 23, "Unique linked-prose inventory changed");
  assert.equal(new Set(unique.map((record) => record.program)).size, 13, "Affected program count changed");
  assert.deepEqual(new Set(unique.map(key)), new Set(expected.map(key)), "Committed inventory no longer matches published evidence");
}
assert.equal(new Set(inventory.records.map((record) => record.id)).size, inventory.records.length, "Inventory IDs must be unique");

const classifications = new Set(["all_of", "any_of", "choose_n", "conditional", "table_reference", "course_reference", "bundle", "informational", "obsolete_or_replaced", "unresolved"]);
for (const record of inventory.records) {
  assert.ok(record.id && record.program.url && record.placement.path && record.placement.period);
  assert.ok(record.heading && record.raw_text && record.surrounding_text);
  assert.ok(record.links.length > 0 && record.links.every((link) => link.url.startsWith("https://www.torontomu.ca/")));
  assert.ok(classifications.has(record.classification.primary), `Unknown classification for ${record.id}`);
  assert.ok(["proven", "partially_proven", "unresolved"].includes(record.confidence));
  assert.ok(record.evidence && record.reasoning && record.planner_behavior && record.student_visible && record.refuse_to_infer);
}

assert.equal(inventory.live_sources.length, 29);
assert.equal(new Set(inventory.live_sources.map((source) => source.url)).size, 29);
assert.ok(inventory.live_sources.every((source) => source.retrieved_on === "2026-09-03" && source.http_status === 200));
assert.ok(inventory.live_sources.every((source) => source.redirected === false && source.final_url === source.url));

const fixtureNames = new Set(fixtures.fixtures.map((fixture) => fixture.name));
for (const required of ["media-production-alternatives", "conditional-coop-course", "choose-two-humanities", "informational-linked-note", "stale-unresolved-table", "ordinary-fixed-and-table-requirements"]) {
  assert.ok(fixtureNames.has(required), `Missing representative fixture: ${required}`);
}

const compositeTypes = new Set(["all_of", "any_of", "bundle", "choose_n", "conditional"]);
const leafTypes = new Set(["course_reference", "table_reference", "informational", "obsolete_or_replaced", "unresolved"]);
const structuralIds = new Set();
const validateNode = (node, ancestors = new Set()) => {
  assert.ok(node.id && classifications.has(node.type), `Invalid fixture node: ${node.id ?? "missing-id"}`);
  assert.ok(!structuralIds.has(node.id), `Duplicate stable fixture ID: ${node.id}`);
  structuralIds.add(node.id);
  assert.ok(!ancestors.has(node), `Fixture cycle at ${node.id}`);
  const nextAncestors = new Set(ancestors).add(node);
  const children = node.children ?? [];
  assert.equal(new Set(children.map((child) => child.id)).size, children.length, `Duplicate child ID under ${node.id}`);
  if (compositeTypes.has(node.type)) assert.ok(children.length > 0, `Empty composite node: ${node.id}`);
  if (leafTypes.has(node.type)) assert.equal(children.length, 0, `Leaf node has children: ${node.id}`);
  if (node.type === "choose_n") {
    assert.ok(Number.isInteger(node.selection?.minimum) && node.selection.minimum >= 1, `Invalid minimum for ${node.id}`);
    assert.ok(node.selection.maximum === null || (Number.isInteger(node.selection.maximum) && node.selection.maximum >= node.selection.minimum), `Invalid maximum for ${node.id}`);
  }
  if (node.type === "course_reference") assert.ok(catalogueCodes.has(node.course_code), `Unknown resolved course in ${node.id}`);
  if (node.type === "table_reference") {
    const table = tableRegistry.get(node.table_url);
    assert.ok(table, `Unknown or non-exact table in ${node.id}`);
    if (node.group_key != null) assert.equal(table.groups.filter((group) => group.label === node.group_key).length, 1, `Unknown or non-exact table group in ${node.id}`);
  }
  if (node.type === "informational" || node.type === "unresolved") {
    assert.notEqual(node.selectable, true, `${node.type} node ${node.id} cannot be selectable`);
    assert.notEqual(node.completed, true, `${node.type} node ${node.id} cannot be complete`);
  }
  children.forEach((child) => validateNode(child, nextAncestors));
};
fixtures.fixtures.forEach((fixture) => {
  assert.ok(fixture.name && fixture.purpose && fixture.root, "Every fixture needs a name, purpose, and root");
  validateNode(fixture.root);
});

assert.equal(fixtures.fixtures.length, 6, "The six original Phase 4B fixtures changed unexpectedly");
assert.equal(inventory.records.filter((record) => record.confidence === "proven").length, 22);
assert.equal(inventory.records.filter((record) => record.confidence === "partially_proven").length, 1);
assert.equal(inventory.records.find((record) => record.id === "crm-soc-3-4-bundle-soc411")?.confidence, "partially_proven", "SOC 411 equivalent must remain partial");
assert.equal(inventory.additional_stale_evidence.url, "https://www.torontomu.ca/calendar/2021-2022/programs/fcad/media/table_i/");
assert.equal(inventory.additional_stale_evidence.confidence, "unresolved", "Stale Media evidence must remain unresolved");
assert.match(inventory.additional_stale_evidence.planner_behavior, /Fail closed/i);

const validCardinalityResults = cardinalityFixtures.valid.map((fixture) => ({
  name: fixture.name,
  result: validateSelectionScope(fixture.scope, { catalogueCodes, tableRegistry }).status,
}));
for (const fixture of cardinalityFixtures.invalid) {
  assert.throws(
    () => validateSelectionScope(fixture.scope, { catalogueCodes, tableRegistry }),
    (error) => error instanceof Error && error.message.includes(fixture.error),
    `${fixture.name} should fail with ${fixture.error}`,
  );
}

const clonedScope = () => structuredClone(cardinalityFixtures.valid[0].scope);
const syntheticInvalid = [
  ["negative or invalid minimum", (scope) => { scope.constraints[0].min = -1; }],
  ["negative or invalid maximum", (scope) => { scope.constraints[0].max = -1; }],
  ["maximum below minimum", (scope) => { scope.constraints[0].max = 1; }],
  ["reuses stable identity", (scope) => { scope.groups[1].id = scope.groups[0].id; }],
  ["treats unknown course", (scope) => { scope.groups[1].candidates[0].course_code = "ZZZ 999"; }],
  ["treats unknown table", (scope) => { scope.groups[1].candidates[0] = { id: "biology-one-unknown-table", type: "table_reference", table_url: "https://www.torontomu.ca/calendar/2026-2027/programs/science/biology/not-a-table/" }; }],
  ["fixed courses are not constrained", (scope) => { scope.constraints = scope.constraints.filter((constraint) => constraint.id !== "biology-fixed-exact-two"); }],
  ["zero minimum without explicit", (scope) => { scope.constraints[2].min = 0; }],
];
for (const [expectedError, mutate] of syntheticInvalid) {
  const scope = clonedScope(expectedError);
  mutate(scope);
  assert.throws(() => validateSelectionScope(scope, { catalogueCodes, tableRegistry }), new RegExp(expectedError));
}

assert.equal(minorCardinalityAudit.counts.minors, 69);
assert.equal(minorCardinalityAudit.counts.exact_total_six, 69);
assert.equal(minorCardinalityAudit.counts.optional_zero_minimum_groups, 4);

const countBy = (values) => Object.fromEntries([...Map.groupBy(values, (value) => value).entries()].map(([value, entries]) => [value, entries.length]));
console.log(JSON.stringify({
  repeated_occurrences_remaining_in_legacy: discovered.length,
  unique_records_remaining_in_legacy: unique.length,
  migrated_records: migratedLinkedProse.length || 0,
  programs: new Set(inventory.records.map((record) => record.program.name)).size,
  classifications: countBy(inventory.records.map((record) => record.classification.primary)),
  confidence: countBy(inventory.records.map((record) => record.confidence)),
  live_sources: inventory.live_sources.length,
  fixtures: fixtures.fixtures.length,
  cardinality_fixtures: {
    valid: validCardinalityResults,
    invalid_rejected: cardinalityFixtures.invalid.length,
    synthetic_invariants_rejected: syntheticInvalid.length,
  },
  minor_cardinality: minorCardinalityAudit.counts,
}, null, 2));
