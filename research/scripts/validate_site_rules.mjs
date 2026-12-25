import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { academicTableReferences, resolveAcademicTables } from "../../app/academic-table-resolution.mjs";
import { auditPrerequisiteExpressions } from "../../app/prerequisite-resolution.mjs";
import { validateStructuredDataset } from "./structured_requirement_generation.mjs";
import { assembleCurriculumPaths, curriculumReview } from "./curriculum_path_assembly.mjs";

const root = new URL("../../", import.meta.url);
function argumentPath(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? resolve(process.argv[index + 1]) : fallback;
}

const atlas = JSON.parse(await readFile(argumentPath("--atlas", new URL("public/data/course-atlas.json", root)), "utf8"));
const catalogue = JSON.parse(await readFile(argumentPath("--catalogue", new URL("public/data/electives.json", root)), "utf8"));
const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
const unresolved = new Set(atlas.unresolved_references.map((record) => record.code));
const programNames = new Set(atlas.programs.map((program) => program.name));
const misses = [];
const officialUrl = /^https:\/\/www\.torontomu\.ca\//;
const courseCode = /^[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)$/;
const requirementHeading = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES\s*[*†¶]*|CORE ELECTIVES?(?:\s+(?:ENGLISH|PHILOSOPHY)\s+GROUP\s*\d+|\s+GROUP\s*\d+|\s+\([^:()]+\))?\s*[*†¶]*|OPEN ELECTIVES?\s*[*†¶]*|REQUIRED GROUP(?:\s*(?:\d+|[IVX]+|PRACTICUM))?(?:\s+\([^:()]+\))?\s*[*†¶]*(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/i;
const requirementKeyword = /^(?:LIBERAL STUDIES|CORE ELECTIVE|OPEN ELECTIVE|REQUIRED GROUP|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)/i;

assert.equal(atlas.programs.length, 72);
assert.equal(atlas.minors.length, 69);
assert.equal(atlas.counts.structured_programs, 72);
assert.equal(atlas.counts.structured_minors, 69);
assert.equal(atlas.shared_requirements.lower_liberal.course_codes.length, 131);
assert.equal(atlas.shared_requirements.upper_liberal.course_codes.length, 242);

function assertUnique(values, label) {
  assert.equal(new Set(values).size, values.length, `Duplicate ${label}`);
}

function assertTrackedCode(code, context) {
  assert.match(code, courseCode, `Malformed course code ${code} in ${context}`);
  assert.ok(catalogueCodes.has(code) || unresolved.has(code), `${context} references untracked ${code}`);
}

assertUnique(catalogue.courses.map((course) => course.code), "catalogue course code");
assertUnique(atlas.programs.map((program) => program.id), "program id");
assertUnique(atlas.programs.map((program) => program.name), "program name");
assertUnique(atlas.minors.map((minor) => minor.name), "minor name");
assertUnique(atlas.program_tables.map((table) => table.source), "academic-table source URL");
assertUnique(atlas.unresolved_references.map((record) => record.code), "unresolved course reference");
for (const course of catalogue.courses) assert.match(course.source, officialUrl, `Course lacks official source: ${course.code}`);
for (const record of atlas.unresolved_references) {
  assert.ok(!catalogueCodes.has(record.code), `Valid catalogue code remains unresolved: ${record.code}`);
  assertTrackedCode(record.code, "unresolved-reference inventory");
  assert.ok(record.occurrences.length > 0, `Unresolved reference lacks evidence: ${record.code}`);
  for (const occurrence of record.occurrences) assert.match(occurrence.source_url, officialUrl, `Unresolved reference lacks official evidence: ${record.code}`);
}

const restrictionRecords = Object.values(atlas.shared_requirements).flatMap((requirement) => requirement.restrictions);
const restrictionClauses = restrictionRecords.flatMap((record) => record.clauses);
for (const record of restrictionRecords) {
  assert.ok(["exact", "alias", "grouped", "unresolved"].includes(record.association_status), `Unclassified program association: ${record.program_label}`);
  assert.ok(record.source?.startsWith("https://www.torontomu.ca/"), `Restriction lacks official source: ${record.program_label}`);
  assert.ok(record.matched_programs.every((name) => programNames.has(name)), `Restriction matched an unknown program: ${record.program_label}`);
  assert.ok(record.clauses.length > 0, `Restriction has no classified clauses: ${record.program_label}`);
  for (const clause of record.clauses) {
    assert.ok(["enforced", "conditional", "informational", "unresolved"].includes(clause.status), `Unclassified restriction clause: ${clause.text}`);
    assert.ok(!(clause.status === "enforced" && clause.categories.includes("conditional")), `Conditional clause marked enforced: ${clause.text}`);
    assert.ok(!(clause.status === "enforced" && clause.categories.includes("numerical_limit")), `Numerical limit marked enforced: ${clause.text}`);
  }
}
assert.deepEqual(atlas.metadata.restriction_audit.unresolved_program_labels, restrictionRecords.filter((record) => record.association_status === "unresolved").map((record) => record.program_label));
assert.deepEqual(atlas.metadata.restriction_audit.unresolved_clauses, restrictionClauses.filter((clause) => clause.status === "unresolved").map((clause) => clause.text));
const prerequisiteAudit = auditPrerequisiteExpressions(catalogue.courses, {
  programNames: [...programNames],
  unresolvedReferences: atlas.unresolved_references,
});
assert.deepEqual(atlas.metadata.prerequisite_audit, prerequisiteAudit);
assert.equal(Object.values(prerequisiteAudit.parse_statuses).reduce((total, count) => total + count, 0), prerequisiteAudit.expressions);
assert.deepEqual(prerequisiteAudit.lost_catalogue_references, []);

for (const program of atlas.programs) {
  assert.match(program.source, officialUrl);
  for (const sequence of program.sequences) {
    const blockGroups = [...sequence.semesters.map((semester) => semester.blocks), sequence.period_blocks ?? []];
    for (const blocks of blockGroups) {
      for (const block of blocks) {
        for (const code of block.course_codes ?? []) assertTrackedCode(code, `${program.name}: ${block.text}`);
        const year = sequence.source_url?.match(/^https:\/\/www\.torontomu\.ca\/calendar\/(20(?:1\d|2[0-5])-20(?:1[1-9]|2[0-6]))\//)?.[1];
        const archiveReference = block.archived_selection?.reference_only ? block.archived_selection
          : year && block.reviewed_table_selection?.reference_only !== false ? block.reviewed_table_selection : null;
        if (archiveReference) {
          assert.ok(year && archiveReference.source_url.startsWith(`https://www.torontomu.ca/calendar/${year}/`),
            `Archived elective link must use the same calendar as its placement: ${program.name} - ${block.text}`);
          assert.ok(Number.isInteger(archiveReference.minimum) && archiveReference.minimum > 0);
          continue;
        }
        if (requirementKeyword.test(block.text)) assert.match(block.text, requirementHeading, `Requirement heading cannot be rendered: ${program.name}, ${sequence.period} - ${block.text}`);
        if (/LIBERAL STUDIES/i.test(block.text) && !/Table [AB]|Lower Level|Upper Level/i.test(block.text)) {
          const explicitCodes = block.course_codes ?? [];
          assert.ok(/following/i.test(block.text) || explicitCodes.length === 0, `Unclassified Liberal Studies requirement: ${program.name} - ${block.text}`);
          for (const code of explicitCodes) {
            const course = catalogue.courses.find((record) => record.code === code);
            assert.ok(course?.sections.some((section) => /Liberal Studies/.test(section)), `Explicit Liberal Studies option lacks an official liberal classification: ${program.name} - ${code}`);
          }
        }
        if (!requirementHeading.test(block.text) || !/Table\s+[IVX]+/i.test(block.text) || !/(?:CORE ELECTIVE|REQUIRED GROUP|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)/i.test(block.text)) continue;
        const references = academicTableReferences(block.text, block.links);
        if (!resolveAcademicTables(references, atlas.program_tables).length) misses.push({ program: program.name, period: sequence.period, requirement: block.text });
      }
    }
  }
}

for (const table of atlas.program_tables) {
  assert.match(table.source, officialUrl);
  for (const code of table.course_codes) assertTrackedCode(code, table.name);
}
for (const minor of atlas.minors) {
  assert.match(minor.source, officialUrl);
  assert.ok(minor.required_course_count === null || minor.required_course_count > 0);
  for (const group of minor.groups) for (const option of group.options) {
    for (const code of option.course_codes) assertTrackedCode(code, `${minor.name}: ${option.text}`);
  }
}

validateStructuredDataset(atlas, catalogueCodes);
for (const program of atlas.programs) {
  const review = curriculumReview(program.id);
  if (review) assert.deepEqual(program.curriculum_paths, assembleCurriculumPaths(program, review), `${program.name}: published paths differ from reviewed segments`);
}
assert.equal(atlas.metadata.structured_requirement_audit.linked_prose_records, 23);
assert.equal(atlas.metadata.structured_requirement_audit.linked_prose_proven, 22);
assert.equal(atlas.metadata.structured_requirement_audit.linked_prose_partially_proven, 1);
assert.equal(atlas.structured_compatibility_omissions.filter((record) => record.requirement_id).length, 17);
assert.ok(atlas.structured_compatibility_omissions.some((record) => record.course_code === "RTA 210" && record.reason === "omit_fail_closed_until_phase_4d"));

assert.deepEqual(misses, [], `Official program tables could not be resolved:\n${JSON.stringify(misses, null, 2)}`);
console.log(`Validated ${atlas.programs.length} programs, ${atlas.minors.length} minors, ${atlas.program_tables.length} program tables, ${catalogue.courses.length} course records, and ${restrictionClauses.length} classified restriction clauses.`);
console.log(`Restriction audit: ${JSON.stringify(atlas.metadata.restriction_audit)}`);
console.log(`Prerequisite audit: ${JSON.stringify(atlas.metadata.prerequisite_audit)}`);
