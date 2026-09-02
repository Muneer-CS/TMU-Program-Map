import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { academicTableReferences, resolveAcademicTables } from "../../app/academic-table-resolution.mjs";

const root = new URL("../../", import.meta.url);
const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
const unresolved = new Set(atlas.unresolved_references.map((record) => record.code));
const misses = [];
const requirementHeading = /(?:(?:Aircraft|Avionics|Spacecraft) Stream Core Elective|LIBERAL STUDIES|CORE ELECTIVE(?:\s+GROUP\s*\d+|\s*\(PRACTICUM\))?\s*[†¶*]?|OPEN ELECTIVES?\s*[†¶*]?|REQUIRED GROUP\s*\d*\s*[†¶*]?(?:\s*-\s*[^:]+)?|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)\s*:/i;
const requirementKeyword = /^(?:LIBERAL STUDIES|CORE ELECTIVE|OPEN ELECTIVE|REQUIRED GROUP|REQUIRED SCIENCE GROUP|PROFESSIONALLY-RELATED|PROFESSIONAL|STREAM ELECTIVE|STUDIO COURSE)/i;

assert.equal(atlas.programs.length, 72);
assert.equal(atlas.minors.length, 69);
assert.equal(atlas.shared_requirements.lower_liberal.course_codes.length, 131);
assert.equal(atlas.shared_requirements.upper_liberal.course_codes.length, 242);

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
console.log(`Validated ${atlas.programs.length} programs, ${atlas.minors.length} minors, ${atlas.program_tables.length} program tables, and ${catalogue.courses.length} course records.`);
