import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { academicTableReferences, resolveAcademicTables } from "../app/academic-table-resolution.mjs";
import { courseSubject, matchesCourseSearch } from "../app/course-search.mjs";
import {
  PREREQUISITE_STATUSES,
  auditPrerequisiteExpressions,
  catalogueCourseCodesInPrerequisiteText,
  combinePrerequisiteStatuses,
  evaluatePrerequisiteExpression,
  parsePrerequisiteExpression,
} from "../app/prerequisite-resolution.mjs";
import {
  buildPrerequisiteContext,
  courseCanFillSlot,
  evaluateCoursePrerequisites,
  prerequisiteCourseReferences,
  prerequisiteExplanation,
  prerequisiteStateForMapItem,
  PREREQUISITE_STATUS_TEXT,
} from "../app/prerequisite-ui.mjs";
import { permittedByRestrictions, resolveProgramAssociation, restrictionsForProgram } from "../app/restriction-resolution.mjs";
import { hasProgramPlanningChanges, pathContextTransition, pathTransitionDiscardsPlan, programContextTransition, toggleCompletedCourse } from "../app/planner-context.mjs";
import { carryCsFirstSemesterChoices, changeCsChoice, csChoiceOrigin, csChoiceSelection, csFirstSemesterChoice, defaultCsIntroChoice } from "../app/cs-first-semester-choices.mjs";
import { studentFacingReview } from "../app/student-facing-language.mjs";
import {
  attachPlacementToOfficialOrigin,
  buildActivePlanProjection,
  createCoursePlacementState,
  detachPlacementFromOfficialOrigin,
  placeCourse,
  prunePlacementsForPath,
  removeCoursePlacement,
} from "../app/course-placement.mjs";
import { stableRequirementId, validateStructuredDataset } from "../research/scripts/structured_requirement_generation.mjs";
import { validateStructuredUiReadiness } from "../research/scripts/validate_structured_ui_readiness.mjs";
import { buildUnresolvedAudit, validateUnresolvedRequirements } from "../research/scripts/audit_unresolved_requirements.mjs";
import {
  activePlannedCourseCodes,
  activePlannedCourseOccurrences,
  activeChoiceCount,
  ADMISSION_COHORTS,
  assignScopeCourse,
  minorScopeForProgram,
  createStructuredPlannerState,
  electiveSlotContext,
  groupedWarnings,
  predicateState,
  requirementProgress,
  scopeAssignmentAllowed,
  scopeEvidenceForGroup,
  resolveStructuredTable,
  selectableCandidates,
  selectionScopeProgress,
  setAdmissionCohort,
  pruneStructuredPlannerForRows,
  structuredPlannerIdentitiesForRows,
  structuredProgramRows,
  structuredPathOptions,
  switchAlternative,
  unattachedScopeEvidence,
  updateRequirementSelection,
} from "../app/structured-requirements.mjs";

const root = new URL("../", import.meta.url);
const prerequisiteDataset = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
const prerequisiteCatalogueCodes = new Set(prerequisiteDataset.courses.map((course) => course.code));
const prerequisiteUnresolved = JSON.parse(await readFile(new URL("research/calendar-2026-2027/normalized/unresolved-course-references.json", root), "utf8")).records;
const prerequisiteAtlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
const prerequisiteOptions = { programNames: prerequisiteAtlas.programs.map((program) => program.name), unresolvedReferences: prerequisiteUnresolved };
const prerequisiteFor = (code) => prerequisiteDataset.courses.find((course) => course.code === code).prerequisites[0];

test("official evidence extraction retains complete TMU course-code shapes", async () => {
  const unresolvedCodes = new Set(prerequisiteAtlas.unresolved_references.map((record) => record.code));
  assert.ok(unresolvedCodes.has("CVUP 100"), "four-letter official references must remain traceable");
  assert.ok(unresolvedCodes.has("IS 275"), "two-letter official references must remain traceable");
  assert.ok(unresolvedCodes.has("BLG 10A/B"), "full-year official references must remain traceable");
  const normalizer = await readFile(new URL("../research/scripts/normalize_calendar.py", import.meta.url), "utf8");
  assert.match(normalizer, /\[A-Z\]\{2,4\}/);
  assert.match(normalizer, /refresh_course_references/);
});

test("site validator exits nonzero for duplicate identities and untracked references", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "course-atlas-invalid-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const validator = fileURLToPath(new URL("../research/scripts/validate_site_rules.mjs", import.meta.url));

  const duplicate = structuredClone(prerequisiteAtlas);
  duplicate.programs[1].id = duplicate.programs[0].id;
  const duplicatePath = join(directory, "duplicate.json");
  await writeFile(duplicatePath, JSON.stringify(duplicate));
  const duplicateResult = spawnSync(process.execPath, [validator, "--atlas", duplicatePath], { encoding: "utf8" });
  assert.notEqual(duplicateResult.status, 0);
  assert.match(duplicateResult.stderr, /Duplicate program id/);

  const untracked = structuredClone(prerequisiteAtlas);
  untracked.program_tables[0].course_codes.push("ZZZZ 999");
  const untrackedPath = join(directory, "untracked.json");
  await writeFile(untrackedPath, JSON.stringify(untracked));
  const untrackedResult = spawnSync(process.execPath, [validator, "--atlas", untrackedPath], { encoding: "utf8" });
  assert.notEqual(untrackedResult.status, 0);
  assert.match(untrackedResult.stderr, /references untracked ZZZZ 999/);
});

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
  for (const topic of ["Choose your program and path", "Search a requirement slot", "Explore a minor", "Add an extra course", "Move a required course", "Track planned and completed courses", "Understand manual review"]) assert.match(html, new RegExp(topic));
  assert.match(html, /not an enrolment eligibility decision/);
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
  assert.match(page, /<dt>Official prerequisite text<\/dt><dd>\{browse \? searchField\(record\?\.prerequisites\) : selectedRecord\?\.prerequisites\.join/);
  assert.match(page, /<dt>Antirequisites<\/dt><dd>\{browse \? searchField\(record\?\.antirequisites\) : selectedRecord\?\.antirequisites\.join/);
  assert.doesNotMatch(page, /const requisite = course\.requisite_text/);
});

test("program-specific requirement slots resolve official allowlists", async () => {
  const source = await readFile(new URL("app/page.tsx", root), "utf8");
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.match(source, /function programTables/);
  assert.match(source, /resolveAcademicTables\(academicTableReferences\(text, links\), tables\)/);
  assert.doesNotMatch(source, /open_elective_status|sections\.includes\("Open Elective"\)/);
  assert.doesNotMatch(source, /selected\.section \? course\.sections/);
  assert.ok(atlas.program_tables.length > 0);
  assert.ok(atlas.program_tables.every((table) => table.source.startsWith("https://www.torontomu.ca/")));
});

test("prerequisite parser preserves AND/OR groups and operator precedence", () => {
  const accounting = parsePrerequisiteExpression("(ACC 504 and ACC 514) or ACC 550", prerequisiteCatalogueCodes);
  assert.equal(accounting.expression.type, "or");
  assert.equal(accounting.expression.operands[0].type, "and");
  assert.deepEqual(accounting.course_codes, ["ACC 504", "ACC 514", "ACC 550"]);
  assert.equal(evaluatePrerequisiteExpression(accounting, { completedCourses: new Set(["ACC 504"]) }), "unmet");
  assert.equal(evaluatePrerequisiteExpression(accounting, { completedCourses: new Set(["ACC 504", "ACC 514"]) }), "met");
  assert.equal(evaluatePrerequisiteExpression(accounting, { completedCourses: new Set(["ACC 550"]) }), "met");

  const arts = parsePrerequisiteExpression("ACS 500 and (ACS 800 or ACS 900)", prerequisiteCatalogueCodes);
  assert.equal(arts.expression.type, "and");
  assert.equal(arts.expression.operands[1].type, "or");
  assert.equal(evaluatePrerequisiteExpression(arts, { completedCourses: new Set(["ACS 800"]) }), "unmet");
  assert.equal(evaluatePrerequisiteExpression(arts, { completedCourses: new Set(["ACS 500", "ACS 900"]) }), "met");

  const precedence = parsePrerequisiteExpression("ACC 504 or ACC 514 and ACC 550", prerequisiteCatalogueCodes);
  assert.equal(precedence.expression.type, "or");
  assert.equal(precedence.expression.operands[1].type, "and");
});

test("nested ITM prerequisite keeps its program-condition alternative manual", () => {
  const source = prerequisiteFor("ITM 207");
  const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes);
  assert.equal(parsed.expression.type, "or");
  assert.equal(parsed.expression.operands[0].type, "and");
  assert.deepEqual(parsed.unevaluated_conditions, [{ category: "program", text: "in the Business Technology Management 2-Year Public Ontario College Diploma Graduate - Degree Completion Program" }]);
  assert.equal(evaluatePrerequisiteExpression(parsed, { completedCourses: new Set(["ITM 100", "ITM 107"]) }), "met");
  assert.equal(evaluatePrerequisiteExpression(parsed, { completedCourses: new Set() }), "manual_check");
});

test("ACC 406 alternatives do not turn a student condition into a course", () => {
  const parsed = parsePrerequisiteExpression(prerequisiteFor("ACC 406"), prerequisiteCatalogueCodes);
  assert.deepEqual(parsed.course_codes, ["ACC 100", "ACC 110", "AFA 100"]);
  assert.deepEqual(parsed.unevaluated_conditions, [{ category: "program", text: "Business Management Special student" }]);
  assert.equal(evaluatePrerequisiteExpression(parsed, { completedCourses: new Set(["ACC 110"]) }), "met");
  assert.equal(evaluatePrerequisiteExpression(parsed, { completedCourses: new Set() }), "manual_check");
});

test("grade and placement-test prerequisites remain auditable manual checks", () => {
  const biology = parsePrerequisiteExpression(prerequisiteFor("BLG 111"), prerequisiteCatalogueCodes);
  assert.deepEqual(biology.course_codes, ["BLG 101", "NSE 101", "NSE 111", "PPN 101"]);
  assert.ok(biology.unevaluated_conditions.some((condition) => condition.category === "grade"));
  assert.equal(evaluatePrerequisiteExpression(biology, { completedCourses: new Set(biology.course_codes) }), "manual_check");
  assert.equal(evaluatePrerequisiteExpression(biology, { completedCourses: new Set(["NSE 101", "NSE 111", "PPN 101"]) }), "unmet");

  const arabic = parsePrerequisiteExpression(prerequisiteFor("ARB 101"), prerequisiteCatalogueCodes);
  assert.equal(arabic.parse_status, "manual_only");
  assert.ok(arabic.unevaluated_conditions.some((condition) => condition.category === "placement_test"));
  assert.equal(evaluatePrerequisiteExpression(arabic), "manual_check");
});

test("unspaced course codes normalize only when present in the catalogue", () => {
  const accounting = parsePrerequisiteExpression(prerequisiteFor("ACC 696"), prerequisiteCatalogueCodes);
  assert.deepEqual(accounting.course_codes, ["ITM 102"]);
  assert.equal(accounting.expression.raw, "ITM102");

  const computerScience = parsePrerequisiteExpression(prerequisiteFor("CPS 853"), prerequisiteCatalogueCodes);
  assert.deepEqual(computerScience.course_codes, ["CPS 406", "CPS 420", "MTH 210", "CPS 510", "ITM 500"]);
  assert.equal(computerScience.expression.type, "and");
  assert.deepEqual(computerScience.expression.operands.map((operand) => operand.type), ["course", "or", "or"]);

  const unknown = parsePrerequisiteExpression("ACC 100 and ZZZ999", prerequisiteCatalogueCodes);
  assert.deepEqual(unknown.course_codes, ["ACC 100"]);
  assert.equal(unknown.expression.operands[1].type, "unknown_course_reference");
  assert.deepEqual(unknown.unknown_course_references, [{ code: "ZZZ 999", text: "ZZZ999" }]);
  assert.deepEqual(unknown.unevaluated_conditions, [{ category: "unknown_course_reference", text: "ZZZ999" }]);
  assert.deepEqual(unknown.warnings, [{ code: "unknown_course_reference", text: "ZZZ999" }]);
  assert.equal(evaluatePrerequisiteExpression(unknown, { completedCourses: new Set(["ACC 100"]) }), "manual_check");
});

test("parentheses, square brackets, and supported commas retain their Boolean meaning", () => {
  const square = parsePrerequisiteExpression("[(ACC 406 or ACC 410) and (GMS 401 or ACC 100)]", prerequisiteCatalogueCodes);
  assert.equal(square.expression.type, "and");
  assert.deepEqual(square.expression.operands.map((operand) => operand.type), ["or", "or"]);

  const comma = parsePrerequisiteExpression("AER 626, AER 715, AER716, and AER 722", prerequisiteCatalogueCodes);
  assert.equal(comma.expression.type, "and");
  assert.deepEqual(comma.course_codes, ["AER 626", "AER 715", "AER 716", "AER 722"]);
  assert.equal(evaluatePrerequisiteExpression(comma, { completedCourses: new Set(comma.course_codes) }), "met");

  const malformed = parsePrerequisiteExpression("ACC 100 and (ACC 110 or ACC 406]", prerequisiteCatalogueCodes);
  assert.equal(malformed.parse_status, "manual_only");
  assert.equal(malformed.expression.type, "condition");
  assert.equal(malformed.expression.raw, malformed.original);
  assert.equal(evaluatePrerequisiteExpression(malformed), "manual_check");
});

test("manual prerequisite atom categories are explicit and independently resolvable", () => {
  const cases = [
    ["minimum grade of C", "grade"],
    ["placement test score required", "placement_test"],
    ["enrolled in the Accounting major", "program"],
    ["completion of three courses", "course_count"],
    ["third-year standing", "standing"],
    ["minimum CGPA of 2.5", "gpa"],
    ["permission of the instructor", "permission"],
    ["portfolio review", "other"],
  ];
  for (const [source, category] of cases) {
    const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes);
    assert.equal(parsed.unevaluated_conditions[0].category, category);
    assert.equal(evaluatePrerequisiteExpression(parsed), "manual_check");
    assert.equal(evaluatePrerequisiteExpression(parsed, { evaluateCondition: () => "met" }), "met");
  }
});

test("three-state prerequisite AND and OR truth tables are conservative", () => {
  const { MET, UNMET, MANUAL_CHECK } = PREREQUISITE_STATUSES;
  assert.equal(combinePrerequisiteStatuses("and", [MET, MET]), MET);
  assert.equal(combinePrerequisiteStatuses("and", [MET, MANUAL_CHECK]), MANUAL_CHECK);
  assert.equal(combinePrerequisiteStatuses("and", [UNMET, MANUAL_CHECK]), UNMET);
  assert.equal(combinePrerequisiteStatuses("or", [UNMET, UNMET]), UNMET);
  assert.equal(combinePrerequisiteStatuses("or", [UNMET, MANUAL_CHECK]), MANUAL_CHECK);
  assert.equal(combinePrerequisiteStatuses("or", [MET, MANUAL_CHECK]), MET);
});

test("exact program and path phrases retain Boolean words inside one condition atom", () => {
  const cases = [
    ["PLG 200 or in Urban and Regional Planning Post Baccalaureate Program", "in Urban and Regional Planning Post Baccalaureate Program"],
    ["ENH 220 or in Occupational Health and Safety Degree Completion", "in Occupational Health and Safety Degree Completion"],
    ["LAW 534 and in Law and Business or Law and Business Co-op program", "in Law and Business"],
  ];
  for (const [source, phrase] of cases) {
    const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes, prerequisiteOptions);
    assert.ok(parsed.unevaluated_conditions.some((condition) => condition.category === "program" && condition.text === phrase));
    assert.ok(!parsed.unevaluated_conditions.some((condition) => condition.category === "other"));
  }
});

test("Urban Planning plan identifiers stay inside exact program-condition atoms", () => {
  const source = "PLG 420 or in the Urban Plan. Post-Bacc. (UP002) or the Urban Plan. Degree Comp. program (UP003)";
  const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(parsed.unknown_course_references, []);
  assert.deepEqual(parsed.warnings, []);
  assert.deepEqual(parsed.unevaluated_conditions.map((condition) => condition.text), [
    "in the Urban Plan. Post-Bacc. (UP002)",
    "the Urban Plan. Degree Comp. program (UP003)",
  ]);
  assert.ok(parsed.unevaluated_conditions.every((condition) => condition.category === "program"));

  const compact = parsePrerequisiteExpression("PLG 420 or UP002 or UP003", prerequisiteCatalogueCodes, { ...prerequisiteOptions, dependentCourseCode: "PLG 520" });
  assert.deepEqual(compact.unknown_course_references, []);
  assert.deepEqual(compact.warnings, []);
  assert.deepEqual(compact.unevaluated_conditions.map((condition) => condition.category), ["program", "program"]);
});

