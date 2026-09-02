import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { academicTableReferences, resolveAcademicTables } from "../app/academic-table-resolution.mjs";
import { courseSubject, matchesCourseSearch } from "../app/course-search.mjs";

const root = new URL("../", import.meta.url);

test("GitHub Pages build contains the complete deployable site", async () => {
  await Promise.all([
    access(new URL("pages-dist/about.html", root)),
    access(new URL("pages-dist/favicon.svg", root)),
    access(new URL("pages-dist/guide.html", root)),
    access(new URL("pages-dist/electives.json.gz", root)),
    access(new URL("pages-dist/electives.json", root)),
  ]);

  const html = await readFile(new URL("pages-dist/index.html", root), "utf8");
  const scriptPath = html.match(/src="\.\/([^"]+\.js)"/)?.[1];
  const stylePath = html.match(/href="\.\/([^"]+\.css)"/)?.[1];
  assert.ok(scriptPath && stylePath);
  await Promise.all([
    access(new URL(`pages-dist/${scriptPath}`, root)),
    access(new URL(`pages-dist/${stylePath}`, root)),
  ]);
  assert.match(html, /<title>TMU Program Map<\/title>/);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\.\/favicon\.svg"/);
  assert.doesNotMatch(html, /tmu-elective-atlas\.goatcounter\.com/);
  assert.match(scriptPath, /^app-[A-Za-z0-9_-]+\.js$/);
  assert.match(stylePath, /^[A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.css$/);
  assert.doesNotMatch(html, /Muneer-CS Elective Atlas/);
  assert.doesNotMatch(html, /—/);
});

test("course-code searches do not match unrelated descriptions", async () => {
  const dataset = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const openCourses = dataset.courses.filter((course) => course.sections.includes("Open Elective"));
  const subjects = new Set(openCourses.map((course) => courseSubject(course.code)));
  const crmResults = openCourses.filter((course) => matchesCourseSearch(course, "CRM", subjects));

  assert.ok(crmResults.length > 0);
  assert.ok(crmResults.every((course) => course.code.startsWith("CRM ")));
  assert.ok(!crmResults.some((course) => course.code === "BLG 888"));
});

test("full course-code searches are exact", async () => {
  const dataset = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const subjects = new Set(dataset.courses.map((course) => courseSubject(course.code)));
  const results = dataset.courses.filter((course) => matchesCourseSearch(course, "CPS 633", subjects));
  assert.deepEqual(results.map((course) => course.code), ["CPS 633"]);
});

test("program and minor controls use the complete verified planning dataset", async () => {
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.match(page, /atlas\?\.programs\.map/);
  assert.match(page, /compatibleMinors\.map/);
  assert.equal(atlas.programs.length, 72);
  assert.equal(atlas.minors.length, 69);
  assert.ok(atlas.programs.some((program) => program.name === "Computer Science"));
});

test("About page includes the biography and social profiles", async () => {
  const html = await readFile(new URL("pages-dist/about.html", root), "utf8");
  assert.match(html, /<title>About - TMU Program Map<\/title>/);
  assert.match(html, /github\.com\/Muneer-CS/);
  assert.match(html, /linkedin\.com\/in\/muneer-mahmoud/);
  assert.doesNotMatch(html, /tmu-elective-atlas\.goatcounter\.com/);
  assert.doesNotMatch(html, /—/);
});

test("dedicated guide explains every primary planning workflow", async () => {
  const html = await readFile(new URL("pages-dist/guide.html", root), "utf8");
  assert.match(html, /<title>Guide - TMU Program Map<\/title>/);
  for (const topic of ["Choose your program and path", "Search a requirement slot", "Explore a minor", "Try Eligibility Mode"]) assert.match(html, new RegExp(topic));
  assert.match(html, /not affiliated with or endorsed by Toronto Metropolitan University/);
  assert.doesNotMatch(html, /—/);
});

test("unselected requirement slots do not create prerequisite arrows", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(source, /const nodeCodes = item\.type === "course" \? item\.code : chosenCode/);
  assert.doesNotMatch(source, /item\.type === "slot" \? item\.allowedCodes\?\.join/);
});

