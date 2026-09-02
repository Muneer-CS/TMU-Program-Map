import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { academicTableReferences, resolveAcademicTables } from "../../app/academic-table-resolution.mjs";
import { auditPrerequisiteExpressions } from "../../app/prerequisite-resolution.mjs";

const root = new URL("../../", import.meta.url);
const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
const unresolved = new Set(atlas.unresolved_references.map((record) => record.code));
const programNames = new Set(atlas.programs.map((program) => program.name));
const misses = [];
const requirementHeading = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES|CORE ELECTIVE(?:\s+GROUP\s*\d+|\s*\(PRACTICUM\))?\s*[†¶*]?|OPEN ELECTIVES?\s*[†¶*]?|REQUIRED GROUP\s*\d*\s*[†¶*]?(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/i;
const requirementKeyword = /^(?:LIBERAL STUDIES|CORE ELECTIVE|OPEN ELECTIVE|REQUIRED GROUP|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)/i;

assert.equal(atlas.programs.length, 72);
assert.equal(atlas.minors.length, 69);
assert.equal(atlas.shared_requirements.lower_liberal.course_codes.length, 131);
assert.equal(atlas.shared_requirements.upper_liberal.course_codes.length, 242);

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
  assert.ok(program.source.startsWith("https://www.torontomu.ca/"));
  for (const sequence of program.sequences) {
    for (const semester of sequence.semesters) {
      for (const block of semester.blocks) {
        if (requirementKeyword.test(block.text)) assert.match(block.text, requirementHeading, `Requirement heading cannot be rendered: ${program.name}, Semester ${semester.number} - ${block.text}`);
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
        if (!resolveAcademicTables(references, atlas.program_tables).length) misses.push({ program: program.name, semester: semester.number, requirement: block.text });
      }
    }
  }
}

for (const table of atlas.program_tables) {
  assert.ok(table.source.startsWith("https://www.torontomu.ca/"));
  for (const code of table.course_codes) assert.ok(catalogueCodes.has(code) || unresolved.has(code), `${table.name} references untracked ${code}`);
}
for (const minor of atlas.minors) {
  assert.ok(minor.source.startsWith("https://www.torontomu.ca/"));
  assert.ok(minor.required_course_count === null || minor.required_course_count > 0);
}

assert.deepEqual(misses, [], `Official program tables could not be resolved:\n${JSON.stringify(misses, null, 2)}`);
console.log(`Validated ${atlas.programs.length} programs, ${atlas.minors.length} minors, ${atlas.program_tables.length} program tables, ${catalogue.courses.length} course records, and ${restrictionClauses.length} classified restriction clauses.`);
console.log(`Restriction audit: ${JSON.stringify(atlas.metadata.restriction_audit)}`);
console.log(`Prerequisite audit: ${JSON.stringify(atlas.metadata.prerequisite_audit)}`);