test("URLs are annotations and placement-test score alternatives remain one condition", () => {
  const parsed = parsePrerequisiteExpression("ARB 101 or placement test score of 201 or 301 required (www.torontomu.ca/llc)", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(parsed.course_codes, ["ARB 101"]);
  assert.deepEqual(parsed.unevaluated_conditions, [{ category: "placement_test", text: "placement test score of 201 or 301 required" }]);
  assert.deepEqual(parsed.annotations, [{ type: "source_url", value: "www.torontomu.ca/llc" }]);
  assert.equal(parsed.expression.type, "or");
});

test("course counts and cardinality bind to their relevant course groups", () => {
  const philosophy = parsePrerequisiteExpression("Minimum of six PHL/CPHL courses, which must include PHL 403 or PHL 708", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.equal(philosophy.expression.type, "and");
  assert.equal(philosophy.expression.operands[0].category, "course_count");
  assert.deepEqual(philosophy.expression.operands[1], {
    type: "cardinality",
    category: "cardinality",
    kind: "must_include",
    count: 1,
    raw: "which must include",
    operand: { type: "or", operands: [
      { type: "course", code: "PHL 403", raw: "PHL 403" },
      { type: "course", code: "PHL 708", raw: "PHL 708" },
    ] },
  });
  assert.equal(evaluatePrerequisiteExpression(philosophy, { completedCourses: new Set(["PHL 403", "PHL 708"]) }), "manual_check");

  const psychology = parsePrerequisiteExpression("A minimum of 14 PSY courses, one of which must be PSY 511", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(psychology.unevaluated_conditions.map((condition) => condition.category), ["course_count", "cardinality"]);
  assert.equal(psychology.expression.operands[1].operand.code, "PSY 511");

  for (const [source, count] of [["two of (ACC 100 or ACC 110)", 2], ["one of (ACC 100 or ACC 110)", 1]]) {
    const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes, prerequisiteOptions);
    assert.equal(parsed.expression.type, "cardinality");
    assert.equal(parsed.expression.count, count);
    assert.deepEqual(parsed.course_codes, ["ACC 100", "ACC 110"]);
  }
});

test("ordinal standing clauses remain intact", () => {
  const parsed = parsePrerequisiteExpression("All 3rd and 4th Semester Required Courses or Direct Entry", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(parsed.unevaluated_conditions, [
    { category: "standing", text: "All 3rd and 4th Semester Required Courses" },
    { category: "program", text: "Direct Entry" },
  ]);
  assert.equal(parsed.expression.type, "or");
});

test("operator-adjacent course references recover only at exact catalogue boundaries", () => {
  const valid = parsePrerequisiteExpression("MPF 115 orMPF 423", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(valid.course_codes, ["MPF 115", "MPF 423"]);
  assert.equal(valid.expression.type, "or");
  assert.deepEqual(valid.annotations.map((annotation) => annotation.type), ["recovered_operator_spacing"]);

  const mixed = parsePrerequisiteExpression("FSN 121or FCD 121", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.equal(mixed.expression.type, "or");
  assert.deepEqual(mixed.course_codes, ["FCD 121"]);
  assert.deepEqual(mixed.unknown_course_references.map((reference) => reference.code), ["FSN 121"]);

  const ordinary = parsePrerequisiteExpression("portfolio coordination", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.equal(ordinary.expression.type, "condition");
  assert.equal(ordinary.expression.raw, "portfolio coordination");
});

test("unknown course atoms remain manual and carry official audit provenance", () => {
  const parsed = parsePrerequisiteExpression("THP 202 or ACC 100", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.equal(parsed.expression.operands[0].type, "unknown_course_reference");
  assert.equal(parsed.unknown_course_references[0].provenance.classification, "published_reference_missing_from_course_catalog");
  assert.equal(evaluatePrerequisiteExpression(parsed), "manual_check");
  assert.equal(evaluatePrerequisiteExpression(parsed, { evaluateCondition: () => "met" }), "manual_check");
  assert.equal(evaluatePrerequisiteExpression(parsed, { completedCourses: new Set(["ACC 100"]) }), "met");
});

test("dataset tokenization never loses a lexically present valid catalogue code", () => {
  for (const course of prerequisiteDataset.courses) {
    for (const source of course.prerequisites) {
      const parsed = parsePrerequisiteExpression(source, prerequisiteCatalogueCodes, { ...prerequisiteOptions, dependentCourseCode: course.code });
      const expected = catalogueCourseCodesInPrerequisiteText(source, prerequisiteCatalogueCodes);
      assert.deepEqual(expected.filter((code) => !parsed.course_codes.includes(code)), [], `${course.code}: ${source}`);
      assert.ok(parsed.unknown_course_references.every((reference) => !prerequisiteCatalogueCodes.has(reference.code)), `${course.code}: valid code marked unknown`);
    }
  }
});

test("prerequisite audit covers every expression and the verified evaluator is integrated into the UI", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const audit = auditPrerequisiteExpressions(prerequisiteDataset.courses, prerequisiteOptions);
  assert.deepEqual(atlas.metadata.prerequisite_audit, audit);
  assert.equal(Object.values(audit.parse_statuses).reduce((total, count) => total + count, 0), audit.expressions);
  assert.ok(audit.parse_statuses.fully_parsed > 0);
  assert.ok(audit.parse_statuses.partially_parsed > 0);
  assert.ok(audit.parse_statuses.manual_only > 0);
  assert.deepEqual(audit.lost_catalogue_references, []);
  assert.equal(audit.unknown_references.occurrences, audit.manual_condition_categories.unknown_course_reference);
  assert.equal(audit.manual_condition_categories.other, 0);
  assert.equal(audit.annotation_types.recovered_operator_spacing, 2);
  assert.equal(audit.annotation_types.source_url, 57);

  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.doesNotMatch(page, /function requirementMet\(/);
  assert.match(page, /parsePrerequisiteExpression/);
  assert.match(page, /evaluateCoursePrerequisites/);
  assert.match(page, /const parsedPrerequisites = useMemo/);
  assert.match(page, /unresolvedReferences, dependentCourseCode/);
});

test("prerequisite UI adapter maps conservative evaluator states without overclaiming", () => {
  const context = buildPrerequisiteContext({
    catalogueCodes: prerequisiteCatalogueCodes,
    programNames: prerequisiteOptions.programNames,
    activeProgram: "Computer Science",
    activePath: "Software Engineering Option",
    completedCourses: new Set(),
  });
  assert.equal(context.activeProgram, "Computer Science");
  assert.equal(context.activePath, "Software Engineering Option");
  assert.equal(context.catalogueCodes, prerequisiteCatalogueCodes);
  assert.equal(evaluateCoursePrerequisites([], context), "none");

  const accounting = [parsePrerequisiteExpression("(ACC 504 and ACC 514) or ACC 550", prerequisiteCatalogueCodes)];
  assert.equal(evaluateCoursePrerequisites(accounting, context), "unmet");
  assert.equal(evaluateCoursePrerequisites(accounting, { ...context, completedCourses: new Set(["ACC 504", "ACC 514"]) }), "met");
  assert.equal(evaluateCoursePrerequisites(accounting, { ...context, completedCourses: new Set(["ACC 550"]) }), "met");

  const arts = [parsePrerequisiteExpression("ACS 500 and (ACS 800 or ACS 900)", prerequisiteCatalogueCodes)];
  assert.equal(evaluateCoursePrerequisites(arts, { ...context, completedCourses: new Set(["ACS 500", "ACS 800"]) }), "met");
  assert.equal(evaluateCoursePrerequisites(arts, { ...context, completedCourses: new Set(["ACS 800"]) }), "unmet");

  const mixed = [parsePrerequisiteExpression("ACC 110 or students in Accounting", prerequisiteCatalogueCodes, prerequisiteOptions)];
  assert.equal(evaluateCoursePrerequisites(mixed, context), "manual_check");
  assert.equal(evaluateCoursePrerequisites(mixed, { ...context, completedCourses: new Set(["ACC 110"]) }), "met");
  let receivedContext;
  evaluateCoursePrerequisites(mixed, context, { evaluateCondition: (_condition, evaluatorContext) => { receivedContext = evaluatorContext; return "manual_check"; } });
  assert.equal(receivedContext, context);

  const grade = [parsePrerequisiteExpression("Minimum grade of 70% in ACC 100", prerequisiteCatalogueCodes, prerequisiteOptions)];
  const placement = [parsePrerequisiteExpression("ARB 101 or placement test score of 201 required", prerequisiteCatalogueCodes, prerequisiteOptions)];
  const unknown = [parsePrerequisiteExpression("ACC 100 and ZZZ999", prerequisiteCatalogueCodes, prerequisiteOptions)];
  assert.equal(evaluateCoursePrerequisites(grade, { ...context, completedCourses: new Set(["ACC 100"]) }), "manual_check");
  assert.equal(evaluateCoursePrerequisites(placement, context), "manual_check");
  assert.equal(evaluateCoursePrerequisites(unknown, { ...context, completedCourses: new Set(["ACC 100"]) }), "manual_check");
  assert.equal(PREREQUISITE_STATUS_TEXT.met, "Prerequisites appear met based on courses marked completed.");
  assert.equal(PREREQUISITE_STATUS_TEXT.unmet, "Prerequisites not met based on courses marked completed.");
  assert.equal(PREREQUISITE_STATUS_TEXT.manual_check, "Check this requirement manually.");
  assert.equal(PREREQUISITE_STATUS_TEXT.none, "No prerequisites listed.");
});

test("CS Semester 1 uses exact official choices, one selection, and a non-destructive intro default", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "computer-science");
  const rows = structuredProgramRows(program, "full-time-four-year-program-and-five-year-co-op-program");
  const first = rows.find(({ title }) => title === "Semester 1");
  const [intro, science] = first.requirements.map((r) => csFirstSemesterChoice(program.id, first.title, r)).filter(Boolean);
  assert.deepEqual(intro.options.map(({ code }) => code), ["CPS 109", "CPS 106"]);
  assert.deepEqual(science.options.map(({ code }) => code), ["BLG 143", "CHY 103", "PCS 110"]);
  assert.ok(first.requirements.every((r) => csFirstSemesterChoice("biology", first.title, r) === null));
  const codes = new Set(["CPS 109", "CPS 106"]);
  const fresh = defaultCsIntroChoice(createStructuredPlannerState(), program, codes);
  assert.equal(csChoiceOrigin(fresh, intro).code, "CPS 109");
  assert.equal("completed" in fresh, false);
  assert.equal(csChoiceSelection(fresh, science), undefined);
  assert.equal(hasProgramPlanningChanges({ completed: new Set(), placements: {}, slotSelections: {}, structuredPlanner: fresh }), false);
  const alternate = changeCsChoice(fresh, intro, "CPS 106");
  assert.equal(csChoiceOrigin(alternate, intro).code, "CPS 106");
  assert.equal(defaultCsIntroChoice(alternate, program, codes), alternate);
  const cleared = changeCsChoice(alternate, intro, null);
  assert.equal(defaultCsIntroChoice(cleared, program, codes), cleared);
  assert.equal(csChoiceOrigin(cleared, intro), undefined);
  const selected = changeCsChoice(changeCsChoice(alternate, science, "BLG 143"), science, "CHY 103");
  assert.deepEqual(selected.selections[science.instanceId], ["CHY 103"]);
  assert.equal(changeCsChoice(selected, science, "CPS 109"), selected);
  const partTime = structuredProgramRows(program, "part-time-program");
  const carried = carryCsFirstSemesterChoices(selected, createStructuredPlannerState(), program.id, rows, partTime);
  const partTimeGroups = partTime.find(({ title }) => title === "Semester 1").requirements
    .map((r) => csFirstSemesterChoice(program.id, "Semester 1", r))
    .filter(Boolean);
  assert.deepEqual(partTimeGroups.map((group) => csChoiceSelection(carried, group)), ["CPS 106", "CHY 103"]);
  const carriedClear = carryCsFirstSemesterChoices(cleared, createStructuredPlannerState(), program.id, rows, partTime);
  assert.equal(carriedClear.activeAlternatives[partTimeGroups[0].instanceId], null);
});

test("major-switch confirmation is based on planning changes, not inspection", () => {
  const pristine = { completed: new Set(), placements: {}, slotSelections: {}, minorName: "", structuredPlanner: createStructuredPlannerState() };
  assert.equal(hasProgramPlanningChanges({ ...pristine, selected: { code: "CPS 305" }, pathKey: "current-path" }), false);
  assert.equal(hasProgramPlanningChanges({ ...pristine, structuredPlanner: { ...pristine.structuredPlanner, selections: { slot: [] }, scopeAssignments: { minor: {} } } }), false);
  for (const change of [
    { placements: { "ACC 100": { kind: "extra" } } },
    { completed: new Set(["CPS 209"]) },
    { minorName: "Physics" },
    { slotSelections: { slot: "CPS 510" } },
    { structuredPlanner: { ...pristine.structuredPlanner, selections: { slot: ["CPS 510"] } } },
    { structuredPlanner: { ...pristine.structuredPlanner, activeAlternatives: { choice: "first" } } },
    { structuredPlanner: { ...pristine.structuredPlanner, scopeAssignments: { minor: { "PCS 120": "group" } } } },
    { structuredPlanner: { ...pristine.structuredPlanner, admissionCohort: "before-fall-2026" } },
  ]) assert.equal(hasProgramPlanningChanges({ ...pristine, ...change }), true);
});

test("program and path transitions apply their distinct reset contracts", async () => {
  const state = {
    programId: "computer-science", pathKey: "four-year", minorName: "Physics",
    completed: new Set(["CPS 109"]), slotSelections: { elective: "CPS 213" },
    structuredPlanner: { ...createStructuredPlannerState(), selections: { choice: ["CPS 213"] }, activeAlternatives: { option: "branch" }, scopeAssignments: { minor: { "CPS 213": "group" } } },
    placements: { "MTH 207": { code: "MTH 207", kind: "moved", destinationSemesterKey: "semester-1", origin: { occurrenceId: "mth", definitionId: "mth", semesterKey: "semester-2" } } },
    selected: { code: "CPS 213" }, minorPanel: true, query: "software", placementTarget: "semester-1", pendingPlacement: "ITM 100",
  };
  assert.equal(programContextTransition(state, state.programId), state, "selecting the active program is a no-op");
  const programChanged = programContextTransition(state, "accounting-and-finance");
  assert.equal(programChanged.programId, "accounting-and-finance");
  assert.equal(programChanged.pathKey, "");
  assert.equal(programChanged.minorName, "");
  assert.deepEqual([...programChanged.completed], []);
  assert.deepEqual(programChanged.slotSelections, {});
  assert.deepEqual(programChanged.structuredPlanner, createStructuredPlannerState());
  assert.deepEqual(programChanged.placements, {});
  assert.equal(programChanged.placementTarget, null);

  assert.equal(pathContextTransition(state, state.pathKey), state, "selecting the active path is a no-op");
  const compatible = { structuredPlanner: state.structuredPlanner, placements: state.placements, slotSelections: state.slotSelections };
  const pathChanged = pathContextTransition(state, "co-op", compatible);
  assert.deepEqual([...pathChanged.completed], ["CPS 109"]);
  assert.equal(pathChanged.minorName, "Physics");
  assert.equal(pathChanged.structuredPlanner, state.structuredPlanner);
  assert.equal(pathChanged.placements, state.placements);
  assert.equal(pathChanged.placementTarget, null);

  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(page, /programContextTransition\(current, id\)/);
  assert.match(page, /pathContextTransition\(contextSnapshot\(\), nextPathKey/);
});

test("path switch warns for discarded plans, and accepts compatible choices with new occurrence keys", () => {
  const planner = {
    ...createStructuredPlannerState(), selections: { oldSlot: ["FNN 111"] },
    activeAlternatives: { intro: "cps109" }, automaticIntroChoice: "intro",
  };
  const current = {
    pathKey: "current", structuredPlanner: planner, slotSelections: {}, completed: new Set(["CPS 209"]),
    placements: { "MTH 207": { kind: "moved", destinationSemesterKey: "old-term" } },
  };
  const placements = { "MTH 207": { kind: "moved", destinationSemesterKey: "new-term" } };
  const structuredPlanner = { ...planner, selections: { newSlot: ["FNN 111"] }, activeAlternatives: {} };
  const compatible = pathContextTransition(current, "alternate", { structuredPlanner, placements });
  assert.equal(pathTransitionDiscardsPlan(current, compatible), false, "a rebased choice or placement is still planned");
  const discarded = pathContextTransition(current, "alternate", { structuredPlanner: { ...structuredPlanner, selections: {} }, placements });
  assert.equal(pathTransitionDiscardsPlan(current, discarded), true);
  assert.equal(pathTransitionDiscardsPlan(current, { ...compatible, placements: {} }), true);
  assert.equal(pathTransitionDiscardsPlan({ ...current, structuredPlanner: { ...planner, automaticIntroChoice: null } }, compatible), true);
  assert.deepEqual(current.structuredPlanner.selections, { oldSlot: ["FNN 111"] }, "preparing a switch leaves the current plan intact for Cancel");
  assert.equal(current.placements["MTH 207"].destinationSemesterKey, "old-term");
  assert.deepEqual([...discarded.completed], ["CPS 209"]);
});

test("placement state supports multiple extras, exact uniqueness, moving, and removal", () => {
  const catalogueCodes = new Set(["CPS 106", "CPS 109", "MTH 207"]);
  let placements = createCoursePlacementState();
  let result = placeCourse({ placements, code: "CPS 106", destinationSemesterKey: "semester-1", catalogueCodes });
  assert.equal(result.status, "placed");
  placements = result.placements;
  result = placeCourse({ placements, code: "CPS 109", destinationSemesterKey: "semester-1", catalogueCodes });
  placements = result.placements;
  assert.deepEqual(Object.keys(placements), ["CPS 106", "CPS 109"]);
  assert.ok(Object.values(placements).every((placement) => placement.kind === "extra"));

  result = placeCourse({ placements, code: "CPS 106", destinationSemesterKey: "semester-3", catalogueCodes });
  placements = result.placements;
  assert.equal(placements["CPS 106"].destinationSemesterKey, "semester-3");
  assert.equal(Object.keys(placements).filter((code) => code === "CPS 106").length, 1);
  placements = removeCoursePlacement(placements, "CPS 109");
  assert.ok(!placements["CPS 109"]);
  assert.equal(placeCourse({ placements, code: "CPS106", destinationSemesterKey: "semester-1", catalogueCodes }).status, "invalid_course");
});

test("MTH 207 moves with its exact official identity and restores to Semester 2", () => {
  const program = prerequisiteAtlas.programs.find((candidate) => candidate.id === "computer-science");
  const path = "full-time-four-year-program-and-five-year-co-op-program";
  const rows = structuredProgramRows(program, path);
  const official = rows.flatMap((row) => row.requirements.flatMap(({ occurrence, definition }) => activePlannedCourseOccurrences(definition, occurrence.id, createStructuredPlannerState(), { activePath: row.pathLabel }).map((entry) => ({ ...entry, semesterKey: row.key, semesterLabel: row.title, occurrenceId: occurrence.id }))));
  const origins = official.filter((entry) => entry.code === "MTH 207");
  assert.equal(origins.length, 1);
  assert.equal(rows.find((row) => row.key === origins[0].semesterKey).title, "Semester 2");
  const semesterOne = rows.find((row) => row.title === "Semester 1").key;
  const catalogueCodes = new Set(prerequisiteDataset.courses.map((course) => course.code));
  let result = placeCourse({ placements: {}, code: "MTH 207", destinationSemesterKey: semesterOne, officialOrigins: origins, catalogueCodes, prerequisiteStatus: "met" });
  assert.equal(result.placements["MTH 207"].kind, "moved");
  assert.equal(result.placements["MTH 207"].origin.occurrenceId, origins[0].occurrenceId);
  assert.equal(result.placements["MTH 207"].origin.definitionId, origins[0].definitionId);
  assert.equal(result.placements["MTH 207"].origin.semesterLabel, "Semester 2");
  let projection = buildActivePlanProjection({ officialCourses: official, placements: result.placements });
  assert.equal(projection.visible.filter((entry) => entry.code === "MTH 207").length, 1);
  assert.equal(projection.visible.find((entry) => entry.code === "MTH 207").semesterKey, semesterOne);
  result = placeCourse({ placements: result.placements, code: "MTH 207", destinationSemesterKey: rows[2].key, officialOrigins: origins, catalogueCodes, prerequisiteStatus: "met" });
  assert.equal(result.placements["MTH 207"].destinationSemesterKey, rows[2].key);
  projection = buildActivePlanProjection({ officialCourses: official, placements: removeCoursePlacement(result.placements, "MTH 207") });
  assert.equal(rows.find((row) => row.key === projection.visible.find((entry) => entry.code === "MTH 207").semesterKey).title, "Semester 2");
});

test("general additions remain extras while selected electives retain requirement identity when moved", () => {
  const catalogueCodes = new Set(["CPS 510"]);
  let result = placeCourse({ placements: {}, code: "CPS 510", destinationSemesterKey: "semester-1", officialOrigins: [], catalogueCodes });
  assert.equal(result.placements["CPS 510"].kind, "extra", "being a possible unselected candidate must not satisfy a requirement");
  const origin = { semesterKey: "semester-7", occurrenceId: "core-elective-occurrence", definitionId: "core-elective-choice", renderId: "core-elective-occurrence-CPS 510", sourceKind: "selected" };
  let placements = attachPlacementToOfficialOrigin(result.placements, "CPS 510", origin);
  assert.equal(placements["CPS 510"].kind, "moved");
  assert.deepEqual(placements["CPS 510"].origin, origin);
  placements = detachPlacementFromOfficialOrigin(placements, "CPS 510");
  assert.equal(placements["CPS 510"].kind, "extra");
  assert.ok(!placements["CPS 510"].origin);
});

test("placement eligibility blocks unmet and ambiguous courses and confirms manual checks", () => {
  const catalogueCodes = new Set(["CPS 213", "ITM 100", "MTH 207"]);
  const unmet = placeCourse({ placements: {}, code: "CPS 213", destinationSemesterKey: "semester-1", catalogueCodes, prerequisiteStatus: "unmet" });
  assert.equal(unmet.status, "prerequisites_unmet");
  const manual = placeCourse({ placements: {}, code: "ITM 100", destinationSemesterKey: "semester-1", catalogueCodes, prerequisiteStatus: "manual_check" });
  assert.equal(manual.status, "confirmation_required");
  const acknowledged = placeCourse({ placements: {}, code: "ITM 100", destinationSemesterKey: "semester-1", catalogueCodes, prerequisiteStatus: "manual_check", manualCheckAcknowledged: true });
  assert.equal(acknowledged.status, "placed");
  assert.equal(acknowledged.placements["ITM 100"].manualCheckAcknowledged, true);
  const origins = [1, 2].map((index) => ({ semesterKey: `semester-${index}`, occurrenceId: `occurrence-${index}`, definitionId: `definition-${index}` }));
  const ambiguous = placeCourse({ placements: {}, code: "MTH 207", destinationSemesterKey: "semester-3", officialOrigins: origins, catalogueCodes });
  assert.equal(ambiguous.status, "ambiguous_origin");
  assert.deepEqual(ambiguous.placements, {});
});

test("the active-plan projection deduplicates every source and ignores completion-only codes", () => {
  const fixed = { code: "CPS 109", semesterKey: "semester-1", occurrenceId: "fixed", definitionId: "fixed", renderId: "fixed", sourceKind: "fixed" };
  const selected = { ...fixed, semesterKey: "semester-2", occurrenceId: "selected", definitionId: "choice", renderId: "selected", sourceKind: "selected" };
  const legacy = { ...fixed, semesterKey: "semester-3", occurrenceId: "legacy", definitionId: "legacy", renderId: "legacy", sourceKind: "selected" };
  const projection = buildActivePlanProjection({ officialCourses: [fixed, selected], legacyCourses: [legacy], placements: { "MTH 207": { code: "MTH 207", kind: "extra", destinationSemesterKey: "semester-1" } } });
  assert.equal(projection.visible.filter((entry) => entry.code === "CPS 109").length, 1);
  assert.equal(projection.originsByCode.get("CPS 109").length, 3);
  assert.deepEqual(projection.conflicts.map((entry) => entry.code), ["CPS 109"]);
  assert.equal(projection.visible.filter((entry) => entry.code === "MTH 207").length, 1);
  assert.ok(!projection.visible.some((entry) => entry.code === "OFF 999"), "completion history is not an input and cannot create a card or connection target");
});

test("path pruning retains only exact compatible selections and placements", () => {
  const node = { id: "choice", type: "choose_n", selection: { minimum: 1, maximum: 1 }, children: [{ id: "course", type: "course_reference", course_code: "CPS 510" }] };
  const rows = [{ key: "semester-7", pathLabel: "New path", requirements: [{ occurrence: { id: "occurrence" }, definition: node }] }];
  const state = { ...createStructuredPlannerState(), selections: { occurrence: ["CPS 510"], stale: ["CPS 511"] }, activeAlternatives: { staleAlternative: "old" }, scopeAssignments: { minor: { "CPS 510": "group" } }, admissionCohort: ADMISSION_COHORTS.FALL_2026_OR_LATER };
  const courseMap = new Map([["CPS 510", { code: "CPS 510" }]]);
  const identities = structuredPlannerIdentitiesForRows(rows, state, () => ({ courseMap }));
  const pruned = pruneStructuredPlannerForRows(state, identities, { resetCohort: true });
  assert.deepEqual(pruned.selections, { occurrence: ["CPS 510"] });
  assert.deepEqual(pruned.activeAlternatives, {});
  assert.deepEqual(pruned.scopeAssignments, {});
  assert.equal(pruned.admissionCohort, ADMISSION_COHORTS.UNSPECIFIED);
  const placements = {
    "CPS 510": { code: "CPS 510", kind: "moved", destinationSemesterKey: "semester-7", origin: { occurrenceId: "occurrence" } },
    "CPS 109": { code: "CPS 109", kind: "extra", destinationSemesterKey: "semester-7" },
    "CPS 213": { code: "CPS 213", kind: "extra", destinationSemesterKey: "old-semester" },
  };
  const kept = prunePlacementsForPath(placements, { validSemesterKeys: new Set(["semester-7"]), nextOfficialOrigins: [{ code: "CPS 510", semesterKey: "semester-7", occurrenceId: "occurrence", definitionId: "choice", renderId: "occurrence-CPS 510", sourceKind: "selected" }], prerequisiteStatuses: new Map([["CPS 109", "met"]]) });
  assert.deepEqual(Object.keys(kept).sort(), ["CPS 109", "CPS 510"]);
});

test("path compatibility rebases extras by exact term and migrates one unambiguous definition", () => {
  const oldRows = [{ key: "old-semester-2", placement: { term: 2, term_kind: "semester" } }];
  const nextRows = [{ key: "new-semester-2", placement: { term: 2, term_kind: "semester" } }];
  const semesterKeyMap = new Map([[oldRows[0].key, nextRows[0].key]]);
  const placements = {
    "CPS 109": { code: "CPS 109", kind: "extra", destinationSemesterKey: oldRows[0].key },
    "CPS 510": { code: "CPS 510", kind: "moved", destinationSemesterKey: oldRows[0].key, origin: { semesterKey: oldRows[0].key, occurrenceId: "old-occurrence", definitionId: "shared-choice" } },
  };
  const nextOrigin = { code: "CPS 510", semesterKey: nextRows[0].key, occurrenceId: "new-occurrence", definitionId: "shared-choice", renderId: "new-choice-CPS 510", sourceKind: "selected" };
  const kept = prunePlacementsForPath(placements, { validSemesterKeys: new Set([nextRows[0].key]), semesterKeyMap, nextOfficialOrigins: [nextOrigin], prerequisiteStatuses: new Map([["CPS 109", "met"], ["CPS 510", "met"]]) });
  assert.equal(kept["CPS 109"].destinationSemesterKey, nextRows[0].key);
  assert.equal(kept["CPS 510"].origin.occurrenceId, "new-occurrence");

  const previousIdentities = { selectionIds: new Map([["old-occurrence", { definitionId: "shared-choice", allowedCodes: new Set(["CPS 510"]) }]]), alternativeIds: new Map(), occurrenceIds: new Set(["old-occurrence"]) };
  const nextIdentities = { selectionIds: new Map([["new-occurrence", { definitionId: "shared-choice", allowedCodes: new Set(["CPS 510"]) }]]), alternativeIds: new Map(), occurrenceIds: new Set(["new-occurrence"]) };
  const state = { ...createStructuredPlannerState(), selections: { "old-occurrence": ["CPS 510"] } };
  assert.deepEqual(pruneStructuredPlannerForRows(state, nextIdentities, { previousIdentities }).selections, { "new-occurrence": ["CPS 510"] });
  const ambiguousIdentities = { ...nextIdentities, selectionIds: new Map([...nextIdentities.selectionIds, ["second-occurrence", nextIdentities.selectionIds.get("new-occurrence")]]) };
  assert.deepEqual(pruneStructuredPlannerForRows(state, ambiguousIdentities, { previousIdentities }).selections, {}, "multiple destinations must fail closed");
});

test("semester placement controls expose accessible warnings and use the unified projection", async () => {
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(page, /aria-label=\{`Add a course to \$\{row\.title\}`\}/);
  assert.match(page, /Placing a course in this semester does not prove it is offered then or guarantee TMU enrolment eligibility/);
  assert.match(page, /role="alert"/);
  assert.match(page, /Place course after manual review/);
  assert.match(page, /buildActivePlanProjection\(\{ officialCourses: structuredOfficialCourses, legacyCourses: legacyOfficialCourses, placements \}\)/);
  assert.match(page, /hiddenCourseRenderIds=\{hiddenCourseRenderIds\}/);
  assert.match(page, /activePlan\.visible\.map/);
  const submitPlacementSource = page.slice(page.indexOf("const submitPlacement"), page.indexOf("const changeCohort"));
  assert.doesNotMatch(submitPlacementSource, /setCompleted/);
});

test("the bulletin keeps each semester on one scrollable row with side-by-side course text", async () => {
  const css = await readFile(new URL("app/globals.css", root), "utf8");
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(css, /\.bulletin-map \.semester-courses \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
  assert.match(css, /\.bulletin-map \.semester-courses \.course-node \{[^}]*grid-template-columns: max-content minmax\(0, 1fr\)/);
  assert.match(css, /\.course-node > span \{[^}]*overflow-wrap: anywhere/);
  assert.match(page, /const \[selected, setInspectedItem\] = useState<MapItem \| null>\(null\)/);
  assert.match(page, /\{panelOpen && <aside className=\{`detail-panel/);
  assert.match(css, /\.bulletin-map \.atlas-workspace \{\s*grid-template-columns: minmax\(0, 1fr\) 17rem/);
  assert.match(css, /@media \(max-width: 820px\) \{\s*\.bulletin-map \.atlas-workspace \{ grid-template-columns: minmax\(0, 1fr\); \}[^]*?position: fixed/);
  assert.match(page, /\{placedHere\.map[\s\S]*?className="add-course-label">Add course/);
  assert.match(css, /\.placement-controls,[^}]*\.slot-results article\{min-width:0;max-width:100%\}/);
});

test("the mobile course backdrop dismisses independently while the map stays inert", async () => {
  const [page, sheet, css] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/mobile-course-sheet.ts", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
  ]);
  assert.match(page, /useMobileCourseSheet\([^;\n]*mapDetailsRef, courseOpenerRef, courseBackdropRef\)/);
  assert.match(page, /focusedCode && !placementTarget && <div className="course-sheet-backdrop" aria-hidden="true" ref=\{courseBackdropRef\} onClick=\{clearCourseFocus\} \/>\}\s*\{detailPanel\}/);
  assert.match(sheet, /sibling !== child && sibling !== backdropRef\?\.current[^{]*\{\s*sibling\.inert = true;/);
  assert.match(css, /\.course-sheet-backdrop \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 820px\) \{\s*\.bulletin-map \.atlas-workspace[^\n]*\n\s*\.bulletin-map \.course-sheet-backdrop \{[^}]*display: block;[^}]*position: fixed;[^}]*inset: 0;[^}]*z-index: 44;[^}]*\}\s*\.bulletin-map \.detail-panel \{[^}]*z-index: 45;/);
});

test("shipped planner wording is student-facing and retains manual-review warnings", async () => {
  const [page, requirementView, guide, readme] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/structured-requirement-view.tsx", root), "utf8"),
    readFile(new URL("guide.html", root), "utf8"),
    readFile(new URL("README.md", root), "utf8"),
  ]);
  const visibleSources = [page, requirementView.split("\n").filter((line) => !line.includes("return !text ||")).join("\n"), guide, readme].join("\n");
  const prohibited = [/Phase 4C/i, /Phase 4D/i, /structured node/i, /structured definition/i, /structured candidate set/i, /fail-closed/i, /legacy view/i, /legacy list/i, /Complete bundle/i, /Manual-condition categories/i, /occurrence ID/i, /definition ID/i, /aggregate limit or unsupported clause/i];
  for (const term of prohibited) assert.doesNotMatch(visibleSources, term);
  assert.match(visibleSources, /Check this requirement manually/);
  assert.match(visibleSources, /This official requirement cannot currently be displayed safely/);
  assert.match(visibleSources, /TMU lists this course, but the planner cannot currently confirm that it applies here/);
  assert.match(visibleSources, /Some official rules require manual review/);
  assert.equal(studentFacingReview("Admission cohort must be confirmed."), "Admission cohort must be confirmed.");
  assert.equal(studentFacingReview("Deferred to Phase 4D."), "The planner cannot safely confirm how this official requirement applies. Check the official source before planning it.");
});

test("course states and placement controls have visible non-colour labels and accessible names", async () => {
  const [page, requirementView] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/structured-requirement-view.tsx", root), "utf8"),
  ]);
  for (const label of ["Required course", "Elective choice", "Planned course", "Extra course", "Moved from", "Completed", "Prerequisites not met", "Check this requirement manually", "Unresolved official information"]) {
    assert.match(`${page}\n${requirementView}`, new RegExp(label));
  }
  assert.match(page, /aria-label=\{`Add a course to \$\{row\.title\}`\}/);
  assert.match(page, /aria-label=\{`Move \$\{selected\.code\} to semester`\}/);
  assert.match(page, /aria-label=\{`Remove \$\{selected\.code\} from plan`\}/);
  assert.match(page, /role="alert"/);
  assert.match(requirementView, /role="status"/);
});

test("preserved completion remains visible, satisfies prerequisites, and can be explicitly unmarked", () => {
  let completed = new Set(["CPS 109"]);
  const parsed = [parsePrerequisiteExpression("CPS 109", prerequisiteCatalogueCodes)];
  const context = buildPrerequisiteContext({
    catalogueCodes: prerequisiteCatalogueCodes,
    programNames: prerequisiteOptions.programNames,
    activeProgram: "Computer Science",
    activePath: "Computer Science",
    completedCourses: completed,
  });

  assert.equal(completed.has("CPS 109"), true, "returning to a map must render the applicable course as completed");
  assert.equal(evaluateCoursePrerequisites(parsed, context), "met");
  completed = toggleCompletedCourse(completed, "CPS 109");
  assert.equal(completed.has("CPS 109"), false, "explicit unmarking must remove completion");
  assert.equal(evaluateCoursePrerequisites(parsed, { ...context, completedCourses: completed }), "unmet");
});

test("prerequisite explanations preserve nested alternatives and expose manual evidence", () => {
  const accounting = parsePrerequisiteExpression("(ACC 504 and ACC 514) or ACC 550", prerequisiteCatalogueCodes);
  const explanation = prerequisiteExplanation([accounting], new Set(["ACC 504"]));
  assert.match(explanation.logic[0].text, /^\(\(ACC 504 \(completed\) and ACC 514 \(not marked completed\)\) or ACC 550 \(not marked completed\)\)$/);
  assert.deepEqual(explanation.satisfiedCourses, ["ACC 504"]);
  assert.deepEqual(explanation.missingCourses, ["ACC 514", "ACC 550"]);

  const manual = prerequisiteExplanation([
    parsePrerequisiteExpression("Minimum grade of 70% in ACC 100 or ZZZ999", prerequisiteCatalogueCodes, prerequisiteOptions),
  ]);
  assert.ok(manual.manualConditions.some((condition) => condition.label === "grade"));
  assert.ok(manual.manualConditions.every((condition) => condition.category !== "unknown_course_reference"));
  assert.deepEqual(manual.unknownReferences.map((reference) => reference.code), ["ZZZ 999"]);
  assert.ok(manual.warnings.some((warning) => warning.includes("not in the current catalogue")));
});

test("map status resolves selected elective courses and leaves unselected slots unevaluated", () => {
  const slot = { id: "semester-core-elective", code: "Core Elective", type: "slot" };
  const statuses = new Map([["ACC 550", "met"]]);
  assert.equal(prerequisiteStateForMapItem(slot, {}, new Set(), statuses), null);
  assert.equal(prerequisiteStateForMapItem(slot, { [slot.id]: "ACC 550" }, new Set(), statuses), "met");
  assert.equal(prerequisiteStateForMapItem(slot, { [slot.id]: "ACC 550" }, new Set(["ACC 550"]), statuses), "completed");
});

test("slot selection rejects out-of-table and duplicate course codes", () => {
  const slot = { id: "core-1", type: "slot", allowedCodes: ["CPS 510", "CPS 511"] };
  assert.equal(courseCanFillSlot(slot, "CPS 510", {}), true);
  assert.equal(courseCanFillSlot(slot, "CPS 590", {}), false);
  assert.equal(courseCanFillSlot(slot, "CPS 510", { "core-2": "CPS 510" }), false);
  assert.equal(courseCanFillSlot(slot, "CPS 510", { "core-1": "CPS 510" }), true);
  assert.equal(courseCanFillSlot({ id: "fixed", type: "course" }, "CPS 510", {}), false);
});

test("normalized known prerequisite references drive UI connections", async () => {
  const parsed = parsePrerequisiteExpression("ACC504 or ACC 550 and ZZZ999", prerequisiteCatalogueCodes, prerequisiteOptions);
  assert.deepEqual(prerequisiteCourseReferences([parsed]), ["ACC 504", "ACC 550"]);
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.match(page, /prerequisiteCourseReferences\(selectedParsedPrerequisites\)/);
  assert.match(page, /prerequisiteCourseReferences\(parsedPrerequisites\.get\(code\)\)/);
  assert.doesNotMatch(page, /codesIn\(.*prerequisites/);
});

test("completion is explicit and prerequisite state is visible text", async () => {
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  const chooseItem = page.match(/const chooseItem =[^\n]+/)?.[0] ?? "";
  assert.match(chooseItem, /setSelected\(item\)/);
  assert.doesNotMatch(chooseItem, /setCompleted/);
  assert.match(page, />\{completed\.has\(selected\.code\) \? "Remove completed" : "Mark completed"\}<\/button>/);
  assert.match(page, /followCourseLink\(code, browse\)/);
  assert.match(page, /className="prerequisite-state-text"/);
  assert.match(page, /aria-label=\{`Prerequisite status:/);
  assert.doesNotMatch(page, />Available</);

  const html = await readFile(new URL("pages-dist/index.html", root), "utf8");
  const scriptPath = html.match(/src="\.\/([^"]+\.js)"/)?.[1];
  assert.ok(scriptPath);
  const bundle = await readFile(new URL(`pages-dist/${scriptPath}`, root), "utf8");
  assert.match(bundle, /Check this requirement manually\./);
  assert.match(bundle, /Prerequisites appear met based on courses marked completed\./);
  assert.match(bundle, /No prerequisites listed\./);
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
  assert.match(source, /This official requirement cannot currently be displayed safely/);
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

test("Computer Science restrictions enforce explicit codes, ranges, subjects, and exceptions", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const lower = restrictionsForProgram("Computer Science", atlas.shared_requirements.lower_liberal.restrictions);
  const upper = restrictionsForProgram("Computer Science", atlas.shared_requirements.upper_liberal.restrictions);
  const open = restrictionsForProgram("Computer Science", atlas.shared_requirements.open_elective.restrictions);
  assert.equal(permittedByRestrictions({ code: "PCS 111" }, lower), false);
  assert.equal(permittedByRestrictions({ code: "SCI 999" }, lower), false);
  assert.equal(permittedByRestrictions({ code: "CPS 650" }, upper), false);
  assert.equal(permittedByRestrictions({ code: "CPS 300" }, open), false);
  assert.equal(permittedByRestrictions({ code: "ITM 200" }, open), false);
  assert.equal(permittedByRestrictions({ code: "ITM 330" }, open), true);
});

test("subject-name and parenthetical-acronym restrictions resolve catalogue prefixes", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const psychology = restrictionsForProgram("Psychology", atlas.shared_requirements.lower_liberal.restrictions);
  const economics = restrictionsForProgram("Economics and Finance", atlas.shared_requirements.lower_liberal.restrictions);
  assert.ok(psychology.some((rule) => rule.clauses.some((clause) => clause.prefixes.includes("PSY"))));
  assert.equal(permittedByRestrictions({ code: "PSY 102" }, psychology), false);
  assert.ok(economics.some((rule) => rule.clauses.some((clause) => clause.prefixes.includes("ECN"))));
  assert.equal(permittedByRestrictions({ code: "ECN 102" }, economics), false);
});

test("multiple explicit exclusions in one official sentence are all enforced", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const restrictions = restrictionsForProgram("Computer Science", atlas.shared_requirements.upper_liberal.restrictions);
  for (const code of ["CPS 650", "ELE 900", "GEO 609", "MTH 511", "MTH 599"]) {
    assert.equal(permittedByRestrictions({ code }, restrictions), false, code);
  }
});

test("grouped program headings resolve deterministically against known programs", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const names = atlas.programs.map((program) => program.name);
  const allEngineering = resolveProgramAssociation("Engineering (All)", names);
  const engineeringGroup = resolveProgramAssociation("Aerospace, Biomedical, Chemical, Civil, Computer, Electrical, Mechanical Engineering and Mechatronics", names);
  assert.equal(allEngineering.status, "grouped");
  assert.ok(allEngineering.matched_programs.includes("Industrial Engineering"));
  assert.equal(engineeringGroup.status, "grouped");
  assert.ok(engineeringGroup.matched_programs.includes("Chemical Engineering Co-operative Program"));
  assert.ok(!engineeringGroup.matched_programs.includes("Industrial Engineering"));
});

test("legacy restriction labels use only their documented exact program aliases", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const names = atlas.programs.map((program) => program.name);
  const performance = resolveProgramAssociation("Performance: Acting/Dance/Production", names);
  const sport = resolveProgramAssociation("Sports Media", names);
  assert.deepEqual(performance, { status: "alias", matched_programs: ["Performance: Acting/Dance/Design and Production"], unresolved_parts: [] });
  assert.deepEqual(sport, { status: "alias", matched_programs: ["Sport Media"], unresolved_parts: [] });

  const lower = atlas.shared_requirements.lower_liberal.restrictions;
  const upper = atlas.shared_requirements.upper_liberal.restrictions;
  assert.equal(restrictionsForProgram("Performance: Acting/Dance/Design and Production", lower).filter((rule) => rule.association_status === "alias").length, 3);
  assert.equal(restrictionsForProgram("Sport Media", upper).filter((rule) => rule.association_status === "alias").length, 1);
  assert.equal(restrictionsForProgram("Performance: Acting", lower).length, 0);
  assert.equal(restrictionsForProgram("Sports Media", upper).length, 0);
  assert.deepEqual(resolveProgramAssociation("Contemporary Science", names), { status: "unresolved", matched_programs: [], unresolved_parts: ["Contemporary Science"] });
  assert.ok(!restrictionsForProgram("Cyber Science", upper).some((rule) => rule.program_label.includes("Contemporary Science")));
});

test("similarly named programs and double majors do not share restrictions", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const nursingRules = atlas.shared_requirements.upper_liberal.restrictions;
  const collaborative = restrictionsForProgram("Nursing - Collaborative Program", nursingRules);
  const postDiploma = restrictionsForProgram("Nursing - Post-Diploma Degree Completion", nursingRules);
  const advanced = restrictionsForProgram("Nursing - Advanced Entry Program", nursingRules);
  assert.equal(permittedByRestrictions({ code: "PHL 509" }, collaborative), true);
  assert.equal(permittedByRestrictions({ code: "PHL 509" }, postDiploma), false);
  assert.equal(advanced.length, 0);

  const lowerRules = atlas.shared_requirements.lower_liberal.restrictions;
  const doubleMajor = restrictionsForProgram("Criminology and History Double Major", lowerRules);
  const criminology = restrictionsForProgram("Criminology", lowerRules);
  assert.ok(doubleMajor.some((rule) => rule.program_label === "Criminology and History Double Major"));
  assert.ok(!criminology.some((rule) => rule.program_label === "Criminology and History Double Major"));
});

test("conditional and numerical restrictions remain visible but are not converted to bans", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const mathematics = restrictionsForProgram("Mathematics and Its Applications", atlas.shared_requirements.lower_liberal.restrictions);
  const optionRule = mathematics.find((rule) => rule.text.includes("Economics Option"));
  assert.ok(optionRule.clauses.every((clause) => clause.status === "conditional"));
  assert.equal(permittedByRestrictions({ code: "ECN 101" }, [optionRule]), true);
  assert.equal(permittedByRestrictions({ code: "ECN 101" }, [optionRule], ["Economics Option, Full-Time Four-Year Program"]), false);
  assert.equal(permittedByRestrictions({ code: "ECN 101" }, [optionRule], ["Computer Science Option, Full-Time Four-Year Program"]), true);

  const arts = restrictionsForProgram("Arts and Contemporary Studies", atlas.shared_requirements.lower_liberal.restrictions);
  const admissionRule = arts.find((rule) => rule.text.includes("Students admitted Fall 2025"));
  assert.ok(admissionRule.clauses.some((clause) => clause.status === "conditional" && clause.categories.includes("conditional")));
  assert.equal(permittedByRestrictions({ code: "PHL 214" }, [admissionRule], ["students admitted Fall 2025 and before"]), false);
  assert.equal(permittedByRestrictions({ code: "PHL 214" }, [admissionRule], ["students admitted Fall 2026 and after"]), true);
  const business = restrictionsForProgram("Business Management", atlas.shared_requirements.upper_liberal.restrictions);
  assert.ok(business.find((rule) => rule.text.startsWith("Economics and Management Science Majors:")).clauses.every((clause) => clause.status === "conditional"));

  const interior = restrictionsForProgram("Interior Design", atlas.shared_requirements.upper_liberal.restrictions);
  const numericalClause = interior.flatMap((rule) => rule.clauses).find((clause) => clause.categories.includes("numerical_limit"));
  assert.equal(numericalClause.status, "informational");
  assert.equal(permittedByRestrictions({ code: "PSY 102" }, interior), true);
});

test("unknown associations and unsupported wording remain auditable and visible", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const page = await readFile(new URL("app/page.tsx", root), "utf8");
  assert.ok(atlas.metadata.restriction_audit.unresolved_program_labels.includes("IMPORTANT NOTE:"));
  assert.ok(atlas.metadata.restriction_audit.unresolved_clauses.some((text) => text.includes("Certain courses cannot be taken")));
  assert.match(page, /Some official rules require manual review/);
  assert.match(page, /No substitute course list is shown/);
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
  assert.match(source, /OPEN ELECTIVES\?\\s\*\[\*†¶\]\*/);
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
  assert.match(source, /<dt>Requires<\/dt>/);
  assert.match(source, /<dt>Prerequisite for<\/dt>/);
  assert.match(source, /data-from=\{line\.from\} data-to=\{line\.to\}/);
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
  assert.equal(atlas.unresolved_references.length, 194);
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
  assert.equal(atlas.counts.programs_with_separated_variants, 42);
  assert.ok(atlas.programs.every((program) => !program.review_flags.includes("multiple_curriculum_variants_detected")));
});

test("Physics text-rendered course rows remain in their exact minor groups", async () => {
  const normalized = JSON.parse(await readFile(new URL("research/calendar-2026-2027/normalized/minors.json", root), "utf8"));
  const physics = normalized.records.find((minor) => minor.name === "Physics");
  assert.deepEqual(physics.curriculum_groups.slice(0, 3).map((group) => group.options.length), [4, 2, 20]);
  assert.deepEqual(physics.curriculum_groups[0].options.flatMap((option) => option.course_codes), ["PCS 120", "PCS 130", "PCS 125", "PCS 211"]);
  assert.deepEqual(physics.curriculum_groups[1].options.flatMap((option) => option.course_codes), ["PCS 228", "PCS 300"]);
  const biology = normalized.records.find((minor) => minor.name === "Biology");
  assert.deepEqual(biology.curriculum_groups.map((group) => group.options.length), [2, 0, 39, 4], "unrelated list-item minor groups must not change");
});

test("structured academic requirements cover every program and minor", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.equal(atlas.programs.filter((program) => program.structured_requirements?.type === "all_of").length, 72);
  assert.equal(atlas.minors.filter((minor) => minor.structured_requirements?.type === "selection_scope").length, 69);
  assert.ok(atlas.minors.every((minor) => minor.structured_requirements.constraints.some((constraint) => constraint.mode === "exact" && constraint.min === 6 && constraint.max === 6 && constraint.target_group_ids.length === minor.structured_requirements.groups.length)));
  const reviewed = atlas.programs.flatMap((program) => program.structured_requirements.reviewed_evidence);
  assert.equal(reviewed.length, 23);
  assert.equal(new Set(reviewed.map((node) => node.id)).size, 23);
  assert.equal(reviewed.reduce((sum, node) => sum + node.source_occurrences.length, 0), 64);
  assert.ok(reviewed.every((node) => node.semantic_definition_ids.length > 0));
});

test("structured evidence retains every valid catalogue reference from compatibility curricula", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const pattern = /\b[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)\b/g;
  const compatibilityCurricula = {
    programs: atlas.programs.map((program) => program.sequences),
    minors: atlas.minors.map((minor) => minor.groups),
    tables: atlas.program_tables.map((table) => ({ course_codes: table.course_codes, groups: table.groups })),
  };
  const structuredCurricula = {
    programs: atlas.programs.map((program) => program.structured_requirements),
    minors: atlas.minors.map((minor) => minor.structured_requirements),
    tables: atlas.program_tables.map((table) => table.structured_candidates),
  };
  const compatibilityCodes = new Set(JSON.stringify(compatibilityCurricula).match(pattern) ?? []);
  const structuredCodes = new Set(JSON.stringify(structuredCurricula).match(pattern) ?? []);
  const missing = [...compatibilityCodes].filter((code) => prerequisiteCatalogueCodes.has(code) && !structuredCodes.has(code));
  assert.deepEqual(missing, []);
});