test("course dataset is complete, unique, and uses official TMU sources", async () => {
  const dataset = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  assert.equal(dataset.courses.length, 3971);
  assert.equal(new Set(dataset.courses.map((course) => course.code)).size, 3971);

  const expected = {
    "Lower Liberal Studies": 130,
    "Upper Liberal Studies": 237,
    "Open Elective": 3550,
    "Core Elective": 105,
  };
  for (const [section, count] of Object.entries(expected)) {
    assert.equal(dataset.courses.filter((course) => course.sections.includes(section)).length, count);
  }

  for (const course of dataset.courses) {
    assert.ok(course.code && course.name && course.source);
    assert.match(course.source, /^https:\/\/www\.torontomu\.ca\//);
  }
});

test("detail UI keeps antirequisites separate from prerequisites", async () => {
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(page, /<dt>Prerequisites<\/dt><dd>\{selectedRecord\?\.prerequisites\.join/);
  assert.match(page, /<dt>Antirequisites<\/dt><dd>\{selectedRecord\?\.antirequisites\.join/);
  assert.doesNotMatch(page, /const requisite = course\.requisite_text/);
});

test("program-specific requirement slots resolve official allowlists", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.match(source, /function programTables/);
  assert.match(source, /resolveAcademicTables\(academicTableReferences\(text, links\), tables\)/);
  assert.match(source, /open_elective_status === "eligible"/);
  assert.doesNotMatch(source, /selected\.section \? course\.sections/);
  assert.ok(atlas.program_tables.length > 0);
  assert.ok(atlas.program_tables.every((table) => table.source.startsWith("https://www.torontomu.ca/")));
});

test("academic tables resolve only from exact curriculum references", () => {
  const tables = [
    { source: "https://example.test/program/core-table-i/", course_codes: ["COR 101"] },
    { source: "https://example.test/program/core-table-ii/", course_codes: ["COR 201"] },
    { source: "https://example.test/program/required-group-table-i/", course_codes: ["NON 101"] },
  ];
  const links = [
    { text: "Core Elective Table I", url: tables[0].source },
    { text: "Core Elective Table II", url: tables[1].source },
    { text: "Required Group Table I", url: tables[2].source },
  ];
  const references = academicTableReferences("CORE ELECTIVE: One course from Core Elective Table I.", links);
  assert.deepEqual(references, [tables[0].source]);
  assert.deepEqual(resolveAcademicTables(references, tables).flatMap((table) => table.course_codes), ["COR 101"]);
});

test("similar table identifiers do not partially or fuzzily match", () => {
  const tables = [
    { source: "https://example.test/table-i/" },
    { source: "https://example.test/table-ii/" },
    { source: "https://example.test/table-i-extra/" },
  ];
  assert.deepEqual(resolveAcademicTables(["https://example.test/table-i/"], tables), [tables[0]]);
  assert.deepEqual(resolveAcademicTables(["https://example.test/table-i"], tables), []);
});

test("unknown or missing academic table references fail closed and visibly", async () => {
  const tables = [{ source: "https://example.test/known-table/", course_codes: ["BAD 101"] }];
  assert.deepEqual(resolveAcademicTables(["https://example.test/unknown-table/"], tables), []);
  assert.deepEqual(resolveAcademicTables([], tables), []);
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(source, /This requirement has no verified selectable course list in the official data/);
});

test("core-elective references cannot include a same-number required-group table", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const program = atlas.programs.find((item) => item.name === "Arts and Contemporary Studies");
  const coreTable = atlas.program_tables.find((table) => table.name === "Arts and Contemporary Studies Core Elective Table I");
  const requiredTable = atlas.program_tables.find((table) => table.name === "Arts and Contemporary Studies Required Group 1 - Table I");
  const block = program.sequences.flatMap((sequence) => sequence.semesters).flatMap((semester) => semester.blocks)
    .find((item) => item.text === "CORE ELECTIVE: One course from Core Elective Table I.");
  const references = academicTableReferences(block.text, block.links);
  const resolved = resolveAcademicTables(references, atlas.program_tables);
  const requiredOnlyCodes = requiredTable.course_codes.filter((code) => !coreTable.course_codes.includes(code));
  assert.deepEqual(resolved.map((table) => table.source), [coreTable.source]);
  assert.ok(requiredOnlyCodes.length > 0);
  assert.ok(!resolved.flatMap((table) => table.course_codes).some((code) => requiredOnlyCodes.includes(code)));
});

test("shared and fixed-course requirements remain independent of academic table resolution", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const computerScience = atlas.programs.find((program) => program.name === "Computer Science");
  assert.equal(atlas.shared_requirements.upper_liberal.course_codes.length, 242);
  assert.ok(computerScience.sequences.flatMap((sequence) => sequence.semesters).flatMap((semester) => semester.blocks)
    .some((block) => block.course_codes.length === 1 && block.text.startsWith(block.course_codes[0])));
});