test("structured Media requirements retain bundles and fail-closed evidence", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const media = atlas.programs.find((program) => program.name === "Media Production");
  const semesterSeven = media.structured_requirements.definitions.find((node) => node.id === "media-fall-2026-after-sem7-required-group-1");
  const semesterEight = media.structured_requirements.definitions.find((node) => node.id === "media-sem8-reviewed-requirements");
  assert.equal(semesterSeven.type, "any_of");
  assert.ok(semesterSeven.children.every((node) => node.type === "bundle"));
  assert.equal(semesterEight.type, "all_of");
  assert.deepEqual(semesterEight.children.map((node) => [node.type, node.children.length]), [["any_of", 4], ["any_of", 2]]);
  assert.ok(semesterEight.children.flatMap((group) => group.children).every((node) => node.type === "bundle"));
  const stale = semesterSeven.children.flatMap((node) => node.children).find((node) => node.type === "unresolved");
  assert.match(stale.source_url ?? stale.provenance.source_url, /2021-2022/);
  const table = atlas.program_tables.find((candidate) => candidate.source === "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/");
  assert.ok(!table.course_codes.includes("RTA 210"));
  const rta210 = table.structured_candidates.find((candidate) => candidate.id === "media-table-i-rta-210-fall-2026-after");
  assert.deepEqual(rta210.predicate, { context_key: "admission_cohort", operator: "on_or_after", value: 2026 });
  assert.equal(rta210.context_resolution, "manual_until_phase_4d");
  const placed = media.structured_requirements.children.flatMap((path) => path.children.flatMap((term) => term.children.map((occurrence) => ({ path, term, occurrence }))));
  assert.ok(placed.some(({ term, occurrence }) => term.placement.term === 7 && occurrence.definition_id === semesterSeven.id));
  assert.ok(placed.some(({ term, occurrence }) => term.placement.term === 8 && occurrence.definition_id === semesterEight.id));
});

test("minor selection scopes preserve optional and overlapping rules", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  for (const name of ["Biology", "Black Studies", "Law", "Public Relations"]) {
    const scope = atlas.minors.find((minor) => minor.name === name).structured_requirements;
    const optional = scope.constraints.find((constraint) => constraint.min === 0);
    assert.equal(optional.optional, true);
    assert.ok(optional.target_group_ids.every((id) => scope.groups.find((group) => group.id === id)?.candidates.length > 0));
  }
  const curatorial = atlas.minors.find((minor) => minor.name === "Curatorial Studies").structured_requirements;
  assert.deepEqual(curatorial.counting, { unit: "unique_course", identity: "course_code", overlap_rule: "exclusive_group_assignment" });
  assert.equal(curatorial.groups.filter((group) => group.candidates.some((candidate) => candidate.course_code === "HIS 510")).length, 2);
  const music = atlas.minors.find((minor) => minor.name === "Music and Culture").structured_requirements;
  const conditionalGroup = music.groups.find((group) => group.raw_text.startsWith("*If not taken as the required foundation course"));
  assert.equal(conditionalGroup.candidates.length, 8);
  assert.ok(music.constraints.some((constraint) => constraint.min === 2 && constraint.target_group_ids.includes(conditionalGroup.id)));
  assert.ok(music.evidence_nodes.some((node) => node.raw_text === conditionalGroup.raw_text && node.condition_classification.category === "fully_enforceable_from_tracked_data"));
  const professionalCommunication = atlas.minors.find((minor) => minor.name === "Professional Communication").structured_requirements;
  const cmn114 = professionalCommunication.evidence_nodes.find((node) => node.raw_text.startsWith("CMN 114"));
  assert.deepEqual(cmn114.referenced_course_codes, ["CMN 114"]);
  assert.equal(cmn114.type, "informational");
  assert.notEqual(cmn114.selectable, true);
});

test("partial equivalent and informational evidence cannot become selections", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const program = atlas.programs.find((item) => item.name === "Criminology and Sociology Double Major");
  const alternatives = program.structured_requirements.definitions.find((node) => node.id === "crm-soc-required-group-1-alternatives");
  const soc = alternatives.children.find((node) => node.id === "crm-soc-3-4-bundle-soc411");
  const courseOrEquivalent = soc.children.find((node) => node.type === "any_of");
  assert.ok(courseOrEquivalent.children.some((bundle) => bundle.children.some((node) => node.type === "course_reference" && node.course_code === "SOC 411")));
  assert.ok(courseOrEquivalent.children.some((bundle) => bundle.children.some((node) => node.type === "unresolved" && node.raw_text === "or equivalent")));
  assert.ok(soc.children.some((node) => node.type === "choose_n" && node.children[0].type === "table_reference"));
  assert.equal(stableRequirementId("test", "same evidence"), stableRequirementId("test", "same evidence"));
  assert.notEqual(stableRequirementId("test", "same evidence"), stableRequirementId("test", "different evidence"));
});

test("generic triage narrows known structures and leaves only justified fail-closed leaves", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  assert.doesNotThrow(() => validateUnresolvedRequirements(atlas, prerequisiteCatalogueCodes));
  const unresolved = [];
  const visit = (node, parent = null) => {
    if (node.type === "unresolved") unresolved.push({ node, parent });
    for (const child of node.children ?? []) visit(child, node);
    for (const child of node.evidence_nodes ?? []) visit(child, node);
    for (const group of node.groups ?? []) for (const candidate of group.candidates ?? []) visit(candidate, group);
  };
  for (const program of atlas.programs) {
    assert.ok(program.structured_requirements.children.every((path) => path.children.every((term) => term.children.length > 0)));
    assert.ok(program.structured_requirements.definitions.every((definition) => definition.type !== "unresolved"));
    program.structured_requirements.definitions.forEach((definition) => visit(definition));
  }
  atlas.minors.forEach((minor) => visit(minor.structured_requirements));
  const archived = unresolved.filter(({ node }) => node.raw_text === "Archived Open Elective rules");
  assert.equal(archived.length, 3);
  assert.ok(archived.every(({ node, parent }) => parent.type === "choose_n" && /no authoritative list/.test(node.diagnostic)));
  const other = unresolved.filter((entry) => !archived.includes(entry));
  assert.equal(other.length, 23);
  assert.ok(other.every(({ node }) => /absent from the current catalogue|No equivalent course|non-equivalent 2021-2022 table/.test(node.diagnostic)));
  assert.ok(unresolved.every(({ parent }) => parent && parent.type !== "requirement_occurrence"));
});

test("corrected generic patterns preserve selection structure and reviewed exact evidence", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const findNodes = (programName, predicate) => {
    const matches = [];
    const visit = (node) => { if (predicate(node)) matches.push(node); for (const child of node.children ?? []) visit(child); };
    atlas.programs.find((program) => program.name === programName).structured_requirements.definitions.forEach(visit);
    return matches;
  };
  const exclusionRanges = findNodes("Computer Science", (node) => node.type === "manual_condition" && node.course_range?.subject === "CPS");
  assert.ok(exclusionRanges.length > 0 && exclusionRanges.every((node) => node.course_range.relation === "excluded" && node.condition_attachment));
  assert.ok(findNodes("New Media", (node) => node.type === "any_of" && node.children?.every((child) => child.type === "bundle" && /^Option \d+:/.test(child.raw_text))).length > 0);
  assert.ok(findNodes("Aerospace Engineering", (node) => node.type === "any_of" && node.children?.some((child) => /Aircraft Stream|Avionics Stream/.test(child.raw_text))).length > 0);
  assert.ok(findNodes("Architectural Science", (node) => node.type === "manual_condition" && node.exact_table_urls?.includes("https://www.torontomu.ca/calendar/2026-2027/programs/feas/architectural/core_table_iii/")).length > 0);
  assert.ok(findNodes("Fashion", (node) => node.type === "manual_condition" && node.constraint?.minimum_from_group === 3 && node.constraint?.group_label === "Core Elective Table III").length > 0);
  assert.ok(findNodes("History and Politics and Governance Double Major", (node) => node.type === "all_of" && /Humanities.*Social Sciences/i.test(node.raw_text)).length > 0);
  assert.ok(findNodes("History", (node) => node.type === "conditional" && node.children?.some((child) => child.course_code === "SSH 104")).length > 0);
  assert.ok(findNodes("Language and Intercultural Relations", (node) => node.type === "choose_n" && node.children?.some((child) => child.table_url === "https://www.torontomu.ca/calendar/2026-2027/programs/arts/language/table_ii/")).length > 0);
});

test("unresolved inventory reconciles every baseline placement and grouped UI warning", async () => {
  const current = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const baseline = JSON.parse(execFileSync("git", ["show", "0de73caea088ae6107c73d3a2d31952ed0c3daf7:public/data/course-atlas.json"], { cwd: fileURLToPath(root), encoding: "utf8", maxBuffer: 100 * 1024 * 1024 }));
  const report = buildUnresolvedAudit(baseline, current, prerequisiteCatalogueCodes);
  assert.deepEqual([report.baseline.unresolved_source_definition_ids, report.baseline.occurrences], [1015, 1036]);
  assert.equal(Object.values(report.baseline.classifications).reduce((sum, item) => sum + item.occurrences, 0), 1036);
  assert.deepEqual([report.after.remaining_unique_signatures, report.after.remaining_node_appearances, report.after.top_level_unresolved_placements], [25, 26, 0]);
  const archivedHistory = report.after.remaining.filter(({ source_url }) => source_url.includes("/2025-2026/programs/arts/history_politics_governance/"));
  assert.deepEqual(archivedHistory.map(({ raw_official_wording }) => raw_official_wording).sort(), ["HIS 238", "HIS 248", "HIS 279", "HIS 338", "HIS 377", "HIS 379"]);
  assert.deepEqual([report.ui_impact.maps_total, report.ui_impact.maps_with_zero_warnings, report.ui_impact.maps_with_at_least_one_warning, report.ui_impact.maximum_warnings_on_one_map, report.ui_impact.median_warnings_per_map], [141, 128, 13, 6, 0]);
});

test("structured hierarchy has complete placement, shared selection, and condition coverage", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const report = JSON.parse(await readFile(new URL("research/phase-4c/structured-ui-readiness-report.json", root), "utf8"));
  assert.equal(report.unmapped_occurrences, 0);
  assert.equal(report.multiply_mapped_occurrences, 0);
  assert.equal(report.orphan_definitions, 0);
  assert.equal(report.missing_placements, 0);
  assert.deepEqual(report.missing_placement_fields, { program_id: 0, path_key: 0, academic_year: 0, term: 0, order: 0 });
  assert.equal(report.executable_requirements_classified_as_informational, 0);
  assert.deepEqual(report.reviewed_evidence, { unique_records: 23, source_occurrences: 64 });
  assert.equal(report.conditions.detached, 0);
  assert.deepEqual(report.shared_requirement_classification.after.liberal, { choose_n: 748 });
  assert.deepEqual(report.shared_requirement_classification.after.open, { choose_n: 472 });
  assert.doesNotThrow(() => validateStructuredUiReadiness(atlas, prerequisiteCatalogueCodes));
});

test("every normalized program term and its exact academic evidence is represented structurally", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const codePattern = /\b[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)\b/g;
  for (const program of atlas.programs) {
    const rootNode = program.structured_requirements;
    const definitions = new Map(rootNode.definitions.map((definition) => [definition.id, definition]));
    for (const sequence of program.sequences) {
      const sourceTerms = (sequence.semesters.length ? sequence.semesters.map((semester) => ({ term: semester.number, blocks: semester.blocks })) : [{ term: sequence.period, blocks: sequence.period_blocks }]).filter((item) => item.blocks.length > 0);
      if (!sourceTerms.length) continue;
      const path = rootNode.children.find((candidate) => candidate.path_key === sequence.path_key);
      assert.ok(path, `${program.name} lost path ${sequence.path_key}`);
      for (const sourceTerm of sourceTerms) {
        const terms = path.children.filter((candidate) => candidate.placement.period === sequence.period && candidate.placement.term === sourceTerm.term);
        assert.ok(terms.length, `${program.name} lost ${sequence.period} / ${sourceTerm.term}`);
        const structuredText = JSON.stringify(terms.flatMap((term) => term.children.map((occurrence) => definitions.get(occurrence.definition_id))));
        const sourceCodes = new Set(sourceTerm.blocks.flatMap((block) => block.text.match(codePattern) ?? []).filter((code) => prerequisiteCatalogueCodes.has(code)));
        for (const code of sourceCodes) assert.match(structuredText, new RegExp(code.replace(" ", "\\s")), `${program.name} lost ${code} in ${sourceTerm.term}`);
        const sourceTables = new Set(sourceTerm.blocks.flatMap((block) => (block.links ?? []).map((link) => link.url)));
        for (const url of sourceTables) assert.match(structuredText, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${program.name} lost exact table ${url}`);
      }
    }
  }
});

test("contiguous published choice lists cannot degrade into fixed course siblings", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const failures = [];
  for (const program of atlas.programs) {
    const definitions = new Map(program.structured_requirements.definitions.map((definition) => [definition.id, definition]));
    for (const path of program.structured_requirements.children) for (const term of path.children) {
      for (let index = 0; index < term.children.length - 1; index += 1) {
        const current = definitions.get(term.children[index].definition_id);
        const next = definitions.get(term.children[index + 1].definition_id);
        if (current?.type === "unresolved" && /following/i.test(current.raw_text) && next?.type === "course_reference") failures.push([program.name, term.placement.term, current.raw_text]);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("Physics and reviewed alternatives preserve official hierarchy", async () => {
  const atlas = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const physics = atlas.minors.find((minor) => minor.name === "Physics").structured_requirements;
  assert.deepEqual(physics.groups.map((group) => [group.role, group.candidates.length]), [["selectable", 4], ["selectable", 2], ["selectable", 20]]);
  assert.deepEqual(physics.constraints.slice(0, 3).map((constraint) => constraint.min), [2, 1, 3]);
  const condition = physics.evidence_nodes.find((node) => /if not already taken/i.test(node.raw_text));
  assert.deepEqual(condition.condition_attachment.target_group_ids, ["physics-group-3"]);
  assert.deepEqual(condition.condition_attachment.target_candidate_ids.map((id) => physics.groups[2].candidates.find((candidate) => candidate.id === id).course_code), ["PCS 228", "PCS 300"]);
  assert.deepEqual(scopeEvidenceForGroup(physics, "physics-group-3"), [condition]);
  assert.deepEqual(scopeEvidenceForGroup(physics, "physics-group-2"), []);
  assert.ok(!unattachedScopeEvidence(physics).includes(condition));
  assert.deepEqual(
    condition.condition_attachment.target_candidate_ids.map((id) => physics.groups[2].candidates.find((candidate) => candidate.id === id).raw_text),
    ["PCS 228 *", "PCS 300 *"],
  );
  for (const [name, id] of [
    ["Criminology and Politics and Governance Double Major", "crm-pog-required-group-1-alternatives"],
    ["Criminology and Sociology Double Major", "crm-soc-required-group-1-alternatives"],
    ["Politics and Governance and Sociology Double Major", "pog-soc-required-group-1-alternatives"],
  ]) {
    const definition = atlas.programs.find((program) => program.name === name).structured_requirements.definitions.find((node) => node.id === id);
    assert.equal(definition.type, "any_of");
    assert.ok(definition.children.every((node) => node.type === "bundle"));
  }
});

test("structured validator rejects unsafe synthetic requirement graphs", () => {
  const evidence = (id) => ({ source_url: "https://www.torontomu.ca/example", evidence_id: id });
  const valid = { id: "synthetic-course", type: "course_reference", course_code: "ACC 100", raw_text: "ACC 100", provenance: evidence("synthetic-course-evidence"), validation: { status: "proven" } };
  const base = () => ({
    programs: [{ id: "synthetic", name: "Synthetic", structured_requirements: {
      id: "synthetic-root", type: "all_of", structure_role: "program", raw_text: "Synthetic root", provenance: evidence("synthetic-evidence"), validation: { status: "proven" },
      definitions: [structuredClone(valid)], reviewed_evidence: [], orphan_definition_ids: [], coverage: { normalized_requirement_occurrences: 1, mapped_source_occurrences: 1, unmapped_source_occurrences: [], structured_placements: 1 },
      children: [{ id: "synthetic-path", type: "all_of", structure_role: "path", path_key: "main", path_label: "Main", raw_text: "Main", provenance: evidence("synthetic-path-evidence"), validation: { status: "proven" }, children: [{ id: "synthetic-term", type: "all_of", structure_role: "term", raw_text: "Semester 1", placement: { program_id: "synthetic", path_key: "main", path_label: "Main", academic_year: 1, period: "1st & 2nd Semester", term: 1, term_kind: "semester", order: 1 }, provenance: evidence("synthetic-term-evidence"), validation: { status: "proven" }, children: [{ id: "synthetic-occurrence", type: "requirement_occurrence", definition_id: "synthetic-course", raw_text: "ACC 100", placement: { program_id: "synthetic", path_key: "main", path_label: "Main", academic_year: 1, period: "1st & 2nd Semester", term: 1, term_kind: "semester", order: 1 }, source_occurrence_ids: ["synthetic-source"], provenance: evidence("synthetic-occurrence-evidence"), validation: { status: "proven" } }] }] }],
    } }],
    minors: [], program_tables: [], shared_requirements: {},
  });
  const cases = [
    ["Unknown structured node type", (data) => { data.programs[0].structured_requirements.definitions[0].type = "guess"; }],
    ["Lost wording or provenance", (data) => { delete data.programs[0].structured_requirements.definitions[0].provenance; }],
    ["cannot be selectable", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "informational", selectable: true }; }],
    ["Unknown resolved table", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "table_reference", table_url: "https://www.torontomu.ca/not-a-table" }; }],
    ["Condition assumed satisfied", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "conditional", context_resolution: "satisfied", children: [structuredClone(valid)] }; }],
    ["Unknown resolved course", (data) => { data.programs[0].structured_requirements.definitions[0].course_code = "ZZZ 999"; }],
    ["Empty composite node", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "bundle", children: [] }; }],
    ["any_of has an unwrapped alternative", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "any_of", children: [structuredClone(valid)] }; }],
    ["cannot be complete", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "unresolved", completed: true, validation: { status: "unresolved" } }; }],
    ["Incomplete or unresolved node reported complete", (data) => { data.programs[0].structured_requirements.definitions[0] = { ...data.programs[0].structured_requirements.definitions[0], type: "bundle", completed: true, children: [{ id: "partial-bundle-child", type: "unresolved", raw_text: "Unresolved child", provenance: evidence("partial-bundle-evidence"), validation: { status: "unresolved" } }] }; }],
  ];
  for (const [message, mutate] of cases) {
    const data = base();
    mutate(data);
    assert.throws(() => validateStructuredDataset(data, prerequisiteCatalogueCodes), new RegExp(message));
  }
  const cyclic = base();
  cyclic.programs[0].structured_requirements.definitions[0].children = [cyclic.programs[0].structured_requirements.definitions[0]];
  cyclic.programs[0].structured_requirements.definitions[0].type = "all_of";
  assert.throws(() => validateStructuredDataset(cyclic, prerequisiteCatalogueCodes), /cycle/);
});

test("UI-readiness validator rejects hierarchy-specific unsafe fixtures", () => {
  const cases = [
    ["Invalid null term", (data) => { data.programs[0].structured_requirements.children[0].children[0].placement.term = null; }],
    ["Detached occurrence", (data) => { data.programs[0].structured_requirements.children[0].children[0].children[0].definition_id = "missing-definition"; }],
    ["Placement has no source identity", (data) => { data.programs[0].structured_requirements.children[0].children[0].children[0].source_occurrence_ids = []; }],
    ["Broad unresolved node contains known catalogue course", (data) => { const node = data.programs[0].structured_requirements.definitions[0]; data.programs[0].structured_requirements.definitions[0] = { id: node.id, type: "bundle", raw_text: "Known plus uncertainty", provenance: node.provenance, validation: { status: "unresolved" }, children: [{ id: "narrow-unknown", type: "unresolved", raw_text: "ACC 100 or an unspecified course", diagnostic: "Unspecified alternative.", provenance: node.provenance, validation: { status: "unresolved" } }] }; }],
    ["Broad unresolved node contains exact known table", (data) => { const node = data.programs[0].structured_requirements.definitions[0]; const url = data.program_tables[0].source; data.programs[0].structured_requirements.definitions[0] = { id: node.id, type: "bundle", raw_text: "Known table plus uncertainty", provenance: node.provenance, validation: { status: "unresolved" }, children: [{ id: "narrow-unknown", type: "unresolved", raw_text: `Use ${url}`, diagnostic: "Unspecified relationship.", provenance: node.provenance, validation: { status: "unresolved" } }] }; }],
    ["Unresolved node lacks a narrow diagnostic", (data) => { const node = data.programs[0].structured_requirements.definitions[0]; data.programs[0].structured_requirements.definitions[0] = { id: node.id, type: "bundle", raw_text: "Narrow wrapper", provenance: node.provenance, validation: { status: "unresolved" }, children: [{ id: "narrow-unknown", type: "unresolved", raw_text: "Unspecified course", provenance: node.provenance, validation: { status: "unresolved" } }] }; }],
    ["Recognized selection wording left unresolved without justification", (data) => { const node = data.programs[0].structured_requirements.definitions[0]; data.programs[0].structured_requirements.definitions[0] = { id: node.id, type: "bundle", raw_text: "Narrow wrapper", provenance: node.provenance, validation: { status: "unresolved" }, children: [{ id: "narrow-unknown", type: "unresolved", raw_text: "Choose one course", diagnostic: "Unspecified relationship.", provenance: node.provenance, validation: { status: "unresolved" } }] }; }],
    ["Entire requirement remains unresolved", (data) => { const node = data.programs[0].structured_requirements.definitions[0]; data.programs[0].structured_requirements.definitions[0] = { id: node.id, type: "unresolved", raw_text: "Unspecified course", diagnostic: "Official evidence is insufficient.", provenance: node.provenance, validation: { status: "unresolved" } }; }],
    ["Empty composite node", (data) => { data.programs[0].structured_requirements.children[0].children[0].children = []; }],
  ];
  for (const [message, mutate] of cases) {
    const data = structuredClone(prerequisiteAtlas);
    mutate(data);
    assert.throws(() => validateStructuredUiReadiness(data, prerequisiteCatalogueCodes), new RegExp(message));
  }
});

test("UI-readiness negative-fixture matrix covers every reviewed rejection class", async () => {
  const matrix = JSON.parse(await readFile(new URL("research/phase-4c/ui-readiness-negative-fixtures.json", root), "utf8"));
  const expected = ["executable_without_placement", "null_semester_term", "missing_placement_field", "duplicate_placement_identity", "detached_definition", "orphan_definition", "missing_parent_relationship", "sibling_bundles_without_any_of", "proven_bundle_requires_unresolved", "selection_wording_as_information", "liberal_or_open_without_exact_source", "condition_without_target", "empty_resolved_candidate_group", "duplicate_source_markup_multiply_mapped", "legitimate_reviewed_occurrence_removed", "term_order_differs_from_evidence", "legacy_only_academic_meaning", "choice_list_degraded_to_fixed_siblings", "program_specific_ui_reconstruction", "substantive_nondeterminism", "known_course_trapped_in_unresolved", "known_table_trapped_in_unresolved", "unresolved_without_diagnostic", "detached_manual_condition", "recognized_selection_left_unresolved", "broad_requirement_instead_of_narrow_child", "known_branch_blocked_by_unknown_branch", "empty_term_after_classification", "duplicate_markup_warning"];
  assert.deepEqual(matrix.fixtures.map((fixture) => fixture.category), expected);
  assert.ok(matrix.fixtures.every((fixture) => fixture.expected_error));
});

const structuredCourses = prerequisiteDataset.courses;
const structuredCourseMap = new Map(structuredCourses.map((course) => [course.code, course]));

test("structured program adapter preserves exact term placement, order, and stable occurrence identity", () => {
  const program = prerequisiteAtlas.programs.find((candidate) => candidate.id === "computer-science");
  const path = "full-time-four-year-program-and-five-year-co-op-program";
  const rows = structuredProgramRows(program, path);
  assert.deepEqual(rows.map((row) => row.title), Array.from({ length: 8 }, (_, index) => `Semester ${index + 1}`));
  assert.ok(rows.every((row) => row.pathKey === path));
  assert.ok(rows.flatMap((row) => row.requirements).every(({ occurrence, definition }) => definition && occurrence.definition_id === definition.id));
  const first = rows[0].requirements;
  assert.deepEqual(first.map(({ occurrence }) => occurrence.placement.order), [...first.map(({ occurrence }) => occurrence.placement.order)].sort((a, b) => a - b));
  assert.equal(new Set(first.map(({ occurrence }) => occurrence.id)).size, first.length);
});

test("structured exact-table resolution never uses similar, partial, or missing table identities", () => {
  const reference = { type: "table_reference", table_url: "https://example.test/core/table-i/" };
  const table = { source: reference.table_url, course_codes: ["CPS 109"], groups: [], rules: [] };
  const similar = { ...table, source: `${reference.table_url}extended`, course_codes: ["CPS 106"] };
  const options = { atlas: { program_tables: [similar, table], shared_requirements: {} }, courses: structuredCourses };
  assert.deepEqual(resolveStructuredTable(reference, options).codes, ["CPS 109"]);
  assert.deepEqual(resolveStructuredTable({ ...reference, table_url: "https://example.test/core/table" }, options), {
    status: "unresolved", codes: [], unavailable: [], source: "https://example.test/core/table", diagnostic: "The exact official academic table is unavailable; no fallback table was used.",
  });
  assert.equal(resolveStructuredTable({}, options).status, "unresolved");
});

test("all structured liberal and open requirements resolve through their exact shared sources", async () => {
  const found = [];
  const visit = (node, program, slotContext) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "choose_n" && /LIBERAL STUDIES|OPEN ELECTIVE/i.test(node.raw_text)) found.push({ node, program, slotContext });
    for (const child of node.children ?? []) visit(child, program, slotContext);
  };
  prerequisiteAtlas.programs.forEach((program) => {
    const definitions = new Map(program.structured_requirements.definitions.map((node) => [node.id, node]));
    for (const path of program.structured_requirements.children) for (const term of path.children) for (const occurrence of term.children) {
      const node = definitions.get(occurrence.definition_id);
      visit(node, program, electiveSlotContext({ pathKey: path.path_key, placement: term.placement }));
    }
  });
  const sharedUrls = new Set(Object.values(prerequisiteAtlas.shared_requirements).map((requirement) => requirement.source));
  const exactShared = found.filter(({ node }) => node.children.some((child) => child.type === "table_reference" && sharedUrls.has(child.table_url)));
  const liberal = exactShared.filter(({ node }) => /LIBERAL STUDIES/i.test(node.raw_text));
  const open = exactShared.filter(({ node }) => /OPEN ELECTIVE/i.test(node.raw_text));
  const readiness = JSON.parse(await readFile(new URL("research/phase-4c/structured-ui-readiness-report.json", root), "utf8"));
  assert.equal(readiness.shared_requirement_classification.after.liberal.choose_n, 748);
  assert.equal(readiness.shared_requirement_classification.after.open.choose_n, 472);
  assert.ok(liberal.length > 0 && open.length > 0);
  for (const { node, program, slotContext } of exactShared) {
    const table = node.children.find((child) => child.type === "table_reference");
    assert.ok(table?.table_url);
    const result = resolveStructuredTable(table, { atlas: prerequisiteAtlas, courses: structuredCourses, program, activeContext: [], slotContext });
    assert.equal(result.status, "resolved");
    if (!result.codes.length) {
      assert.equal(result.openElective, true);
      assert.ok(result.unavailable.some(({ state }) => state === "unverified"));
    }
  }
});

test("Media Table I exposes RTA 210 only in the proven admission cohort", () => {
  const reference = { type: "table_reference", table_url: "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/" };
  const base = { atlas: prerequisiteAtlas, courses: structuredCourses, program: prerequisiteAtlas.programs.find((program) => program.id === "media-production") };
  const unspecified = resolveStructuredTable(reference, { ...base, admissionCohort: ADMISSION_COHORTS.UNSPECIFIED });
  const before = resolveStructuredTable(reference, { ...base, admissionCohort: ADMISSION_COHORTS.BEFORE_FALL_2026 });
  const after = resolveStructuredTable(reference, { ...base, admissionCohort: ADMISSION_COHORTS.FALL_2026_OR_LATER });
  assert.ok(!unspecified.codes.includes("RTA 210"));
  assert.equal(unspecified.unavailable.find((entry) => entry.code === "RTA 210").state, "manual");
  assert.ok(!before.codes.includes("RTA 210"));
  assert.equal(before.unavailable.find((entry) => entry.code === "RTA 210").state, "unmet");
  assert.ok(after.codes.includes("RTA 210"));
  const completed = new Set(["RTA 210"]);
  let state = { ...createStructuredPlannerState(), selections: { choice: ["RTA 210", "RTA 701"] } };
  state = setAdmissionCohort(state, ADMISSION_COHORTS.BEFORE_FALL_2026, reference.table_url);
  assert.deepEqual(state.selections.choice, ["RTA 701"]);
  assert.deepEqual([...completed], ["RTA 210"], "cohort invalidation must not rewrite factual completion history");
  assert.equal(predicateState({ context_key: "admission_cohort", operator: "on_or_after", value: 2026 }, { admissionCohort: ADMISSION_COHORTS.UNSPECIFIED }), "manual");
});

test("choose_n state enforces membership, exact maximum, duplicate prevention, and planning/completion separation", () => {
  const node = { type: "choose_n", selection: { minimum: 2, maximum: 2 } };
  let state = createStructuredPlannerState();
  state = updateRequirementSelection(state, "choice", "CPS 109", 2, ["CPS 109", "CPS 106", "CPS 213"]);
  state = updateRequirementSelection(state, "choice", "CPS 106", 2, ["CPS 109", "CPS 106", "CPS 213"]);
  state = updateRequirementSelection(state, "choice", "CPS 213", 2, ["CPS 109", "CPS 106", "CPS 213"]);
  state = updateRequirementSelection(state, "choice", "ZZZ 999", 2, ["CPS 109", "CPS 106", "CPS 213"]);
  assert.deepEqual(state.selections.choice, ["CPS 109", "CPS 106"]);
  assert.deepEqual(requirementProgress(node, "choice", state), { status: "complete", text: "2 of 2 selected", count: 2, minimum: 2 });
  assert.equal("completed" in state, false, "planning state must never create completion history");
});

test("alternative switching removes stale selections, preserves shared valid choices, and leaves completion external", () => {
  const course = (id, code) => ({ id, type: "course_reference", course_code: code, validation: { status: "proven" } });
  const choice = (id, codes) => ({ id, type: "choose_n", selection: { minimum: 1, maximum: 1 }, children: codes.map((code, index) => course(`${id}-${index}`, code)), validation: { status: "proven" } });
  const node = { id: "alternatives", type: "any_of", children: [
    { id: "old", type: "bundle", validation: { status: "proven" }, children: [choice("old-choice", ["CPS 109", "CPS 106"])] },
    { id: "next", type: "bundle", validation: { status: "proven" }, children: [choice("next-choice", ["CPS 109", "CPS 213"])] },
  ] };
  let state = { ...createStructuredPlannerState(), activeAlternatives: { occurrence: "old" }, selections: { "occurrence/old/old-choice": ["CPS 109", "CPS 106"] } };
  state = switchAlternative(state, "occurrence", node, "next", { courseMap: structuredCourseMap });
  assert.equal(state.activeAlternatives.occurrence, "next");
  assert.deepEqual(state.selections["occurrence/next/next-choice"], ["CPS 109"]);
  assert.ok(!JSON.stringify(state.selections).includes("CPS 106"));
  assert.deepEqual(activePlannedCourseCodes(node, "occurrence", state), ["CPS 109"]);
});

test("inactive and unconfirmed structured conditions cannot create hidden planned courses", () => {
  const node = {
    id: "conditional-course",
    type: "conditional",
    predicate: { context_key: "admission_cohort", operator: "on_or_after", value: 2026 },
    children: [{ id: "rta-210", type: "course_reference", course_code: "RTA 210" }],
  };
  const state = createStructuredPlannerState();
  assert.deepEqual(activePlannedCourseCodes(node, node.id, state, { admissionCohort: ADMISSION_COHORTS.UNSPECIFIED }), []);
  assert.deepEqual(activePlannedCourseCodes(node, node.id, state, { admissionCohort: ADMISSION_COHORTS.BEFORE_FALL_2026 }), []);
  assert.deepEqual(activePlannedCourseCodes(node, node.id, state, { admissionCohort: ADMISSION_COHORTS.FALL_2026_OR_LATER }), ["RTA 210"]);
  assert.equal(activeChoiceCount({ ...node, children: [{ id: "choice", type: "choose_n" }] }, node.id, state, { admissionCohort: ADMISSION_COHORTS.UNSPECIFIED }), 0);
  assert.equal(activeChoiceCount({ ...node, children: [{ id: "choice", type: "choose_n" }] }, node.id, state, { admissionCohort: ADMISSION_COHORTS.FALL_2026_OR_LATER }), 1);
});

test("Media Semester 7 and 8 keep complete alternatives and the stale branch fail-closed", () => {
  const program = prerequisiteAtlas.programs.find((candidate) => candidate.id === "media-production");
  const rows = structuredProgramRows(program, "full-time-four-year-program-for-students-admitted-fall-2026-and-after");
  const semester7 = rows.find((row) => row.title === "Semester 7");
  const semester8 = rows.find((row) => row.title === "Semester 8");
  const group7 = semester7.requirements.find(({ definition }) => definition.id === "media-fall-2026-after-sem7-required-group-1").definition;
  const groups8 = semester8.requirements.find(({ definition }) => definition.id === "media-sem8-reviewed-requirements").definition;
  assert.equal(group7.type, "any_of");
  assert.equal(group7.children.length, 4);
  assert.ok(group7.children.every((child) => child.type === "bundle"));
  assert.equal(group7.children[3].validation.status, "partially_proven");
  assert.equal(group7.children[3].children[0].type, "unresolved");
  assert.match(group7.children[3].raw_text, /2021-2022|Option 4|Two courses/i);
  assert.equal(groups8.type, "all_of");
  assert.equal(groups8.children.length, 2);
  assert.ok(groups8.children.every((child) => child.type === "any_of"));
});

test("SOC 411 remains usable while its unidentified equivalent is disabled", () => {
  const program = prerequisiteAtlas.programs.find((candidate) => candidate.id === "criminology-and-sociology-double-major");
  const node = program.structured_requirements.definitions.find((definition) => definition.id === "crm-soc-required-group-1-alternatives");
  const candidates = selectableCandidates(node, { atlas: prerequisiteAtlas, courses: structuredCourses, courseMap: structuredCourseMap, program });
  assert.ok(candidates.some((candidate) => candidate.code === "SOC 411" && candidate.selectable));
  const warnings = groupedWarnings(program.name, node);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].raw_text, "or equivalent");
});

test("minor selection scopes enforce unique assignment and audited Physics and zero-minimum constraints", () => {
  const physics = prerequisiteAtlas.minors.find((minor) => minor.name === "Physics").structured_requirements;
  assert.deepEqual(physics.groups.map((group) => group.candidates.length), [4, 2, 20]);
  assert.deepEqual(physics.constraints.slice(0, 3).map((constraint) => [constraint.min, constraint.max]), [[2, 2], [1, 1], [3, 3]]);
  let state = createStructuredPlannerState();
  state = assignScopeCourse(state, physics, "physics-group-2", "PCS 228");
  state = assignScopeCourse(state, physics, "physics-group-3", "PCS 228");
  assert.equal(state.scopeAssignments[physics.id]["PCS 228"], "physics-group-3");
  assert.equal(selectionScopeProgress(physics, state).selected, 1);
  for (const code of ["PCS 120", "PCS 130"]) state = assignScopeCourse(state, physics, "physics-group-1", code);
  assert.equal(scopeAssignmentAllowed(state, physics, "physics-group-1", "PCS 125"), false);
  const beforeMaximumViolation = state;
  state = assignScopeCourse(state, physics, "physics-group-1", "PCS 125");
  assert.equal(state, beforeMaximumViolation, "an exact subgroup maximum must reject an additional course");
  const synthetic = {
    id: "overall-limit",
    groups: [{ id: "pool", candidates: ["CPS 109", "CPS 106", "CPS 213"].map((course_code) => ({ course_code })) }],
    constraints: [{ id: "overall-two", min: 2, max: 2, target_group_ids: ["pool"] }],
  };
  let limited = createStructuredPlannerState();
  limited = assignScopeCourse(limited, synthetic, "pool", "CPS 109");
  limited = assignScopeCourse(limited, synthetic, "pool", "CPS 106");
  assert.equal(scopeAssignmentAllowed(limited, synthetic, "pool", "CPS 213"), false);
  assert.equal(assignScopeCourse(limited, synthetic, "pool", "CPS 213"), limited, "a parent maximum must reject an additional course");
  const zeroMinimum = ["Biology", "Black Studies", "Law", "Public Relations"].map((name) => prerequisiteAtlas.minors.find((minor) => minor.name === name).structured_requirements).flatMap((scope) => scope.constraints.filter((constraint) => constraint.min === 0));
  assert.equal(zeroMinimum.length, 4);
  assert.ok(zeroMinimum.every((constraint) => constraint.optional));
});

test("Physics minor requires one intact introductory pair in the verified program context", async () => {
  const { minorPairContext } = await import("../app/structured-requirements.mjs");
  const { validateSelectionScope } = await import("../research/scripts/selection_scope_validation.mjs");
  const scope = prerequisiteAtlas.minors.find((minor) => minor.name === "Physics").structured_requirements;
  const contextFor = (name) => minorPairContext(prerequisiteAtlas.programs.find((program) => program.name === name));
  const science = contextFor("Computer Science");
  const engineering = contextFor("Computer Engineering");
  const unidentified = contextFor("Architectural Science");
  assert.deepEqual([science, engineering, unidentified], ["science", "engineering", null]);
  const group = "physics-group-1";
  const base = [
    ["physics-group-2", "PCS 228"],
    ...["PCS 107", "PCS 110", "PCS 300"].map((code) => ["physics-group-3", code]),
  ].reduce((state, [id, code]) => assignScopeCourse(state, scope, id, code), createStructuredPlannerState());
  const apply = (codes, context) => codes.reduce((state, code) => assignScopeCourse(state, scope, group, code, context), base);
  const sciPair = ["PCS 120", "PCS 130"];
  const engPair = ["PCS 125", "PCS 211"];
  assert.equal(selectionScopeProgress(scope, apply(sciPair, science), science).complete, true);
  assert.equal(selectionScopeProgress(scope, apply(engPair, engineering), engineering).complete, true);
  assert.equal(selectionScopeProgress(scope, apply(["PCS 120"], science), science).complete, false);
  assert.equal(apply(engPair, science), base);
  assert.equal(apply(sciPair, engineering), base);
  const mixed = apply(["PCS 120", "PCS 211"], unidentified);
  assert.equal(selectionScopeProgress(scope, mixed, unidentified).byGroup[group], 1);
  const manual = selectionScopeProgress(scope, apply(sciPair, unidentified), unidentified);
  assert.equal(manual.selected, 6);
  assert.equal(manual.complete, false);
  assert.equal(manual.pairApplicabilityUnverified, true);
  const invalid = structuredClone(scope);
  delete invalid.groups[0].paired_alternatives;
  assert.throws(() => validateSelectionScope(invalid), /preserve both official pairs/);
});

test("Pages bootstrap keeps default map rules and catalogue selection inputs", async () => {
  const { createMapBootstrap } = await import("../map-bootstrap.mjs");
  const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const startup = createMapBootstrap(prerequisiteAtlas, catalogue);
  const published = JSON.parse(await readFile(new URL("pages-dist/data/map-bootstrap.json", root), "utf8"));
  assert.deepEqual(published, JSON.parse(JSON.stringify(startup)));
  assert.deepEqual(startup.atlas.programs.map(({ id }) => id), ["computer-science"]);
  assert.deepEqual(startup.atlas.program_names, prerequisiteAtlas.programs.map(({ name }) => name));
  assert.deepEqual(startup.atlas.shared_requirements, prerequisiteAtlas.shared_requirements);
  assert.ok(startup.atlas.program_tables.some(({ source }) => source.endsWith("/computer_sci/table_i/")));
  assert.deepEqual(startup.courses.map(({ code, name, prerequisites }) => [code, name, prerequisites]),
    catalogue.courses.map(({ code, name, prerequisites }) => [code, name, prerequisites]));
  assert.ok(startup.courses.find(({ code }) => code === "CPS 109").description);
  assert.equal(startup.atlas.minors.length, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(startup)) < 4_000_000);
});

test("Fall 2026 Biomedical Sciences is one curriculum with the official first-year placements", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "biomedical-sciences");
  const paths = structuredPathOptions(program).filter(({ label }) => label.includes("Fall 2026"));
  assert.equal(paths.length, 1);
  const rows = structuredProgramRows(program, paths[0].key);
  assert.deepEqual(rows.map(({ title }) => title), Array.from({ length: 8 }, (_, i) => `Semester ${i + 1}`));
  const definitions = (index) => rows[index].requirements.map(({ definition }) => definition);
  const required = (index) => definitions(index).filter((node) => node.type === "course_reference").map(({ course_code }) => course_code);
  assert.deepEqual(required(0), ["BLG 143", "CHY 103", "MTH 131", "PCS 120", "SCI 180"]);
  assert.deepEqual(required(1), ["BLG 144", "CHY 113", "PCS 130"]);
  for (const index of [0, 1]) assert.match(JSON.stringify(definitions(index)), /liberal-studies\/table_a\//);
  assert.deepEqual(definitions(1).find((node) => node.type === "choose_n" && /REQUIRED GROUP 1/i.test(node.raw_text)).children.map(({ course_code }) => course_code),
    ["BMS 110", "CMN 279", "CPS 109", "CPS 118", "ENT 526", "HSM 301", "PSY 102"]);
});

test("archived Biomedical Sciences keeps the published periods, grading note and one Open Elective", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "biomedical-sciences");
  const definitions = (row) => row.requirements.map(({ definition }) => definition);
  const required = (row) => definitions(row).filter(({ type }) => type === "course_reference").map(({ course_code }) => course_code);
  const rows2023 = structuredProgramRows(program, "fall-2023");
  const rows2024 = structuredProgramRows(program, "fall-2024");
  for (const [rows, electiveSource] of [
    [rows2023, "2023-2024/open-elective-table/"],
    [rows2024, "2024-2025/open-electives/"],
  ]) {
    assert.deepEqual(required(rows[0]), ["BLG 143", "CHY 103", "MTH 131", "PCS 120", "SCI 180"]);
    assert.ok(definitions(rows[0]).some(({ type, raw_text }) => type === "informational" && raw_text === "SCI 180 is graded pass/fail."));
    assert.deepEqual(required(rows[1]), ["BLG 144", "CHY 113", "PCS 130", "PSY 102"]);
    const electives = definitions(rows[1]).filter(({ type, raw_text }) => type === "choose_n" && raw_text === "One Open Elective");
    assert.equal(electives.length, 1);
    const [elective] = electives;
    assert.deepEqual(elective.selection, { minimum: 1, maximum: 1, distinct: true });
    assert.equal(elective.children[0].provenance.source_url, `https://www.torontomu.ca/calendar/${electiveSource}`);
    assert.deepEqual(selectableCandidates(elective, { atlas: prerequisiteAtlas }), []);
  }
  assert.deepEqual(rows2023.map(({ placement }) => placement.term), [1, 2, "3rd & 4th Semester", 5, 6, 7, 8]);
  const grouped = rows2023[2];
  assert.deepEqual(required(grouped), ["BCH 261", "BLG 151", "BLG 311", "BLG 400", "BLG 411", "BMS 600", "CHY 142", "MTH 380"]);
  assert.ok(definitions(grouped).some(({ type, raw_text }) => type === "choose_n" && raw_text === "One Open Elective"));
  assert.match(grouped.placement.archive_notes[0].url, /2024-2025\/liberal-studies\/table_a\//);
  assert.deepEqual(rows2024.map(({ placement }) => placement.term), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(structuredPathOptions(program).find(({ key }) => key === "fall-2024").missingTerms, [7, 8]);
});

test("reviewed full-time curricula reuse only documented shared terms and preserve cohort revisions", () => {
  const getProgram = (id) => prerequisiteAtlas.programs.find((program) => program.id === id);
  const terms = (rows) => rows.map(({ placement }) => placement.term);
  const allTerms = [1, 2, 3, 4, 5, 6, 7, 8];
  const required = (row) => row.requirements.filter(({ definition }) => definition.type === "course_reference")
    .map(({ definition }) => definition.course_code);
  const biomedical = getProgram("biomedical-sciences");
  const older = structuredProgramRows(biomedical, "fall-2025");
  assert.deepEqual(terms(older), allTerms);
  assert.deepEqual(required(older[1]), ["BLG 144", "CHY 113", "PCS 130", "PSY 102"]);
  assert.match(older[1].placement.archive_notes[0].url, /2025-2026\/open-electives/);
  assert.deepEqual(structuredProgramRows(biomedical, "unidentified-cohort"), []);

  const chemistry = getProgram("chemistry");
  const chemistryPaths = structuredPathOptions(chemistry);
  assert.equal(chemistryPaths.length, 2);
  const [regular, applied] = chemistryPaths.map(({ key }) => structuredProgramRows(chemistry, key));
  for (const rows of [regular, applied]) {
    assert.deepEqual(terms(rows), allTerms);
    assert.deepEqual(required(rows[1]), ["BLG 144", "CHY 113", "MTH 231", "PCS 130"]);
  }
  assert.equal(regular[0].key, applied[0].key);
  assert.notDeepEqual(required(regular[2]), required(applied[2]));

  const biology = getProgram("biology");
  const current = structuredProgramRows(biology, "fall-2026-and-after");
  const environmental = structuredProgramRows(biology, "environmental-fall-2025");
  assert.deepEqual(terms(current), allTerms);
  assert.deepEqual(terms(environmental), allTerms);
  assert.notEqual(current[0].key, environmental[0].key);
  assert.deepEqual(required(environmental[4]), ["BCH 361", "BLG 351", "BLG 409", "BLG 803"]);
  assert.deepEqual(required(environmental[5]), ["BLG 315", "BLG 340", "CHY 423"]);
  assert.notEqual(current[2].key, environmental[2].key);

  const electrical = getProgram("electrical-engineering");
  const revised = structuredProgramRows(electrical, "full-time-four-year-program-and-five-year-co-op-program--fall-2024-after");
  const previous = structuredProgramRows(electrical, "fall-2023");
  for (const rows of [revised, previous]) assert.deepEqual(terms(rows), allTerms);
  assert.ok(required(revised[4]).includes("ELE 754"));
  assert.ok(required(previous[4]).includes("ELE 504"));
  assert.ok(!required(previous[4]).includes("ELE 754"));
});

function curriculumRows(id, path) {
  return structuredProgramRows(prerequisiteAtlas.programs.find((program) => program.id === id), path);
}

function requiredCurriculumCodes(row) {
  return row.requirements.flatMap(({ definition }) => definition.type === "course_reference" ? [definition.course_code] : []);
}

function curriculumChoices(row) {
  const choices = (definition) => definition.type === "choose_n" ? [definition] :
    definition.type === "all_of" ? definition.children.flatMap(choices) : [];
  return row.requirements.flatMap(({ definition }) => choices(definition));
}

const calendarSource = "https://www.torontomu.ca/calendar/2026-2027/";
const termNumbers = (rows) => rows.map(({ placement }) => placement.term);
const termRow = (rows, term) => rows.find(({ placement }) => placement.term === term);
const tableChoices = (row) => curriculumChoices(row).flatMap(({ children, selection }) =>
  children.filter(({ type }) => type === "table_reference").map(({ table_url }) => [table_url, selection.minimum, selection.maximum]));

const openTable = { type: "table_reference", table_url: calendarSource + "open-electives/" };
const programme = (id) => prerequisiteAtlas.programs.find((program) => program.id === id);
const openResults = (id, slotContext, courses = prerequisiteDataset.courses) =>
  resolveStructuredTable(openTable, { atlas: prerequisiteAtlas, program: programme(id), courses, slotContext });
const electiveOutcome = (result, code) => result.codes.includes(code) ? "eligible" : result.unavailable.find((entry) => entry.code === code)?.state;

test("Open Electives use the calendar's distinct Computer Science, Cyber Science, and Nutrition exclusions", () => {
  const cs = openResults("computer-science");
  const cyber = openResults("cyber-science");
  const nutrition = openResults("nutrition-and-food");
  assert.deepEqual(["ITM 711", "ITM 330", "CPS 118", "FNN 111", "FNY 404"].map((code) => electiveOutcome(cs, code)),
    ["ineligible", "eligible", "ineligible", "eligible", "eligible"]);
  assert.deepEqual(["ITM 711", "ITM 330"].map((code) => electiveOutcome(cyber, code)), ["eligible", "ineligible"]);
  assert.deepEqual(["FNN 111", "FNY 404", "CPS 118"].map((code) => electiveOutcome(nutrition, code)), ["ineligible", "ineligible", "eligible"]);
  assert.equal(cs.source, calendarSource + "open-electives/");
  assert.match(cyber.restrictions[0].text, /other than ITM 711/);
  assert.equal(prerequisiteDataset.courses.find(({ code }) => code === "ITM 711").grade_basis, "Graded");
});

test("Open Electives distinguish university-wide bans from courses that require evidence or permission", () => {
  for (const id of ["computer-science", "cyber-science", "nutrition-and-food"]) {
    const result = openResults(id);
    assert.deepEqual(["SOC 103", "WKT 110", "GEO 702", "AER 222E"].map((code) => electiveOutcome(result, code)),
      ["ineligible", "ineligible", "unverified", "unverified"]);
    assert.match(result.unavailable.find(({ code }) => code === "WKT 110").wording, /ungraded or pass\/fail/);
    assert.match(result.unavailable.find(({ code }) => code === "GEO 702").wording, /departmental permission/);
  }
});

test("Open Elective eligibility uses the exact slot, route, and calendar, and rechecks carried choices", () => {
  const cs = programme("computer-science");
  const pathKey = "full-time-four-year-program-and-five-year-co-op-program";
  // CPS 513 is named in TMU's final-year note but missing from the loaded catalogue.
  // Give only the resolver a grade-verified test record to isolate the slot rule.
  const syntheticCourse = { code: "CPS 513", grade_basis: "Graded", calendar_course_verified: true, gpa_weight: "1.00", course_count: "1.00" };
  const course = prerequisiteDataset.courses.find(({ code }) => code === "FNN 111");
  const courses = [syntheticCourse, course];
  assert.equal(electiveOutcome(openResults(cs.id, { pathKey, term: 3 }, courses), "CPS 513"), "eligible");
  assert.equal(electiveOutcome(openResults(cs.id, { pathKey, term: 7 }, courses), "CPS 513"), "ineligible");
  assert.equal(electiveOutcome(openResults(cs.id, { pathKey, term: 8 }, courses), "CPS 513"), "ineligible");
  const early = programme("early-childhood-studies");
  const direct = structuredPathOptions(early).find(({ key }) => key.startsWith("full-time-third-year-direct-entry"));
  const regular = structuredPathOptions(early)[0];
  const published = (key) => structuredProgramRows(early, key).find((row) => tableChoices(row).some(([source]) => source === openTable.table_url));
  const directSlot = electiveSlotContext(published(direct.key));
  const regularSlot = electiveSlotContext(published(regular.key));
  assert.equal(electiveOutcome(openResults(early.id, regularSlot, courses), course.code), "eligible");
  assert.equal(electiveOutcome(openResults(early.id, directSlot, courses), course.code), "unverified");
  assert.equal(electiveOutcome(openResults(early.id, { ...regularSlot, sourceUrl: "https://www.torontomu.ca/calendar/2024-2025/programs/community/early_childhood/" }, courses), course.code), "unverified");

  const definition = { id: "reviewed-choice", type: "choose_n", selection: { minimum: 2, maximum: 2 }, children: [openTable] };
  const occurrence = { id: "shared-open-slot" };
  const saved = { ...createStructuredPlannerState(), selections: { [occurrence.id]: [course.code] } };
  const options = { atlas: prerequisiteAtlas, program: early, courses };
  const restored = pruneStructuredPlannerForRows(saved, structuredPlannerIdentitiesForRows([
    { ...published(direct.key), requirements: [{ occurrence, definition }] },
  ], saved, () => options));
  assert.deepEqual(restored.selections, {});
  assert.equal(requirementProgress(definition, occurrence.id, saved, { ...options, slotContext: directSlot }).count, 0);
  assert.deepEqual(activePlannedCourseOccurrences(definition, occurrence.id, saved, { ...options, slotContext: directSlot }), []);
  assert.equal(requirementProgress(definition, occurrence.id, saved, { ...options, slotContext: regularSlot }).count, 1);
  assert.equal(updateRequirementSelection(restored, occurrence.id, course.code, 2, []), restored);
  const required = { type: "course_reference", course_code: course.code };
  const rows = [{ ...published(regular.key), requirements: [{ occurrence, definition },
    { occurrence: { id: "new-required-course" }, definition: required }] }];
  const identities = structuredPlannerIdentitiesForRows(rows, saved, () => options);
  assert.ok(identities.selectionIds.get(occurrence.id).allowedCodes.has(course.code));
  assert.deepEqual(pruneStructuredPlannerForRows(saved, identities).selections, {});
});

test("Health Services Management exclusions are scoped to the official Business Management major", () => {
  const health = openResults("business-management", { pathKey: "health-services-management-major" });
  const other = openResults("business-management", { pathKey: "undeclared-first-year-studies-only" });
  assert.equal(electiveOutcome(health, "HSM 407"), "ineligible");
  assert.equal(electiveOutcome(other, "HSM 407"), "eligible");
  assert.equal(health.restrictions.find(({ path_key }) => path_key)?.official_heading, "Business Management - Health Services Management Major");
});

test("Interior Design shows both BFA routes with the published 28 course codes and cohort-specific choices", () => {
  const fixed = [
    ["CSE 100", "IDN 101", "IDN 102", "IDN 103", "IDN 105"],
    ["IDN 201", "IDN 202", "IDN 203", "IDN 204"],
    ["IDN 301", "IDN 303", "IDN 304", "IDN 305"],
    ["CSE 201", "IDN 401", "IDN 403", "IDN 405"], [], [], ["IDN 701"], [],
  ];
  const studios = [["IDN 901", "IDN 911"], ["IDN 902", "IDN 912"], ["IDN 903", "IDN 913"], ["IDN 904", "IDN 914"]];
  for (const route of ["bfa", "bfa-co-op"]) for (const cohort of ["fall-2024", "fall-2025-after"]) {
    const rows = curriculumRows("interior-design", `${route}-${cohort}`);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(rows.map(requiredCurriculumCodes), fixed);
    const revised = cohort === "fall-2025-after";
    const courseChoices = rows.slice(4).map((row) => curriculumChoices(row)
      .filter(({ children }) => children.every(({ type }) => type === "course_reference"))
      .map(({ children, selection }) => {
        assert.deepEqual([selection.minimum, selection.maximum], [1, 1]);
        return children.map(({ course_code }) => course_code);
      }));
    assert.deepEqual(courseChoices, [[studios[0], ...(revised ? [["CSE 300", "CSE 310"]] : [])], [studios[1]], [studios[2]], [studios[3]]]);
    const core = [calendarSource + "programs/fcad/interior/table_i/", 1, 1];
    const lower = [calendarSource + "liberal-studies/table_a/", 1, 1];
    const upper = [calendarSource + "liberal-studies/table_b/", 1, 1];
    const open = [calendarSource + "open-electives/", 1, 1];
    assert.deepEqual(rows.map(tableChoices), [[], [lower], [lower], [lower], [...(revised ? [] : [core]), open, upper],
      [core, open, upper], [core, open], [core, open, upper]]);
    assert.match(JSON.stringify(rows[7].requirements), /Students must complete at least one .*IDN 911.*IDN 914/);
    if (route === "bfa-co-op") assert.match(rows[0].placement.curriculum_notes.join(" "), /WKT 170.*WKT 470.*at least three/);
  }
  const historical = curriculumRows("interior-design", "bid-teach-out");
  assert.deepEqual(termNumbers(historical), ["7th & 8th Semester"]);
  assert.deepEqual(requiredCurriculumCodes(historical[0]), ["IRN 701", "IRN 801", "IRP 701"]);
});

test("Nursing Advanced Entry ends in Semester 5 with NAE 501 and departmental consent", async () => {
  const rows = curriculumRows("nursing-advanced-entry-program", "full-time-advanced-entry-program");
  assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5]);
  assert.deepEqual(requiredCurriculumCodes(rows[4]), ["NAE 501"]);
  const { courses } = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const course = courses.find(({ code }) => code === "NAE 501");
  assert.equal(course.source, calendarSource + "courses/nursing/NAE/501/");
  assert.deepEqual(course.prerequisites, []);
  assert.deepEqual(course.restrictions, ["Departmental consent required"]);
});

test("Midwifery restores the seasonal clinical term in each applicable route", () => {
  for (const path of ["full-time-fall-2023-after", "part-time-first-year"]) {
    const rows = curriculumRows("midwifery", path);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(rows.slice(6).map(requiredCurriculumCodes), [["MWF 320"], ["MWF 420"], ["MWF 410"]]);
    assert.deepEqual(rows[6].placement.curriculum_notes, ["Offered in Spring/Summer Term Only"]);
  }
  const historical = curriculumRows("midwifery", "full-time-fall-2022-before");
  assert.deepEqual(termNumbers(historical), [8, 9]);
  assert.deepEqual(historical.map(requiredCurriculumCodes), [["MWF 420"], ["MWF 410"]]);
  const postBacc = curriculumRows("midwifery", "post-baccalaureate-fall-2024-after");
  assert.deepEqual(termNumbers(postBacc), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(requiredCurriculumCodes(postBacc[2]), ["MWF 320"]);
  assert.deepEqual(postBacc[2].placement.curriculum_notes, ["Offered in Spring/Summer Term Only"]);
  assert.deepEqual(requiredCurriculumCodes(postBacc[5]), ["MWF 41A/B"]);
});

test("Mathematics Semester 6 is winter-only and uses each option's exact course and tables", () => {
  const table = (suffix) => calendarSource + `programs/science/mathematics/math_table_${suffix}/`;
  const upper = [calendarSource + "liberal-studies/table_b/", 1, 1];
  for (const [path, choices] of [
    ["regular-full-time-four-year-program-and-five-year-co-op-program", [[table("i"), 2, 2], [calendarSource + "open-electives/", 1, 1], upper]],
    ["computer-science-option-full-time-four-year-program-and-five-year-co-op-program", [[table("i"), 1, 1], [table("ii"), 2, 2], upper]],
    ["economics-option-full-time-four-year-program-and-five-year-co-op-program", [[table("i"), 1, 1], [table("iii"), 2, 2], upper]],
  ]) {
    const rows = curriculumRows("mathematics-and-its-applications", path);
    assert.deepEqual(termNumbers(rows), [1, 2, "3rd & 4th Semester", 5, 6, "7th & 8th Semester"]);
    assert.ok(!requiredCurriculumCodes(termRow(rows, 5)).includes("MTH 617"));
    const winter = termRow(rows, 6);
    assert.deepEqual(requiredCurriculumCodes(winter), ["MTH 617"]);
    assert.deepEqual(winter.placement.curriculum_notes, ["Offered in Winter Term Only"]);
    assert.deepEqual(tableChoices(winter), choices);
  }
});

test("Finance requires AFA 350 in the grouped second year while Accounting co-op has a separate Semester 4", () => {
  const common = ["AFA 200", "AFF 310", "AFF 420", "ECN 104", "ECN 204", "LAW 122", "MKT 100"];
  for (const path of ["finance-major--full-time-four-year-program", "finance-major--full-time-five-year-co-op-program", "accounting-major--full-time-four-year-program"]) {
    const rows = curriculumRows("accounting-and-finance", path);
    assert.ok(!termNumbers(rows).includes(4));
    const secondYear = termRow(rows, "3rd & 4th Semester");
    assert.deepEqual(requiredCurriculumCodes(secondYear), [...common, path.startsWith("finance") ? "AFA 350" : "AFA 300"]);
    assert.deepEqual(tableChoices(secondYear), [[calendarSource + "liberal-studies/table_a/", 1, 1], [calendarSource + "open-electives/", 1, 1]]);
  }
  const rows = curriculumRows("accounting-and-finance", "accounting-major--full-time-five-year-co-op-program");
  assert.deepEqual(requiredCurriculumCodes(termRow(rows, 3)), ["AFA 200", "AFF 310", "ECN 104", "LAW 122"]);
  const fourth = termRow(rows, 4);
  assert.deepEqual(requiredCurriculumCodes(fourth), ["AFA 300", "AFF 420", "ECN 204", "MKT 100"]);
  assert.deepEqual(fourth.placement.curriculum_notes, ["Offered in Spring/Summer"]);
});

test("Politics and Governance co-op assigns SSH 301 only in the published Fall 2024 cohort", () => {
  for (const [path, course] of [["politics-co-op-fall-2024", "SSH 301"], ["politics-co-op-fall-2025-after", "POG 231"]]) {
    const rows = curriculumRows("politics-and-governance", path);
    assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", 3, 4, "5th & 6th Semester", "7th & 8th Semester"]);
    for (const index of [0, 3, 4]) assert.ok(tableChoices(rows[index]).some(([url, min, max]) =>
      url === calendarSource + "open-electives/" && min === 2 && max === 2));
    assert.deepEqual(requiredCurriculumCodes(termRow(rows, 3)), ["POG 230", "SSH 104"]);
    const fourth = termRow(rows, 4);
    assert.deepEqual(requiredCurriculumCodes(fourth), ["POG 235", course]);
    assert.deepEqual(tableChoices(fourth), [[calendarSource + "liberal-studies/table_a/", 1, 1],
      [calendarSource + "programs/arts/politics/table_ii/", 2, 2]]);
  }
});

test("regular Mathematics Semester 5 accepts exactly two distinct official Open Electives", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "mathematics-and-its-applications");
  const rows = curriculumRows(program.id, "regular-full-time-four-year-program-and-five-year-co-op-program");
  const open = curriculumChoices(termRow(rows, 5)).find(({ children }) => children.some(({ table_url }) => table_url === calendarSource + "open-electives/"));
  assert.deepEqual([open.selection.minimum, open.selection.maximum], [2, 2]);
  for (const [term, count] of [["3rd & 4th Semester", 2], ["7th & 8th Semester", 5]]) {
    assert.deepEqual(tableChoices(termRow(rows, term)).find(([url]) => url === calendarSource + "open-electives/"),
      [calendarSource + "open-electives/", count, count]);
  }
  const allowed = selectableCandidates(open, { atlas: prerequisiteAtlas, program, courses: structuredCourses, courseMap: structuredCourseMap })
    .filter(({ selectable }) => selectable).map(({ code }) => code);
  const [first, second, third] = ["ACC 100", "FIN 300", "PSY 102"];
  assert.ok([first, second, third].every((code) => allowed.includes(code)));
  let plan = createStructuredPlannerState();
  for (const code of [first, second, third]) plan = updateRequirementSelection(plan, "semester-5-open", code, open.selection.maximum, allowed);
  assert.deepEqual(plan.selections["semester-5-open"], [first, second]);
  assert.equal(requirementProgress(open, "semester-5-open", plan).status, "complete");
  for (const path of ["computer-science-option", "economics-option"]) {
    const option = curriculumRows(program.id, `${path}-full-time-four-year-program-and-five-year-co-op-program`);
    assert.ok(!tableChoices(termRow(option, 5)).some(([url]) => url === calendarSource + "open-electives/"));
  }
});

test("the Mathematics Computer Science and Economics options allow four Open Electives across the grouped final year", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "mathematics-and-its-applications");
  for (const [option, table] of [["computer-science", "ii"], ["economics", "iii"]]) {
    const rows = curriculumRows(program.id, `${option}-option-full-time-four-year-program-and-five-year-co-op-program`);
    const finalYear = termRow(rows, "7th & 8th Semester");
    assert.deepEqual(requiredCurriculumCodes(finalYear), ["MTH 640"]);
    assert.deepEqual(tableChoices(finalYear), [
      [calendarSource + "programs/science/mathematics/math_table_i/", 1, 1],
      [calendarSource + `programs/science/mathematics/math_table_${table}/`, 3, 3],
      [calendarSource + "open-electives/", 4, 4],
      [calendarSource + "liberal-studies/table_b/", 1, 1],
    ]);
    const open = curriculumChoices(finalYear).find(({ children }) => children[0].table_url === calendarSource + "open-electives/");
    const codes = selectableCandidates(open, { atlas: prerequisiteAtlas, courses: structuredCourses, courseMap: structuredCourseMap, program })
      .filter(({ selectable }) => selectable).map(({ code }) => code);
    const examples = ["ACC 100", "FIN 300", "GMS 200", "MKT 100", "PSY 102"];
    assert.ok(examples.every((code) => codes.includes(code)));
    let plan = createStructuredPlannerState();
    for (const code of examples) plan = updateRequirementSelection(plan, option, code, open.selection.maximum, codes);
    assert.deepEqual(plan.selections[option], examples.slice(0, 4));
    assert.equal(requirementProgress(open, option, plan).status, "complete");
  }
});