test("shared requirement searches retain complete official tables and program restrictions", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const lower = atlas.shared_requirements.lower_liberal;
  const upper = atlas.shared_requirements.upper_liberal;
  const open = atlas.shared_requirements.open_elective;
  assert.equal(lower.course_codes.length, 131);
  assert.equal(upper.course_codes.length, 242);
  assert.ok(lower.restrictions.some((rule) => rule.program_label === "Computer Science" && rule.text.includes("SCI courses")));
  assert.ok(upper.restrictions.some((rule) => rule.program_label === "Computer Science" && rule.text.includes("CPS 650")));
  assert.ok(open.restrictions.some((rule) => rule.program_label === "Computer Science" && rule.text.includes("CPS 100")));
  for (const requirement of [lower, upper, open]) assert.match(requirement.source, /^https:\/\/www\.torontomu\.ca\/calendar\/2026-2027\//);
});

test("repeated official requirements generate separate selectable slots", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const computerScience = atlas.programs.find((program) => program.name === "Computer Science");
  const upperSemesters = computerScience.sequences.flatMap((sequence) => sequence.semesters).filter((semester) => [7, 8].includes(semester.number));
  assert.ok(upperSemesters.every((semester) => semester.blocks.some((block) => block.text.includes("CORE ELECTIVE: Three courses"))));
  assert.match(source, /const count = requirementCount\(text\)/);
  assert.match(source, /for \(let index = 1; index <= count; index \+= 1\)/);
  assert.match(source, /Lower Liberal/);
  assert.match(source, /Upper Liberal/);
});

test("symbol-marked official requirements still render as choice slots", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(source, /OPEN ELECTIVES\?\\s\*\[†¶\*\]\?/);
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const computerScience = atlas.programs.find((program) => program.name === "Computer Science");
  const semesterThree = computerScience.sequences.flatMap((sequence) => sequence.semesters).find((semester) => semester.number === 3);
  assert.ok(semesterThree.blocks.some((block) => block.text === "OPEN ELECTIVE*: One Open Elective ."));
});

test("minor planner and direct prerequisite arrows are present", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(source, /View Minor Courses/);
  assert.match(source, /Counts toward selected minor/);
  assert.match(source, /direction: "incoming" \| "outgoing"/);
  assert.match(source, /Requires on this map/);
  assert.match(source, /Unlocks on this map/);
});

test("every selectable program-table code exists in the catalogue dataset", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const data = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const catalogueCodes = new Set(data.courses.map((course) => course.code));
  const referencedCodes = new Set(atlas.program_tables.flatMap((table) => table.course_codes));
  const missing = [...referencedCodes].filter((code) => !catalogueCodes.has(code));
  const unresolved = new Set(atlas.unresolved_references.map((item) => item.code));
  assert.ok(missing.every((code) => unresolved.has(code)));
});

test("site-ready atlas data covers every collected program and minor", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.equal(atlas.programs.length, 72);
  assert.equal(atlas.minors.length, 69);
  assert.equal(atlas.compatibility.length, 4968);
  assert.equal(atlas.unresolved_references.length, 182);
  assert.ok(atlas.programs.every((program) => program.source?.startsWith("https://www.torontomu.ca/") && program.sequences.length > 0));
  assert.ok(atlas.minors.every((minor) => minor.source?.startsWith("https://www.torontomu.ca/")));
});

test("every program has a conservative publication state", async () => {
  const report = JSON.parse(await readFile(new URL("research/calendar-2026-2027/normalized/site-publication-report.json", root), "utf8"));
  const allowed = new Set(["semester_ready", "published_period_only", "manual_variant_review"]);
  assert.equal(report.programs.length, 72);
  assert.equal(Object.values(report.counts).reduce((sum, count) => sum + count, 0), 72);
  assert.ok(report.programs.every((program) => allowed.has(program.publication_status)));
});

test("curriculum variants are separated before site publication", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.equal(atlas.counts.programs_with_multiple_variants, 0);
  assert.equal(atlas.counts.programs_with_separated_variants, 38);
  assert.ok(atlas.programs.every((program) => !program.review_flags.includes("multiple_curriculum_variants_detected")));
});