test("BTM first-year entry assembles the official regular, co-op and part-time cohort routes independently", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "business-technology-management");
  const first = [["BUS 221", "CMN 279", "GMS 200", "ITM 100", "ITM 107"], ["ECN 104", "ITM 207", "MHR 405", "QMS 210"]];
  const last = [["ITM 707", "ITM 750"], ["ITM 900"]];
  const oldSecond = [["ACC 100", "ITM 200", "ITM 301", "MKT 100"], ["ACC 406", "ITM 305", "ITM 500", "LAW 122"]];
  const newSecond = [["ACC 100", "ITM 301", "ITM 618", "MKT 100"], ["ACC 406", "ITM 210", "ITM 305", "LAW 122"]];
  const oldThird = [["FIN 300", "ITM 415", "ITM 618"], ["ECN 204", "ITM 706", "ITM 820"]];
  const newThird = [["FIN 300", "ITM 415", "ITM 500"], ["ECN 204", "ITM 706"]];
  const open = [calendarSource + "open-electives/", 2, 2];
  const core = (count) => [calendarSource + "programs/trsm/business_tech/table_i/", count, count];
  const retired = structuredPathOptions(program);
  for (const [key, second, third, seasonal] of [
    ["full-time-four-year-program--fall-2025-before", oldSecond, oldThird, false],
    ["full-time-four-year-program--fall-2026-after", newSecond, newThird, false],
    ["full-time-five-year-co-op-program--fall-2025-before", oldSecond, [oldThird[1], ["FIN 300", "ITM 618", "ITM 415"]], true],
    ["full-time-five-year-co-op-program--fall-2026-after", newSecond, [...newThird].reverse(), true],
    ["part-time-first-year-entry-program--fall-2025", oldSecond, oldThird, false],
    ["part-time-first-year-entry-program--fall-2026-specific", newSecond, newThird, false],
  ]) {
    const rows = curriculumRows(program.id, key);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8], key);
    assert.deepEqual(rows.map(requiredCurriculumCodes), [...first, ...second, ...third, ...last], key);
    assert.equal(rows[4].placement.curriculum_notes?.includes("Offered in Winter Only") ?? false, seasonal, key);
    assert.equal(rows[5].placement.curriculum_notes?.includes("Offered in Fall Only") ?? false, seasonal, key);
    assert.ok(tableChoices(rows[4]).some(([url, minimum]) => url === core(1)[0] && minimum === (seasonal && second === newSecond ? 2 : 1))
      || key === "part-time-first-year-entry-program--fall-2025", key);
    if (key === "part-time-first-year-entry-program--fall-2025") {
      assert.ok(rows.every(({ placement }) => placement.source_url.endsWith("/2025-2026/programs/trsm/business_tech/")));
      assert.ok(curriculumChoices(rows[7]).some(({ selection, children: [child] }) =>
        selection.maximum === 2 && child.provenance.source_url === "https://www.torontomu.ca/calendar/2025-2026/open-electives/"));
    } else {
      for (const row of rows.slice(6)) assert.ok(tableChoices(row).some((choice) => JSON.stringify(choice) === JSON.stringify(open)), key);
    }
    if (seasonal && second === oldSecond) {
      assert.match(JSON.stringify(rows[4].requirements), /ITM 415 and ITM 706 will be timetabled in either 5th or 6th semester/);
    }
  }
  for (const key of ["full-time-four-year-program", "full-time-five-year-co-op-program", "part-time-first-year-entry-program"]) {
    assert.deepEqual(termNumbers(curriculumRows(program.id, key)), [1, 2, 7, 8]);
    assert.deepEqual(retired.find((path) => path.key === key).missingTerms, [3, 4, 5, 6]);
  }
});

test("BTM degree completion uses a separate four-term map and the correct archived first year", () => {
  const program = prerequisiteAtlas.programs.find(({ id }) => id === "business-technology-management");
  for (const [key, oldYear] of [
    ["full-time-degree-completion--fall-2024", "2024-2025"],
    ["full-time-degree-completion--fall-2025", "2025-2026"],
    ["full-time-degree-completion--fall-2026-after", null],
    ["part-time-degree-completion--fall-2026-specific", null],
  ]) {
    const rows = curriculumRows(program.id, key);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4], key);
    assert.deepEqual(rows.map(requiredCurriculumCodes), [
      ["BUS 221", "ITM 107", "ITM 207", "ITM 301", "ITM 305"],
      oldYear ? ["ITM 200", "ITM 415", "ITM 500", "ITM 820"] : ["ITM 210", "ITM 415", "ITM 500", "ITM 618"],
      [...(oldYear ? ["ITM 618"] : []), "ITM 706", "ITM 707", "ITM 750"],
      ["ITM 900"],
    ], key);
    if (oldYear) assert.match(rows[1].placement.source_url, new RegExp(oldYear));
    assert.deepEqual(tableChoices(rows[3]).at(-1), [calendarSource + "programs/trsm/business_tech/table_i/", 3, 3]);
  }
});

test("BTM degree completion keeps the official general routes from Fall 2010 through Fall 2023", () => {
  const id = "business-technology-management";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  const path = (year) => `full-time-degree-completion--fall-${year}`;
  for (let year = 2010; year <= 2023; year += 1) {
    const key = path(year);
    assert.deepEqual(termNumbers(curriculumRows(id, key)), [1, 2, 3, 4], key);
    assert.deepEqual(structuredPathOptions(program).find((entry) => entry.key === key)?.missingTerms, [], key);
  }
  const [oldFirst, oldSecond, , oldFourth] = curriculumRows(id, path(2013));
  assert.match(oldFirst.placement.source_url, /2013-2014\/pg2316\.html$/);
  assert.match(JSON.stringify(oldFirst.requirements), /ITM 501.*ITM 505/);
  assert.match(JSON.stringify(oldSecond.requirements), /ITM 407/);
  assert.match(JSON.stringify(oldFourth.requirements), /ITM 601.*ITM 800/);
  assert.ok(curriculumChoices(oldFourth).some(({ children: [source] }) => source.provenance.source_url.endsWith("/2014-2015/pg2320.html")));
  const [revisedFirst, revisedSecond, revisedThird, revisedFourth] = curriculumRows(id, path(2014));
  assert.deepEqual(requiredCurriculumCodes(revisedFirst), ["ITM 107", "ITM 207", "ITM 301", "SSH 105"]);
  assert.deepEqual(requiredCurriculumCodes(revisedSecond), ["ITM 305", "ITM 410", "ITM 500"]);
  assert.deepEqual(requiredCurriculumCodes(revisedThird), ["ITM 707", "ITM 706", "ITM 750"]);
  assert.match(JSON.stringify(revisedFourth.requirements), /ITM 90A\/B is a two-term course/);
  const [year2022, year2023] = [2022, 2023].map((year) => curriculumRows(id, path(year)));
  assert.deepEqual(requiredCurriculumCodes(year2022[1]), ["ITM 200", "ITM 301", "ITM 500", "ITM 706"]);
  assert.deepEqual(requiredCurriculumCodes(year2023[1]), ["ITM 200", "ITM 415", "ITM 500", "ITM 820"]);
  assert.deepEqual(year2022.slice(2).map(requiredCurriculumCodes), [["ITM 618", "ITM 707", "ITM 750", "ITM 820"], ["ITM 900"]]);
  assert.deepEqual(year2023.slice(2).map(requiredCurriculumCodes), [["ITM 618", "ITM 706", "ITM 707", "ITM 750"], ["ITM 900"]]);
  for (const [rows, count, year] of [[year2022, 2, "2023-2024"], [year2023, 3, "2024-2025"]]) {
    const choice = curriculumChoices(rows[3]).find(({ children: [source] }) => source.provenance.source_url.endsWith("/business_tech/table_i/"));
    assert.equal(choice.selection.maximum, count);
    assert.match(choice.children[0].provenance.source_url, new RegExp(year));
    assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  }
});

test("Chemical Engineering joins the academic terms and keeps the cohort work schedule separate", () => {
  const id = "chemical-engineering-co-operative-program";
  const path = "full-time-five-year-co-op-program";
  const rows = curriculumRows(id, path + "--fall-2022-after");
  assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(rows.map(({ placement }) => placement.academic_year), [1, 1, 2, 2, 3, 3, 5, 5]);
  assert.deepEqual(rows.slice(4).map(requiredCurriculumCodes), [
    ["CHE 307", "CHE 308", "CHE 318", "CHE 331", "CHE 338"],
    ["CHE 309", "CHE 312", "CHE 315", "CHE 319", "CHE 617"],
    ["CHE 44A/B", "CHE 413", "CHE 415", "CHE 430"],
    ["CEN 800", "CHE 44A/B"],
  ]);
  const table = calendarSource + "programs/feas/chemical/table_i/";
  for (const [index, count] of [[5, 1], [6, 2], [7, 2]]) assert.ok(tableChoices(rows[index]).some(([url, min, max]) => url === table && min === count && max === count));
  assert.match(rows[5].placement.curriculum_notes.join(" "), /Winter.*WKT 500.*WKT 501 \(Fall\).*WKT 601 \(Winter\).*WKT 602 \(Spring\/Summer\).*three/);
  const older = curriculumRows(id, path);
  assert.deepEqual(termNumbers(older), [5, 6, 7, 8]);
  assert.deepEqual(older.map(({ placement }) => placement.academic_year), [3, 4, 5, 5]);
  assert.equal(requiredCurriculumCodes(older[0]).includes("CHE 309"), true);
  assert.equal(requiredCurriculumCodes(older[1]).includes("CHE 318"), true);
  assert.ok(curriculumChoices(older[3]).some(({ selection, children: [rules] }) =>
    selection.minimum === 3 && rules.provenance.source_url.endsWith("/2025-2026/programs/feas/chemical/table_i/")));
  assert.equal(rows.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT ")), false);
});

test("part-time Child and Youth Care degree completion starts its own four-semester curriculum", () => {
  const id = "child-and-youth-care";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  const [path, ...fragments] = structuredPathOptions(program).filter(({ key }) =>
    key.startsWith("part-time-two-year-degree-completion-"));
  assert.equal(fragments.length, 0);
  const rows = curriculumRows(id, path.key);
  assert.deepEqual(termNumbers(rows), [1, 2, 3, 4]);
  assert.deepEqual(rows.map(requiredCurriculumCodes), [["CYC 409", "CYC 602", "CYC 900"], ["CYC 410", "CYC 604"], ["CYC 610"], []]);
  const internshipNotes = rows[1].requirements.filter(({ definition }) => /CYC 60A\/B.*CYC 608/.test(definition.raw_text));
  assert.equal(internshipNotes.length, 1);
  assert.equal(internshipNotes[0].definition.type, "informational");
  for (const [index, independentStudy] of [[2, "CYC 830"], [3, "CYC 840"]]) {
    const [group] = curriculumChoices(rows[index]);
    assert.equal(group.selection.maximum, 1);
    assert.deepEqual(group.children.map(({ course_code }) => course_code), ["CYC 60A/B", independentStudy]);
  }
  assert.deepEqual(tableChoices(rows[2]), [[calendarSource + "open-electives/", 2, 2]]);
  assert.deepEqual(tableChoices(rows[3]), [[calendarSource + "open-electives/", 1, 1]]);
  for (const [index, count] of [1, 1, 1, 3].entries()) assert.ok(curriculumChoices(rows[index]).some(({ selection, children: [rules] }) =>
    selection.minimum === count && rules.provenance.source_url.endsWith("/child_youth/table_ii/") && /Fall 2026-and-after/.test(rules.diagnostic)));
});

test("Computer Engineering keeps both third-year routes and the two calendar transitions distinct", () => {
  const id = "computer-engineering";
  const regular = "full-time-four-year-program-and-five-year-co-op-program";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  assert.equal(structuredPathOptions(program).length, 6);
  for (const software of [false, true]) {
    const path = software ? "software-engineering-option-" + regular : regular;
    for (const [suffix, revisedMath, coOpTeachout] of [
      ["--fall-2023-after", true, false], ["--fall-2023", false, false], ["--fall-2022-before", false, true],
    ]) {
      const rows = curriculumRows(id, path + suffix);
      assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
      assert.deepEqual(requiredCurriculumCodes(rows[2]), ["COE 318", "COE 328", "ELE 302", revisedMath ? "MTH 425" : "MTH 312", "PCS 224"]);
      assert.deepEqual(requiredCurriculumCodes(rows[4]), [software ? "CPS 510" : "COE 501", "COE 538", "ELE 532", "MEC 511", "MTH 514"]);
      assert.deepEqual(requiredCurriculumCodes(rows[5]), software
        ? ["COE 608", "COE 628", "CPS 688", "COE 691", "COE 692"] : ["COE 608", "COE 628", "ELE 632"]);
      assert.deepEqual(requiredCurriculumCodes(rows[6]), software
        ? ["COE 70A/B", "COE 768", "CPS 714"] : coOpTeachout ? ["COE 70A/B", "COE 758", "COE 768"] : ["COE 70A/B"]);
      assert.deepEqual(requiredCurriculumCodes(rows[7]), ["CEN 800", "COE 70A/B", ...(software && coOpTeachout ? ["COE 891", "COE 892"] : [])]);
      const core = rows.slice(6).map((row) => curriculumChoices(row).find(({ children: [rules] }) => rules?.provenance.source_url.includes("/computer_eng/table_")));
      assert.deepEqual(core.map(({ selection, children: [rules] }) => [selection.maximum, rules.provenance.source_url.split("/").at(-2)]),
        software ? [[2, "table_iii"], [coOpTeachout ? 2 : 4, "table_iv"]] : [[coOpTeachout ? 2 : 4, "table_i"], [4, "table_ii"]]);
      assert.ok(core.every((choice) => !selectableCandidates(choice, { atlas: prerequisiteAtlas, courses: structuredCourses }).length));
    }
  }
});

test("Creative Industries preserves cohort-specific first years, grouped upper periods and module requirements", () => {
  const id = "creative-industries";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  const paths = structuredPathOptions(program);
  assert.equal(paths.length, 3);
  for (const path of paths) {
    const rows = curriculumRows(id, path.key);
    assert.deepEqual(termNumbers(rows), [1, 2, "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
    assert.deepEqual(path.missingTerms, []);
    assert.ok(tableChoices(rows[4]).some(([url, count]) => url.endsWith("/open-electives/") && count === 3));
    if (path.label.includes("Fall 2025")) {
      assert.deepEqual(requiredCurriculumCodes(rows[0]), ["BSM 100", "CRI 100", "PLX 111", "CSE 100"]);
      assert.deepEqual(requiredCurriculumCodes(rows[2]), ["BSM 600", "CRI 300", "CSE 200", "MKT 100"]);
      const courseChoice = curriculumChoices(rows[3]).find(({ children }) => children.some(({ course_code }) => course_code === "CSE 310"));
      assert.deepEqual(courseChoice.children.map(({ course_code }) => course_code), ["CSE 300", "CSE 310"]);
      assert.match(JSON.stringify(rows[3].requirements), /CSE 310 is unavailable.*Table I/);
    } else {
      assert.deepEqual(requiredCurriculumCodes(rows[0]), ["CRI 100", "BSM 100", "PLX 111"]);
      assert.ok(curriculumChoices(rows[0]).some(({ children: [rules] }) => rules.provenance.source_url.endsWith("/creative_industries/table_ii/")));
      assert.ok(rows[2].requirements.some(({ definition }) => definition.referenced_course_codes?.includes("CRI 400")));
    }
  }
});

test("the Criminology and Politics and Governance double major keeps its own paired curriculum", () => {
  const id = "criminology-and-politics-and-governance-double-major";
  const current = curriculumRows(id, "full-time-four-year-program--fall-2025-after");
  const older = curriculumRows(id, "full-time-four-year-program--fall-2024");
  assert.deepEqual(termNumbers(current), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(termNumbers(older), termNumbers(current).slice(1));
  assert.deepEqual(requiredCurriculumCodes(older[0]), ["CRM 400", "SSH 301"]);
  for (const [row, year] of [[current[1], "2026-2027"], [older[0], "2025-2026"]]) {
    const pair = row.requirements.map(({ definition }) => definition).find((definition) =>
      definition.type === "any_of" && definition.children[0].children[0].course_code === "CRM 204");
    assert.deepEqual(pair.children.map(({ children: [course, choice] }) => [
      course.course_code, choice.selection.minimum, choice.children[0].provenance.calendar_year, choice.children[0].provenance.source_url.split("/").at(-3),
    ]), [["CRM 204", 1, year, "criminology_politics_governance"], ["POG 230", 1, year, "criminology_politics_governance"]]);
    assert.match(pair.children[0].children[1].children[0].diagnostic, /Politics and Governance section/);
    assert.match(pair.children[1].children[1].children[0].diagnostic, /Criminology section/);
  }
  assert.ok(curriculumChoices(current[1]).some(({ children }) => children.map(({ course_code }) => course_code).join() === "SSH 301,POG 231"));
  assert.deepEqual(curriculumChoices(current[3]).filter(({ raw_text }) => raw_text.includes("Table II")).map(({ selection }) => selection.maximum), [4, 3]);
});

test("Criminology co-op keeps the real academic rows apart from work terms", () => {
  const id = "criminology";
  const regular = curriculumRows(id, "full-time-four-year-program");
  const coOp = curriculumRows(id, "full-time-five-year-co-op-program--fall-2025-after");
  assert.deepEqual(termNumbers(regular), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(termNumbers(coOp), [1, 2, 3, 4, "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(coOp.map(({ placement }) => placement.academic_year), [1, 1, 2, 3, 4, 5]);
  assert.deepEqual(coOp.map(requiredCurriculumCodes), [["CRM 100", "SSH 105"], ["CRM 102", "SSH 205"], ["CRM 204", "CRM 400"], ["SSH 301"], ["CRM 322"], ["CRM 406"]]);
  assert.match(coOp[2].placement.curriculum_notes.join(" "), /Fall 2026.*WKT 150.*SSH 104/);
  assert.match(coOp[3].placement.curriculum_notes.join(" "), /Winter 2028.*WKT 250.*WKT 350/);
  assert.deepEqual(tableChoices(coOp[5]).map(([url, count]) => [url.split("/").at(-2), count]), [["table_b", 2], ["table_ii", 5], ["open-electives", 2]]);
});

test("Economics and Finance uses the matching first year, route-specific choices and published co-op sequence", () => {
  const id = "economics-and-finance";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  for (const path of structuredPathOptions(program).slice(0, 4)) {
    const rows = curriculumRows(id, path.key);
    assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", 3, 4, 5, 6, 7, 8]);
    const coOp = path.label.includes("co-op");
    const revised = path.label.includes("2026");
    const first = rows[0].requirements.flatMap(({ definition }) => definition.course_code
      ? [definition.course_code] : definition.referenced_course_codes ?? []);
    assert.deepEqual(first, [revised ? "ECN 104" : "ECN 101", "ECN 109", revised ? "ECN 204" : "ECN 201", "SSH 105", "SSH 205"]);
    if (!revised) {
      assert.match(rows[0].placement.source_url, /2025-2026/);
      assert.deepEqual(curriculumChoices(rows[0]).map(({ selection }) => selection.maximum), [4, 1]);
    }
    assert.deepEqual(tableChoices(rows[1]).find(([url]) => url.endsWith("/open-electives/")).slice(1), [2, 2]);
    assert.deepEqual(curriculumChoices(rows[5])[0].children.map(({ course_code }) => course_code),
      ["ECN 620", "ECN 723", "ECN 820", ...(coOp ? [] : ["ECN 910"])]);
    assert.equal(rows[6].placement.academic_year, coOp ? 5 : 4);
    if (coOp) {
      assert.match(rows[3].placement.curriculum_notes.join(" "), /SSH 104/);
      assert.match(rows[5].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
      assert.match(rows[6].placement.curriculum_notes.join(" "), /optional WKT 450/);
    }
  }
  const older = structuredPathOptions(program).find(({ label }) => label.endsWith("Fall 2024"));
  const olderRows = curriculumRows(id, older.key);
  assert.deepEqual(termNumbers(olderRows), [1, 2, 3, 4, 5, 6, "7th & 8th Semester"]);
  assert.equal(olderRows.flatMap(requiredCurriculumCodes).filter((code) => code === "ECN 189").length, 1);
  assert.match(olderRows[2].placement.curriculum_notes.join(" "), /lists ECN 189 in this semester/);
  assert.match(JSON.stringify(olderRows[4].requirements), /ECN 900 or WKT 77A\/B/);
  assert.ok(!requiredCurriculumCodes(olderRows[4]).includes("WKT 77A/B"));
});

test("English keeps regular and co-op placements separate and retains the earlier SSH 301 rule", () => {
  const regular = curriculumRows("english", "full-time-four-year-program--fall-2025-after");
  const coOp = curriculumRows("english", "full-time-five-year-co-op-program--fall-2025-after");
  assert.deepEqual(termNumbers(regular), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(regular.map(requiredCurriculumCodes), [["ENG 110", "ENG 208", "SSH 105", "SSH 205"], ["ENG 810"], ["ENG 400"], ["ENG 910"]]);
  assert.deepEqual(termNumbers(coOp), ["1st & 2nd Semester", 3, 4, 5, 6, "7th & 8th Semester"]);
  assert.deepEqual(coOp.map(({ placement }) => placement.academic_year), [1, 2, 3, 4, 4, 5]);
  assert.deepEqual(coOp.map(requiredCurriculumCodes), [["ENG 110", "ENG 208", "SSH 105", "SSH 205"], ["ENG 810"], [], ["ENG 400"], [], ["ENG 910"]]);
  assert.match(coOp[1].placement.curriculum_notes.join(" "), /SSH 104.*WKT 150/);
  assert.match(coOp[2].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
  const table = calendarSource + "programs/arts/english/table_ii/";
  assert.deepEqual(tableChoices(coOp[2]).find(([url]) => url === table), [table, 3, 3]);
  assert.ok(curriculumChoices(coOp[2]).some(({ selection, children }) =>
    selection.maximum === 1 && children.some(({ course_code }) => course_code === "ENG 390")));
  for (const final of [regular[3], coOp[5]]) {
    assert.deepEqual(tableChoices(final).map(([url, n]) => [url.split("/").at(-2), n]), [["table_b", 2], ["table_ii", 5], ["open-electives", 2]]);
  }
  const olderRegular = curriculumRows("english", "full-time-four-year-program--fall-2024");
  const olderCoOp = curriculumRows("english", "full-time-five-year-co-op-program--fall-2024");
  for (const older of [olderRegular, olderCoOp]) {
    assert.deepEqual(requiredCurriculumCodes(older[0]), ["SSH 205", "ENG 110"]);
    assert.deepEqual(requiredCurriculumCodes(older[1]), ["ENG 208"]);
    assert.match(older[1].placement.curriculum_notes.join(" "), /Critical Thinking.*SSH 105/);
    assert.deepEqual(requiredCurriculumCodes(older[2]), ["ENG 810", "SSH 301"]);
    assert.match(older[2].placement.source_url, /2025-2026\/programs\/arts\/english\//);
    assert.ok(curriculumChoices(older[0]).every((choice) => !selectableCandidates(choice, { atlas: prerequisiteAtlas, courses: structuredCourses }).length));
  }
});

test("Geographic Analysis restores the published methods, capstone and seasonal co-op terms", () => {
  const id = "geographic-analysis";
  const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
  const methods = ["GEO 521", "GEO 541", "GEO 542", "GEO 561", "GEO 641", "GEO 642", "GEO 643", "GEO 644"];
  for (const path of structuredPathOptions(program)) {
    const rows = curriculumRows(id, path.key);
    const coOp = path.label.includes("co-op");
    const old = path.label.endsWith("Fall 2023 and earlier");
    assert.deepEqual(termNumbers(rows), coOp
      ? (path.label.endsWith("Fall 2024") ? ["1st & 2nd Semester", 3, 4, 5, 6, "7th & 8th Semester"]
        : ["1st & 2nd Semester", "3rd & 4th Semester", 5, 6, "7th & 8th Semester"])
      : [...(old ? [] : ["3rd & 4th Semester"]), "5th & 6th Semester", "7th & 8th Semester"]);
    for (const row of coOp ? rows.slice(-3, -1) : rows.slice(-2, -1)) {
      const group = curriculumChoices(row).find(({ raw_text }) => raw_text.includes("Methods and Techniques"));
      assert.deepEqual(group.children.map(({ course_code }) => course_code), methods);
      assert.equal(group.selection.maximum, coOp ? 1 : 2);
      assert.equal(tableChoices(row).find(([url]) => url.endsWith("/geographic/table_ii/"))[1], coOp ? 2 : 4);
    }
    const final = rows.at(-1);
    assert.deepEqual(requiredCurriculumCodes(final), coOp ? [] : ["GEO 771"]);
    const capstone = curriculumChoices(final).find(({ raw_text }) => raw_text.includes("Capstone"));
    assert.deepEqual(capstone.children.map(({ course_code }) => course_code), ["GEO 772", "GEO 871", "GEO 873"]);
    assert.equal(capstone.selection.maximum, old ? 2 : 1);
    assert.equal(tableChoices(final).find(([url]) => url.endsWith("/open-electives/"))[1], old ? 2 : 3);
    if (coOp) {
      assert.deepEqual(rows.slice(-3).map(({ placement }) => placement.academic_year), [3, 4, 5]);
      assert.match(rows.at(-2).placement.curriculum_notes.join(" "), /WKT 350.*WKT 450/);
    }
  }
});

test("History and Politics and Governance double major preserves its own choices and distinct table sections", () => {
  const id = "history-and-politics-and-governance-double-major";
  const rows = curriculumRows(id, "full-time-four-year-program--fall-2025-after");
  const older = curriculumRows(id, "full-time-four-year-program--fall-2024");
  assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(termNumbers(older), termNumbers(rows).slice(1));
  assert.deepEqual(requiredCurriculumCodes(rows[1]), ["HIS 401", "POG 230"]);
  assert.deepEqual(requiredCurriculumCodes(older[0]), ["HIS 401", "POG 230", "SSH 301"]);
  const methods = curriculumChoices(rows[1]).find(({ children }) => children[0]?.course_code === "SSH 301");
  assert.deepEqual(methods.children.map(({ course_code }) => course_code), ["SSH 301", "POG 231"]);
  for (const [row, groups] of [[rows[0], [[1, "Humanities"], [1, "Social Sciences"]]], [rows[2], [[2, "History"], [4, "Politics and Governance"]]], [rows[3], [[4, "Politics and Governance"], [3, "History"]]]]) {
    const table = row === rows[0] ? "table_i" : "table_ii";
    const subgroupChoices = curriculumChoices(row).filter(({ children: [rules] }) => rules.provenance.source_url.endsWith(`/history_politics_governance/${table}/`));
    assert.deepEqual(subgroupChoices.map(({ selection, raw_text }) => [selection.maximum, raw_text.match(/\((History|Politics and Governance|Humanities|Social Sciences)\)/)[1]]), groups);
    assert.ok(subgroupChoices.every((node) => !selectableCandidates(node, { atlas: prerequisiteAtlas, courses: structuredCourses }).length));
  }
  const senior = curriculumChoices(rows[3]).find(({ children }) => children[0]?.course_code === "HIS 902");
  assert.equal(senior.selection.maximum, 1);
  assert.equal(senior.children.length, 9);
});

test("Politics and Governance and Sociology uses its own paired methods and archived cohort requirements", () => {
  const id = "politics-and-governance-and-sociology-double-major";
  const tableBase = (year) => `https://www.torontomu.ca/calendar/${year}/programs/arts/politics_gov_sociology/`;
  const paths = [
    ["full-time-four-year-program", "2026-2027", "2026-2027"],
    ["pog-soc-fall-2024", "2024-2025", "2025-2026"],
    ["pog-soc-fall-2023", "2023-2024", "2024-2025"],
  ];
  for (const [key, firstYear, secondYear] of paths) {
    const rows = curriculumRows(id, key);
    const earlier = key !== "full-time-four-year-program";
    assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
    assert.deepEqual(requiredCurriculumCodes(rows[0]), ["POG 100", "POG 110", "SOC 105", "SOC 107", "SSH 105", "SSH 205"]);
    assert.deepEqual(requiredCurriculumCodes(rows[1]), earlier ? ["SOC 470", "SOC 473", "SSH 301"] : ["SOC 470", "SOC 473"]);
    const choices = curriculumChoices(rows[1]);
    const methods = choices.find(({ children }) => children[0]?.course_code === "SSH 301");
    assert.deepEqual(methods?.children.map(({ course_code }) => course_code), earlier ? undefined : ["SSH 301", "POG 231"]);
    const [humanities, open] = curriculumChoices(rows[0]);
    assert.match(humanities.raw_text, /Humanities/);
    assert.equal(humanities.children[0].provenance.source_url, tableBase(firstYear) + "table_i/");
    assert.deepEqual([humanities.selection.maximum, open.selection.maximum], [2, 2]);
    assert.equal(selectableCandidates(humanities, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }).length, 0);
    const pairs = rows[1].requirements.find(({ definition }) => definition.type === "any_of").definition;
    assert.equal(pairs.children.length, 2);
    for (const [bundle, code, group] of [[pairs.children[0], "POG 230", "Sociology"], [pairs.children[1], "SOC 411", "Politics and Governance"]]) {
      const [fixed, option] = bundle.children;
      assert.equal(fixed.course_code, code);
      assert.equal(option.selection.maximum, 1);
      assert.equal(option.children[0].provenance.source_url, tableBase(secondYear) + "table_ii/");
      assert.match(option.children[0].diagnostic, new RegExp(`Use the ${group} section`));
      assert.equal(selectableCandidates(option, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }).length, 0);
    }
    const mixed = choices.find(({ raw_text }) => /^CORE ELECTIVE\/OPEN ELECTIVE/.test(raw_text));
    assert.deepEqual(mixed.children[0].additional_sources, [`https://www.torontomu.ca/calendar/${secondYear}/open-electives/`]);
    assert.deepEqual(requiredCurriculumCodes(rows[3]), ["SOC 490", "SOC 427"]);
    const final = curriculumChoices(rows[3]);
    assert.deepEqual(final.map(({ selection }) => selection.maximum), [4, 2, 2]);
    assert.match(final[0].children[0].diagnostic, /at least eight POG.*three at the 400 level/);
  }
});

test("Professional Communication co-op preserves the Fall 2026 academic sequence and CMN 240 placement", () => {
  const stem = "-for-students-admitted-fall-2026-and-after--fall-2026-after";
  const id = "professional-communication";
  const regular = curriculumRows(id, "full-time-four-year-program" + stem);
  const coop = curriculumRows(id, "full-time-five-year-co-op-program" + stem);
  assert.deepEqual(termNumbers(coop), [1, 2, 3, 4, "5th & 6th Semester", 7, 8]);
  assert.deepEqual(coop.map(({ placement }) => placement.academic_year), [1, 1, 2, 3, 4, 5, 5]);
  assert.deepEqual(coop.map((row) => requiredCurriculumCodes(row).filter((code) => code !== "CMN 240")), regular.map(requiredCurriculumCodes));
  assert.deepEqual(requiredCurriculumCodes(coop[2]), ["CMN 448", "CSE 200", "FCD 800", "CMN 240"]);
  assert.deepEqual(requiredCurriculumCodes(coop[3]), ["CMN 211", "CMN 222", "CMN 316"]);
  assert.match(coop[2].placement.curriculum_notes.join(" "), /Fall 2027.*CMN 240.*departmental consent.*WKT 180/);
  assert.match(coop[3].placement.curriculum_notes.join(" "), /Winter 2029.*WKT 280.*WKT 380/);
  assert.ok(!coop.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT ")));
  assert.ok(coop[2].placement.archive_notes.some(({ url }) => url === calendarSource + "programs/fcad/procomm/table_i/"));
  for (const [index, count] of [[3, 1], [5, 2], [6, 2]]) {
    const core = curriculumChoices(coop[index]).find(({ raw_text }) => /^CORE ELECTIVE/.test(raw_text));
    assert.equal(core.selection.maximum, count);
    assert.equal(core.children[0].provenance.source_url, calendarSource + "programs/fcad/procomm/table_i/");
    assert.deepEqual(selectableCandidates(core, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  }
  assert.deepEqual(curriculumChoices(coop[4]).slice(0, 2).map(({ children }) => children.map(({ course_code }) => course_code)),
    [["CSE 300", "CSE 310"], ["CMN 406", "CMN 443", "CMN 472"]]);
  for (const [index, count] of [[0, 1], [3, 1], [4, 3], [5, 1], [6, 2]]) {
    assert.ok(tableChoices(coop[index]).some(([url, min, max]) => url === calendarSource + "open-electives/" && min === count && max === count));
  }
});

test("Psychology and Sociology co-op keep grouped final years and require SSH 104 ahead of the first placement", () => {
  for (const [id, third, fourth, last, coreCounts] of [
    ["psychology", ["PSY 124", "PSY 302", "SSH 301"], ["PSY 324", "PSY 411"], "PSY 731", [2, 3, 5]],
    ["sociology", ["SOC 427", "SOC 470", "SSH 301"], ["SOC 411", "SOC 473"], "SOC 490", [null, 2, 4]],
  ]) {
    const program = prerequisiteAtlas.programs.find((entry) => entry.id === id);
    const key = "full-time-five-year-co-op-program";
    const paths = structuredPathOptions(program);
    assert.equal(paths.length, 2);
    assert.equal(paths.find((path) => path.key === key).label, id === "psychology" ? "Full-time co-op · Fall 2025 and after" : "Full-time co-op");
    const rows = curriculumRows(id, key);
    assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", 3, 4, "5th & 6th Semester", "7th & 8th Semester"]);
    assert.deepEqual(rows.map(({ placement }) => placement.academic_year), [1, 2, 3, 4, 5]);
    assert.deepEqual(requiredCurriculumCodes(rows[1]), [...third, "SSH 104"]);
    assert.deepEqual(requiredCurriculumCodes(rows[2]), fourth);
    assert.deepEqual(requiredCurriculumCodes(rows[4]), [last]);
    assert.match(rows[1].placement.curriculum_notes.join(" "), /before the first placement \(WKT 150/);
    assert.match(rows[2].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
    assert.ok(!rows.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT")));
    assert.ok(!curriculumRows(id, "full-time-four-year-program").flatMap(requiredCurriculumCodes).includes("SSH 104"));
    const tableBase = calendarSource + `programs/arts/${id}/`;
    assert.ok(curriculumChoices(rows[0]).some(({ selection, children: [source] }) => selection.maximum === 4 && source.provenance.source_url === tableBase + "table_i/"));
    for (const [offset, count] of coreCounts.entries()) {
      const table = curriculumChoices(rows[offset + 2]).find(({ children: [source] }) => source.provenance.source_url === tableBase + "table_ii/");
      if (count === null) assert.equal(table, undefined);
      else {
        assert.equal(table.selection.maximum, count);
        assert.deepEqual(selectableCandidates(table, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
      }
    }
    assert.deepEqual(tableChoices(rows[4]).filter(([url]) => url.endsWith("/open-electives/")), [[calendarSource + "open-electives/", 2, 2]]);
    if (id === "sociology") {
      assert.deepEqual(curriculumChoices(rows[2])[0].children.map(({ course_code }) => course_code), ["SOC 300", "SOC 420", "SOC 525", "SOC 608"]);
      assert.deepEqual(curriculumChoices(rows[4])[0].children.map(({ course_code }) => course_code), ["SOC 491", "SOC 492", "SOC 493", "SOC 494"]);
    }
  }
});

test("Public Health Fall 2026 routes join the shared first year and retain distinct regular and co-op placements", () => {
  const id = "public-health";
  const regular = curriculumRows(id, "full-time-four-year-program-for-students-admitted-fall-2026-and-after");
  const coOp = curriculumRows(id, "full-time-five-year-co-op-program-for-students-admitted-fall-2026-and-after");
  const officialTable = calendarSource + "programs/community/publichealth/pubhealth_core_tablei/";
  const open = calendarSource + "open-electives/";
  for (const [rows, isCoOp] of [[regular, false], [coOp, true]]) {
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(rows.map(({ placement }) => placement.academic_year), isCoOp ? [1, 1, 2, 2, 3, 4, 5, 5] : [1, 1, 2, 2, 3, 3, 4, 4]);
    assert.deepEqual(requiredCurriculumCodes(rows[0]), ["CHY 104", "ENH 121", "ENH 220", "POH 100", "POH 103"]);
    assert.deepEqual(requiredCurriculumCodes(rows[1]), ["CMN 100", "ENH 440", "OHS 322", "POH 201"]);
    assert.deepEqual(rows.slice(4, 6).map(requiredCurriculumCodes), isCoOp ? [["PUB 607"], ["ENH 522"]] : [["ENH 522"], ["PUB 607"]]);
    assert.deepEqual(rows.slice(4, 6).map((row) => tableChoices(row).filter(([url]) => url === open || url === officialTable)),
      (isCoOp ? [1, 2] : [2, 1]).map((count) => [[open, count, count], [officialTable, 3 - count, 3 - count]]));
    for (const row of rows.slice(6)) {
      const choice = curriculumChoices(row).find(({ raw_text }) => /ENH 66A\/B.*OR OPEN ELECTIVE/.test(raw_text));
      assert.equal(choice.selection.maximum, 1);
      assert.equal(choice.children[0].provenance.source_url, calendarSource + "courses/environmental-health/ENH/66A/");
      assert.deepEqual(choice.children[0].additional_sources, [open]);
      assert.match(choice.children[0].diagnostic, /spans Semesters 7–8 and requires enrolment permission/);
      assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
    }
    assert.ok(tableChoices(rows[7]).some(([url, count]) => url === open && count === 1));
    assert.match(JSON.stringify(rows[7].requirements), /60% passing grade/);
    assert.ok(!rows.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT")));
  }
  assert.match(coOp[4].placement.curriculum_notes.join(" "), /Winter.*WKT 110.*WKT 210/);
  assert.match(coOp[5].placement.curriculum_notes.join(" "), /Fall.*WKT 310 and WKT 410/);
});

test("Sport Media keeps the published cohort transitions, credit weights, and final elective counts", () => {
  for (const year of [2022, 2023, 2024, 2025]) {
    const rows = curriculumRows("sport-media", `sport-media-${year}`);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(requiredCurriculumCodes(rows[0]), ["BSM 100", "RTA 103", "RTA 104", "RTA 108"]);
    assert.deepEqual(requiredCurriculumCodes(rows[2]), ["RTA 231", "RTA 233", "RTA 234"]);
    assert.deepEqual(requiredCurriculumCodes(rows[3]), ["RTA 232", "RTA 235", "RTA 236"]);
    assert.deepEqual(requiredCurriculumCodes(rows[4]), [...(year < 2024 ? ["BSM 200"] : []), "RTA 330", "RTA 331"]);
    assert.deepEqual(requiredCurriculumCodes(rows[5]), ["RTA 332", "RTA 994"]);
    assert.deepEqual(requiredCurriculumCodes(rows[6]), ["RTA 431", "RTA 433"]);
    assert.deepEqual(requiredCurriculumCodes(rows[7]), ["RTA 430", "RTA 440"]);
    assert.match(JSON.stringify(rows[7].requirements), /RTA 431 has a course count of two/);
    const open = rows.slice(6).map((row) => curriculumChoices(row).find(({ raw_text }) => /^OPEN ELECTIVE/.test(raw_text)));
    assert.deepEqual(open.map(({ selection }) => selection.maximum), [year === 2022 ? 2 : 1, 2]);
    const table = curriculumChoices(rows[7]).find(({ raw_text }) => /^CORE ELECTIVE/.test(raw_text));
    assert.match(table.children[0].provenance.source_url, /\/sport_media\/table_i\/$/);
    assert.deepEqual(selectableCandidates(table, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  }
});

test("Planning assembles regular and both two-year routes with the published cohort courses and tables", () => {
  const id = "urban-and-regional-planning";
  const table = calendarSource + "programs/community/planning/";
  for (const [key, first, second, fifthChoice] of [
    ["full-time-four-year-program", "FCS 100", "ECN 104", "PLG 535"],
    ["regular-fall-2025", "FCS 100", "ECN 104", "PLG 535"],
    ["regular-fall-2024", "ECN 104", "FCS 100", "PLG 535"],
    ["regular-fall-2023", "ECN 104", "SOC 105", "PLG 735"],
  ]) {
    const rows = curriculumRows(id, key);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(requiredCurriculumCodes(rows[0]).includes(first));
    assert.ok(requiredCurriculumCodes(rows[1]).includes(second));
    assert.deepEqual(rows.slice(4, 6).map(requiredCurriculumCodes), [["PLG 500", "PLG 510", "PLG 520"], ["PLG 600", "PLG 610", "PLG 620"]]);
    assert.ok(curriculumChoices(rows[4])[0].children.some(({ course_code }) => course_code === fifthChoice));
    assert.ok(tableChoices(rows[6]).some(([url, count]) => url === table + "table_i/" && count === 2));
  }
  for (const suffix of ["fall-2025", "fall-2026-after"]) {
    const post = curriculumRows(id, "post-baccalaureate-" + suffix);
    const degree = curriculumRows(id, "degree-completion-" + suffix);
    assert.deepEqual(termNumbers(post), [1, 2, 3, 4]);
    assert.deepEqual(termNumbers(degree), [1, 2, 3, 4]);
    assert.match(post[0].placement.curriculum_notes.join(" "), /CVUP 100/);
    assert.match(degree[0].placement.curriculum_notes.join(" "), /CVUP 100/);
    assert.deepEqual(requiredCurriculumCodes(degree[3]), ["PLG 800", "PLG 810", "PLG 830"]);
    assert.deepEqual(post.slice(2).map((row) => tableChoices(row).find(([url]) => url === table + "table_iii/")[1]), [3, 2]);
    for (const row of degree.slice(2)) {
      const choice = curriculumChoices(row).find(({ children: [source] }) => source.provenance.source_url === table + "table_iii/");
      assert.equal(choice.selection.maximum, 2);
      assert.match(choice.children[0].diagnostic, /PLE 806/);
      assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
    }
  }
});

test("Philosophy keeps the two curricula and separate co-op milestones without splitting grouped periods", () => {
  const regularKey = "full-time-four-year-program";
  const coOpKey = "full-time-five-year-co-op-program";
  const legacy = "--fall-2022-before";
  const regular = curriculumRows("philosophy", regularKey);
  const coOp = curriculumRows("philosophy", coOpKey);
  const oldRegular = curriculumRows("philosophy", regularKey + legacy);
  const oldCoOp = curriculumRows("philosophy", coOpKey + legacy);
  const grouped = ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"];
  for (const rows of [regular, oldRegular, oldCoOp]) assert.deepEqual(termNumbers(rows), grouped);
  assert.deepEqual(termNumbers(coOp), [grouped[0], 3, 4, grouped[2], grouped[3]]);
  assert.deepEqual(coOp.map(({ placement }) => placement.academic_year), [1, 2, 3, 4, 5]);
  assert.deepEqual(oldCoOp.map(({ placement }) => placement.academic_year), [1, 2, 4, 5]);
  assert.deepEqual(requiredCurriculumCodes(regular[0]), ["SSH 105", "SSH 205", "PHL 102"]);
  assert.deepEqual(requiredCurriculumCodes(coOp[0]), requiredCurriculumCodes(regular[0]));
  assert.deepEqual(requiredCurriculumCodes(oldCoOp[0]), ["SSH 105", "SSH 205", "PHL 201"]);
  assert.deepEqual(requiredCurriculumCodes(oldRegular[1]), ["PHL 503", "PHL 708", "SSH 301"]);
  assert.deepEqual(requiredCurriculumCodes(oldCoOp[1]), ["PHL 503", "PHL 708", "SSH 301", "SSH 104"]);
  assert.deepEqual(requiredCurriculumCodes(coOp[1]), ["PHL 402", "SSH 301", "SSH 104"]);
  assert.deepEqual(requiredCurriculumCodes(coOp[2]), ["PHL 403"]);
  assert.deepEqual(curriculumChoices(coOp[1])[0].children.map(({ course_code }) => course_code), ["PHL 404", "PHL 405"]);
  assert.match(coOp[1].placement.curriculum_notes.join(" "), /SSH 104.*before WKT 150/);
  assert.match(coOp[2].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
  assert.match(oldCoOp[1].placement.curriculum_notes.join(" "), /PHL 503.*Winter Semester 4.*full Semester 3 list/);
  assert.ok(oldCoOp[1].placement.archive_notes.some(({ url }) => /June_7_2022\.pdf#page=54$/.test(url)));
  assert.ok(![...coOp, ...oldCoOp].flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT ")));

  const philosophy = calendarSource + "programs/arts/philosophy/";
  const reference = (row, part) => curriculumChoices(row).find(({ raw_text }) => raw_text.includes(part));
  const linkedTable = (row, count, url, rule) => {
    const choice = reference(row, "from Table II");
    assert.equal(choice.selection.maximum, count);
    assert.equal(choice.children[0].provenance.source_url, url);
    assert.match(choice.children[0].diagnostic, rule);
    assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  };
  const revisedRule = /twelve courses.*at least eight/;
  const legacyRule = /thirteen courses.*at least six/;
  for (const rows of [regular, coOp]) {
    linkedTable(rows.at(-2), 3, philosophy + "table_ii/", revisedRule);
    linkedTable(rows.at(-1), 6, philosophy + "table_ii/", revisedRule);
    assert.deepEqual(curriculumChoices(rows.at(-2)).slice(0, 3).map(({ selection, children }) => [selection.maximum, children.length]), [[1, 6], [1, 5], [1, 6]]);
    assert.equal(reference(rows[0], "Four courses from Table I").children[0].provenance.source_url, philosophy + "table_i/");
    assert.deepEqual(tableChoices(rows.at(-1)), [
      [calendarSource + "open-electives/", 2, 2], [calendarSource + "liberal-studies/table_b/", 2, 2],
    ]);
  }
  linkedTable(oldRegular[2], 5, "https://www.torontomu.ca/calendar/2024-2025/programs/arts/philosophy/table_ii/", legacyRule);
  linkedTable(oldCoOp[2], 5, "https://www.torontomu.ca/calendar/2025-2026/programs/arts/philosophy/table_ii/", legacyRule);
  for (const rows of [oldRegular, oldCoOp]) {
    linkedTable(rows[3], 4, "https://www.torontomu.ca/calendar/2025-2026/programs/arts/philosophy/table_ii/", legacyRule);
    for (const row of rows.slice(2)) assert.deepEqual(curriculumChoices(row)[0].children.map(({ course_code }) => course_code), ["PHL 600", "PHL 601"]);
    assert.deepEqual(curriculumChoices(rows[3])[1].children.map(({ course_code }) => course_code), ["PHL 802", "PHL 803", "PHL 700"]);
    assert.ok(rows[2].requirements.some(({ definition }) => /complete both PHL 600 and PHL 601/.test(definition.raw_text)));
  }
});

test("Language co-op assembles the Fall 2025 intake and keeps the work schedule outside academic terms", () => {
  const id = "language-and-intercultural-relations";
  const legacy = "-for-students-admitted-fall-2025-and-before";
  const current = "-for-students-admitted-fall-2026-and-after";
  const coop = curriculumRows(id, "full-time-five-year-co-op-program" + legacy);
  const revised = curriculumRows(id, "full-time-five-year-co-op-program" + current);
  const regular = curriculumRows(id, "full-time-four-year-program" + legacy + "--fall-2025-before");
  const table = calendarSource + "programs/arts/language/";
  const referenceChoices = (row) => curriculumChoices(row).map(({ selection, children: [rules] }) =>
    [rules.table_url ?? rules.provenance.source_url, selection.maximum]);
  for (const rows of [coop, revised]) {
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(rows.map(({ placement }) => placement.academic_year), [1, 1, 2, 3, 4, 4, 5, 5]);
    assert.match(rows[2].placement.curriculum_notes.join(" "), /WKT 150/);
    assert.match(rows[3].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
    assert.ok(!rows.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT ")));
    const mixed = curriculumChoices(rows[2]).find(({ raw_text }) => raw_text.includes("Table I * or one Open Elective"));
    assert.equal(mixed.children[0].provenance.source_url, table + "table_i/");
    assert.deepEqual(mixed.children[0].additional_sources, [calendarSource + "open-electives/"]);
    assert.match(mixed.children[0].diagnostic, /SSH 104/);
    assert.deepEqual(selectableCandidates(mixed, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  }
  assert.deepEqual(coop.slice(0, 4).map(requiredCurriculumCodes),
    [["LIR 100", "SSH 205"], ["SSH 105"], ["LIR 200", "SSH 301"], ["ACS 401", "LIR 300"]]);
  assert.deepEqual(coop.slice(2, 4).map(requiredCurriculumCodes), regular.slice(0, 2).map(requiredCurriculumCodes));
  assert.deepEqual(referenceChoices(coop[1]), [
    ["https://www.torontomu.ca/calendar/2025-2026/programs/arts/language/table_i/", 2],
    ["https://www.torontomu.ca/calendar/2025-2026/programs/arts/language/table_ii/", 1],
    ["https://www.torontomu.ca/calendar/2025-2026/open-electives/", 1],
  ]);
  assert.ok(referenceChoices(regular[0]).some(([url]) => url === table + "table_v/"));
  assert.ok(!referenceChoices(coop[2]).some(([url]) => url === table + "table_v/"));
  assert.ok(referenceChoices(coop[3]).some(([url]) => url === table + "table_v/"));
  assert.ok(!referenceChoices(revised[3]).some(([url]) => url === table + "table_v/"));
  const senior = curriculumChoices(coop[6]).find(({ raw_text }) => raw_text.includes("target language"));
  assert.match(senior.children[0].diagnostic, /FRE 900.*SPN 900.*Table II/);
  assert.deepEqual(referenceChoices(coop[7]).slice(0, 2), [[table + "table_ii/", 1], [table + "table_v/", 2]]);
});

test("New Media restores the verified legacy cohorts with their archive rules, option sequence and two-term thesis", () => {
  const id = "new-media";
  const base = "full-time-four-year-program-for-students-admitted-fall-2025-and-before";
  const cohorts = [
    [base + "--fall-2024-before", "2024-2025", "2025-2026", "2026-2027"],
    ["new-media-fall-2023", "2023-2024", "2024-2025", "2025-2026"],
    ["new-media-fall-2022", "2022-2023", "2023-2024", "2024-2025"],
    [base + "--fall-2025-before", "2025-2026", "2026-2027", "2026-2027"],
  ];
  for (const [key, firstYear, secondYear, thirdYear] of cohorts) {
    const rows = curriculumRows(id, key);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(requiredCurriculumCodes(rows[1]), ["NMA 201", "NMA 221", "NMA 222", "NMA 223", "NMA 962"]);
    assert.deepEqual(requiredCurriculumCodes(rows[2]), ["NMA 321", "NMA 322", "NMA 867"]);
    const for2025 = firstYear === "2025-2026";
    assert.ok(requiredCurriculumCodes(rows[0]).includes(for2025 ? "NMA 928" : "RTA 103"));
    assert.ok(!requiredCurriculumCodes(rows[0]).includes(for2025 ? "RTA 103" : "NMA 928"));
    const firstChoice = curriculumChoices(rows[0])[0];
    assert.equal(firstChoice.children[0].provenance.calendar_year, firstYear);
    const option = (row) => row.requirements.find(({ definition }) => definition.type === "any_of").definition;
    assert.deepEqual(option(rows[4]).children.map(({ children }) => children[0].course_code), ["NMA 520", "NMA 807", for2025 ? "NMA 997" : "NMA 928"]);
    assert.equal(option(rows[5]).continuation.prior_term, 5);
    assert.deepEqual(option(rows[5]).children[2].children.map(({ course_code }) => course_code), [for2025 ? "NMA 820" : "NMA 997", "NMA 891"]);
    const core = (row) => curriculumChoices(row).find(({ raw_text }) => /^CORE ELECTIVE/.test(raw_text));
    for (const [row, year, count] of [[rows[2], secondYear, 1], [rows[4], thirdYear, 2]]) {
      const choice = core(row);
      assert.equal(choice.selection.maximum, count);
      assert.equal(choice.children[0].provenance.source_url, `https://www.torontomu.ca/calendar/${year}/programs/fcad/new_media/table_i/`);
      assert.match(choice.children[0].diagnostic, /six courses.*at least four from New Media\/Fine Art/);
      assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
    }
    assert.equal(curriculumChoices(rows[5]).find(({ raw_text }) => /^OPEN ELECTIVE/.test(raw_text)).selection.maximum, 2);
    assert.deepEqual(requiredCurriculumCodes(rows[6]), ["NMA 82A/B"]);
    assert.deepEqual(requiredCurriculumCodes(rows[7]), ["NMA 821"]);
    assert.ok(rows[7].requirements.some(({ definition }) => /Continue NMA 82A\/B.*course count of 2.00/.test(definition.raw_text)));
  }
});

test("Hospitality assembles both Fall 2024 entry routes with the published co-op sequence and final-year choices", () => {
  const id = "hospitality-and-tourism-management";
  const suffix = "-for-students-admitted-fall-2024-and-after";
  const regular = curriculumRows(id, "full-time-four-year-program" + suffix);
  const coop = curriculumRows(id, "full-time-five-year-co-op-program" + suffix);
  const core = calendarSource + "programs/trsm/hospitality/table_i/";
  const open = calendarSource + "open-electives/";
  const required = [
    ["ECN 104", "CMN 279", "HTH 100", "QMS 110"],
    ["ACC 100", "ECN 204", "HTT 100", "ITM 102"],
    ["HTH 503", "HTM 302", "QMS 210"],
    ["HTA 402", "HTH 601", "LAW 122"],
  ];
  for (const rows of [regular, coop]) {
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(rows.slice(0, 4).map(requiredCurriculumCodes), required);
    assert.deepEqual(rows.slice(6).map(requiredCurriculumCodes), [["HTT 510"], []]);
    for (const row of rows.slice(6)) {
      assert.ok(tableChoices(row).some(([url, min, max]) => url === open && min === 2 && max === 2));
      assert.ok(tableChoices(row).some(([url, min, max]) => url === core && min === 1 && max === 1));
      const choice = curriculumChoices(row).find(({ children }) => children[0].course_code === "HTA 708");
      assert.equal(choice.selection.maximum, 1);
      assert.deepEqual(choice.children.map(({ course_code }) => course_code), ["HTA 708", "HTR 941"]);
    }
    assert.ok(rows[7].requirements.some(({ definition }) => /one in 7th Semester and the other in 8th Semester/.test(definition.raw_text)));
    assert.ok(rows[1].requirements.some(({ definition }) => /HTH 100 or HTT 100 will be timetabled/.test(definition.raw_text)));
  }
  assert.deepEqual(regular.slice(4, 6).map(requiredCurriculumCodes), [["HTA 602", "HTH 700", "HTR 741"], ["HTH 501", "HTI 404"]]);
  assert.deepEqual(coop.slice(4, 6).map(requiredCurriculumCodes), [["HTH 501", "HTI 404"], ["HTA 602", "HTH 700", "HTR 741"]]);
  assert.deepEqual(coop.map(({ placement }) => placement.academic_year), [1, 1, 2, 2, 3, 4, 5, 5]);
  assert.match(coop[4].placement.curriculum_notes.join(" "), /Winter Only.*WKT 212 or WKT 200/);
  assert.match(coop[5].placement.curriculum_notes.join(" "), /Fall Only.*WKT 312 or WKT 300.*WKT 412 or WKT 400/);
  assert.ok(tableChoices(coop[4]).some(([url]) => url === open));
  assert.ok(!tableChoices(coop[5]).some(([url]) => url === open));
  assert.ok(!coop.flatMap(requiredCurriculumCodes).some((code) => code.startsWith("WKT ")));
});

test("Photography keeps its cohort-specific grouped archive and verified current alternatives", () => {
  const id = "image-arts";
  const current = curriculumRows(id, "full-time-four-year-program-photography-media-arts-for-students-admitted-fall-2025-and-after");
  assert.deepEqual(termNumbers(current), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(requiredCurriculumCodes(current[0]), ["CSE 100", "MPC 103", "MPS 106", "MPS 107"]);
  assert.deepEqual(requiredCurriculumCodes(current[4]), ["MPS 506", "MPC 203"]);
  assert.deepEqual(requiredCurriculumCodes(current[7]), ["MPS 430", "MPS 801"]);
  const cse = curriculumChoices(current[4]).find(({ children }) => children[0].course_code === "CSE 300");
  assert.equal(cse.selection.maximum, 1);
  assert.deepEqual(cse.children.map(({ course_code }) => course_code), ["CSE 300", "CSE 310"]);
  const core = (row) => curriculumChoices(row).find(({ raw_text }) => /^CORE ELECTIVE/.test(raw_text));
  const table = calendarSource + "programs/fcad/image_arts/";
  for (const index of [3, 4, 5, 6]) {
    const choice = core(current[index]);
    const [rules] = choice.children;
    assert.equal(choice.selection.maximum, 1);
    assert.equal(rules.provenance.source_url, table + "photomedia_table_i/");
    assert.deepEqual(rules.additional_sources, [table + "table_ii/"]);
    assert.match(rules.diagnostic, /two courses or equivalents from Table I and two from Table II/);
    assert.deepEqual(selectableCandidates(choice, { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
  }
  assert.equal(core(current[7]), undefined);
  assert.ok(current[7].requirements.some(({ definition }) => definition.informational_purpose === "curriculum_context" && /course count of 2.00/.test(definition.raw_text)));

  for (const [year, yearTwo, yearFour] of [[2024, "2025-2026", "2026-2027"], [2023, "2024-2025", "2026-2027"], [2022, "2023-2024", "2025-2026"]]) {
    const rows = curriculumRows(id, `photography-fall-${year}`);
    assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
    assert.deepEqual(requiredCurriculumCodes(rows[0]), ["MPC 101", "MPC 103", "MPC 201", "MPC 203", "MPS 106", "MPS 107", "MPS 206", "MPS 207"]);
    assert.deepEqual(requiredCurriculumCodes(rows[1]), ["MPC 125", "MPC 225", "MPS 301", "MPS 306", "MPS 307", "MPS 308", "MPS 407", "MPS 408"]);
    assert.deepEqual(requiredCurriculumCodes(rows[2]), ["MPS 401", "MPS 406", "MPS 506", "MPS 507", "MPS 606", "MPS 607"]);
    assert.deepEqual(requiredCurriculumCodes(rows[3]), ["MPS 420", "MPS 430", "MPS 701", "MPS 801"]);
    assert.deepEqual(curriculumChoices(rows[0]).map(({ selection }) => selection.maximum), [2]);
    assert.equal(core(rows[1]).children[0].provenance.calendar_year, yearTwo);
    assert.equal(core(rows[3]).children[0].provenance.calendar_year, yearFour);
    for (const row of rows.slice(2)) {
      assert.deepEqual(curriculumChoices(row).map(({ selection }) => selection.maximum), [1, 1, 2]);
      assert.match(core(row).children[0].diagnostic, /three across Semesters 5–8/);
      assert.deepEqual(selectableCandidates(core(row), { atlas: prerequisiteAtlas, courseMap: structuredCourseMap }), []);
    }
  }
});

test("History co-op keeps the final year jointly published and never turns work terms into academic rows", () => {
  const id = "history";
  const rows = curriculumRows(id, "full-time-five-year-co-op-program");
  const older = curriculumRows(id, "full-time-five-year-co-op-program--before-fall-2025");
  assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", 3, 4, "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(termNumbers(older), termNumbers(rows).slice(1));
  assert.deepEqual(rows.map(({ placement }) => placement.academic_year), [1, 2, 3, 4, 5]);
  assert.match(rows[2].placement.curriculum_notes.join(" "), /WKT 250.*WKT 350/);
  const final = rows.at(-1);
  const senior = curriculumChoices(final).find(({ children }) => children[0]?.course_code === "HIS 902");
  assert.equal(senior.selection.maximum, 2);
  assert.equal(senior.children.length, 9);
  assert.deepEqual(tableChoices(final).map(([url, n]) => [url.split("/").at(-2), n]), [["table_b", 2], ["open-electives", 2]]);
  assert.ok(curriculumChoices(final).some(({ selection, children: [rules] }) =>
    selection.maximum === 4 && rules.provenance.source_url.endsWith("/history/table_ii/") && /minimum of seven/.test(rules.diagnostic)));
});

test("Fall 2023 BID keeps its four official grouped periods and distinct archived elective rules", () => {
  const rows = curriculumRows("interior-design", "bid-fall-2023");
  assert.deepEqual(termNumbers(rows), ["1st & 2nd Semester", "3rd & 4th Semester", "5th & 6th Semester", "7th & 8th Semester"]);
  assert.deepEqual(rows.map(requiredCurriculumCodes), [
    ["IRC 113", "IRC 112", "IRD 101", "IRD 200", "IRH 110", "IRH 115", "IRN 101", "IRN 201", "IRT 101"],
    ["IRC 312", "IRC 412", "IRD 300", "IRD 400", "IRH 101", "IRH 201", "IRN 301", "IRN 401", "IRT 211", "IRT 301"],
    ["IRH 401", "IRN 501", "IRN 601", "IRP 801", "IRT 401", "IRT 501", "PSY 217"],
    ["IRN 701", "IRN 801", "IRP 701"],
  ]);
  const archived = rows.slice(0, 3).flatMap(curriculumChoices);
  assert.deepEqual(archived.map(({ selection, children: [evidence] }) => [selection.minimum, evidence.provenance.calendar_year]), [
    [2, "2023-2024"], [1, "2024-2025"], [1, "2024-2025"], [1, "2025-2026"], [2, "2025-2026"],
  ]);
  assert.ok(archived.every((node) => !selectableCandidates(node, { atlas: prerequisiteAtlas, courses: structuredCourses }).length));
  assert.deepEqual(tableChoices(rows[3]).at(-1), [calendarSource + "open-electives/", 2, 2]);
});

test("Fall 2022 full-time Midwifery keeps prior-cohort placements and archived-only course references", () => {
  const rows = curriculumRows("midwifery", "full-time-fall-2022");
  assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const historicalCourses = rows.flatMap((row) => row.requirements
    .filter(({ definition }) => definition.informational_purpose === "archived_required_course")
    .map(({ definition }) => [row.placement.term, definition.referenced_course_codes[0], definition.provenance.calendar_year]));
  assert.deepEqual(historicalCourses, [
    [1, "MWF 109", "2022-2023"], [3, "MWF 250", "2023-2024"], [4, "MWF 120", "2023-2024"],
    [5, "MWF 220", "2024-2025"], [5, "MWF 305", "2024-2025"], [6, "MWF 350", "2024-2025"],
  ]);
  assert.deepEqual(rows.slice(6).map(requiredCurriculumCodes), [["MWF 320"], ["MWF 420"], ["MWF 410"]]);
  assert.deepEqual(rows[6].placement.curriculum_notes, ["Offered in Spring/Summer Term Only"]);
  assert.deepEqual(termNumbers(curriculumRows("midwifery", "full-time-fall-2022-before")), [8, 9]);
});

test("reviewed active routes join the published years with their own requirements and counts", () => {
  for (const [id, key, first, later, laterTerm] of [
    ["fashion", "full-time-four-year-program--fall-2026-after", "FSN 105", "FSN 709", 7],
    ["nutrition-and-food", "full-time-four-year-program--fall-2023-after", "FNN 100", "FND 401", 7],
    ["professional-music", "full-time-four-year-program-for-students-admitted-fall-2025-and-after--fall-2025-after", "BPM 101", "BPM 402", 8],
    ["media-production", "full-time-four-year-program-for-students-admitted-fall-2026-and-after", "RTA 101", "RTA 503", 6],
    ["medical-physics", "full-time-four-year-program-and-full-time-five-year-co-op-program-for-students-admitted-fall-2026-and-after", "PCS 120", "PCS 401", 5],
    ...[["acting", "PFA 100", "PFA 401", 8], ["dance", "PFD 100", "PFD 800", 8], ["design-and-production", "PFZ 100", "PFZ 400", 7]]
      .map(([track, first, later, semester]) => ["performance-acting-dance-design-and-production",
        `full-time-four-year-program-performance-${track}-for-students-admitted-fall-2025-and-after--fall-2025-after`, first, later, semester]),
  ]) {
    const rows = curriculumRows(id, key);
    assert.deepEqual(termNumbers(rows), [1, 2, 3, 4, 5, 6, 7, 8], id);
    assert.equal(requiredCurriculumCodes(rows[0]).filter((code) => code === first).length, 1, key);
    assert.equal(requiredCurriculumCodes(termRow(rows, laterTerm)).filter((code) => code === later).length, 1, key);
  }
  const fashion = curriculumRows("fashion", "full-time-four-year-program--fall-2026-after");
  assert.deepEqual(tableChoices(termRow(fashion, 3)), [
    [calendarSource + "programs/fcad/fashion/core_table_i/", 2, 2],
    [calendarSource + "programs/fcad/fashion/core_table_ii_iii/", 2, 2],
  ]);
  assert.equal(requiredCurriculumCodes(termRow(fashion, 8)).filter((code) => code === "FSN 90A/B").length, 1);
});

test("Accounting minor requires one course from each alternative row plus AFA 620", () => {
  const minor = prerequisiteAtlas.minors.find(({ name }) => name === "Accounting");
  const scope = minor.structured_requirements;
  const [intro, management, analytics, elections] = scope.groups;
  assert.deepEqual(scope.groups.map(({ candidates }) => candidates.map(({ course_code }) => course_code)), [
    ["ACC 100", "ACC 110", "AFA 100"], ["ACC 406", "ACC 410", "AFA 200"], ["AFA 620"],
    ["BUS 223", "FIN 501", "FIN 621", "ITM 752", "ITM 618", "LAW 529", "LAW 603"],
  ]);
  let plan = assignScopeCourse(createStructuredPlannerState(), scope, intro.id, "ACC 100");
  assert.equal(assignScopeCourse(plan, scope, intro.id, "ACC 110"), plan);
  for (const [group, code] of [[management, "ACC 406"], [elections, "BUS 223"], [elections, "FIN 501"], [elections, "FIN 621"]]) {
    plan = assignScopeCourse(plan, scope, group.id, code);
  }
  assert.equal(selectionScopeProgress(scope, plan).complete, false);
  assert.equal(selectionScopeProgress(scope, assignScopeCourse(plan, scope, analytics.id, "AFA 620")).complete, true);
});

test("Finance minor substitutes HTA 602 only for Hospitality and Tourism Management", () => {
  const scope = prerequisiteAtlas.minors.find(({ name }) => name === "Finance").structured_requirements;
  const context = minorScopeForProgram(scope, "hospitality-and-tourism-management");
  assert.deepEqual(scope.groups[0].candidates.map(({ course_code }) => course_code), ["FIN 300", "FIN 401", "FIN 501", "FIN 502"]);
  assert.deepEqual(context.groups[0].candidates.map(({ course_code }) => course_code), ["HTA 602", "FIN 401", "FIN 501", "FIN 502"]);
  assert.equal(minorScopeForProgram(scope, "computer-science"), scope);
  const plan = createStructuredPlannerState();
  assert.equal(assignScopeCourse(plan, context, context.groups[0].id, "FIN 300"), plan);
  assert.ok(scope.evidence_nodes.some(({ raw_text }) => /AFF courses.*approved by the department/.test(raw_text)));
});

test("catalogue search ranks exact codes and reports minor listings without duplicating them", async () => {
  const { searchCatalogue, minorCourseListings } = await import("../app/catalogue-search.mjs");
  const { courses } = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  for (const input of ["CPS305", "CPS 305", "CPS-305", "Data Structures"]) {
    assert.equal(searchCatalogue(courses, input)[0].code, "CPS 305");
  }
  assert.equal(searchCatalogue(courses, "biology II").some(({ code }) => code === "BLG 144"), true);
  assert.deepEqual(searchCatalogue(courses, "xxx-no-course"), []);
  assert.deepEqual(minorCourseListings(prerequisiteAtlas.minors, "BLG 144").find(({ name }) => name === "Biology"),
    { name: "Biology", required: true });
  assert.deepEqual(minorCourseListings(prerequisiteAtlas.minors, "PCS 228").filter(({ name }) => name === "Physics"),
    [{ name: "Physics", required: false }]);
});

test("minor browsing keeps repeated courses in their official groups and finds prerequisite context", async () => {
  const { minorCourseContext } = await import("../app/minor-browser-data.mjs");
  const scope = prerequisiteAtlas.minors.find((minor) => minor.name === "Physics").structured_requirements;
  const prerequisites = new Map([["PCS 300", [{ course_codes: ["PCS 110", "UNRELATED 123"] }]]]);
  const { groupsByCode, dependents } = minorCourseContext(scope, prerequisites);
  assert.deepEqual([...groupsByCode.get("PCS 228")], ["physics-group-2", "physics-group-3"]);
  assert.deepEqual([...dependents.get("PCS 110")], ["PCS 300"]);
  assert.equal(dependents.has("UNRELATED 123"), false);
});

test("narrow warnings remain grouped by owner, exact source, wording, and diagnostic", () => {
  const grouped = [
    ...prerequisiteAtlas.programs.flatMap((program) => groupedWarnings(`program:${program.name}`, program.structured_requirements)),
    ...prerequisiteAtlas.minors.flatMap((minor) => groupedWarnings(`minor:${minor.name}`, minor.structured_requirements)),
  ];
  const archived = grouped.filter(({ raw_text }) => raw_text === "Archived Open Elective rules");
  assert.equal(archived.length, 2);
  assert.equal(grouped.length - archived.length, 23);
  assert.equal(new Set(grouped.map((node) => [node.provenance?.source_url ?? node.source_url, node.raw_text, node.diagnostic ?? node.validation?.diagnostic].join("|"))).size, grouped.length);
});

test("every structured compatibility omission has an executable or visibly fail-closed Phase 4D source", () => {
  const requirementIds = new Set();
  const visit = (node) => { if (!node || typeof node !== "object") return; if (node.id) requirementIds.add(node.id); for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(visit); };
  prerequisiteAtlas.programs.forEach((program) => visit(program.structured_requirements));
  const media = prerequisiteAtlas.program_tables.find((table) => table.source.endsWith("/fcad/media/table_i/"));
  for (const omission of prerequisiteAtlas.structured_compatibility_omissions) {
    if (omission.course_code === "RTA 210") assert.ok(media.structured_candidates.some((candidate) => candidate.type === "conditional" && JSON.stringify(candidate).includes("RTA 210")));
    else assert.ok(requirementIds.has(omission.requirement_id), `missing structured replacement ${omission.requirement_id}`);
  }
});

test("malformed structured references fail closed without exposing the catalogue", () => {
  const candidates = selectableCandidates({ type: "choose_n", children: [{ type: "table_reference", raw_text: "Unknown", table_url: "https://example.test/missing" }] }, { atlas: prerequisiteAtlas, courses: structuredCourses, courseMap: structuredCourseMap });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].selectable, false);
  assert.equal(candidates[0].code, null);
  assert.match(candidates[0].reason, /no fallback table/i);
});
