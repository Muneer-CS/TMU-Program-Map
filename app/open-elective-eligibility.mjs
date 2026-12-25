import { normalizeProgramLabel, permittedByRestrictions } from "./restriction-resolution.mjs";

export function hasIndividualCalendarRecord(course) {
  if (typeof course.calendar_course_verified === "boolean") return course.calendar_course_verified;
  const path = course.source?.match(/^https:\/\/www\.torontomu\.ca(\/calendar\/\d{4}-\d{4}\/courses\/[^/]+\/[A-Z]{2,4}\/[^/]+)\/$/)?.[1];
  return Boolean(path && course.source_record === `https://www.torontomu.ca/content/ryerson${path}/jcr:content/resCalendarCourseEmbed.json`);
}

const unavailable = (state, wording, evidenceSource) => ({ state, wording, evidenceSource });

function courseRestriction(course, programLabel, knownPrograms) {
  const prose = [...new Set([course.requisite_text, course.catalog_requisites_pdf,
    ...(course.custom_requisites ?? []), ...(course.restrictions ?? [])].filter(Boolean))].join("; ");
  const clauses = prose.split(/\s*[;\n]\s*|(?<=\.)\s+/);
  let review = null;
  for (const clause of clauses) {
    if (!/\b(?:not available|(?:only|exclusively) (?:for|to|open|available)|available only|open only|reserved for|restricted to|permission|consent|departmental approval|students only|(?:must|only) be (?:registered|enrol(?:l)?ed))\b/i.test(clause)) continue;
    const excluded = clause.trim().match(/^Not available to (?:students in (?:the )?)?(.+?)(?: (?:program )?students)?\.?$/i);
    const target = excluded && normalizeProgramLabel(excluded[1]);
    if (target && knownPrograms.has(target)) {
      if (target === programLabel) return unavailable("ineligible", clause, course.source);
    } else {
      review ??= unavailable("unverified", clause, course.source);
    }
  }
  return review;
}

const directEntryPath = /^(?:(?:full|part)-time-third-year-direct-entry-program|part-time-third-year-entry-advanced-standing-program)(?:-|$)/;

export function resolveOpenElectives(shared, { atlas, courses, program, slotContext }) {
  const { source, policy } = shared;
  const { pathKey, term, sourceUrl } = slotContext ?? {};
  const calendar = new URL("../", source).href;
  const rulesVerified = policy && (!sourceUrl || sourceUrl.startsWith(calendar));
  const lower = new Set(atlas.shared_requirements?.lower_liberal?.course_codes);
  const upper = new Set(atlas.shared_requirements?.upper_liberal?.course_codes);
  const restrictions = [];
  const unverifiedScopes = [];
  if (rulesVerified) {
    for (const record of shared.restrictions ?? []) {
      if (!record.matched_programs?.includes(program?.name)) continue;
      if (!record.path_key || record.path_key === pathKey) restrictions.push(record);
      else if (!pathKey) unverifiedScopes.push(record);
    }
    for (const record of policy.slot_restrictions) {
      if (record.program_id !== program?.id || (pathKey && record.path_key !== pathKey)) continue;
      if (pathKey && record.terms.includes(term)) restrictions.push(record);
      else if (!pathKey || typeof term !== "number") unverifiedScopes.push(record);
    }
  }
  const programNames = atlas.program_names ?? atlas.programs?.map(({ name }) => name) ?? [];
  const knownPrograms = new Set(programNames.map(normalizeProgramLabel));
  const programLabel = program ? normalizeProgramLabel(program.name) : "";
  const needsDirectEntryReview = policy?.direct_entry_program_ids.includes(program?.id) && (!pathKey || directEntryPath.test(pathKey));
  const codes = [];
  const blocked = [];
  for (const course of courses) {
    const { code, grade_basis: grade, sections = [] } = course;
    let result;
    if (!rulesVerified) {
      result = unavailable("unverified", "The applicable Open Elective rules for this curriculum are not verified.", sourceUrl ?? source);
    } else if (lower.has(code) || sections.includes("Lower Liberal Studies")) {
      result = unavailable("ineligible", "TMU excludes Lower Level Liberal Studies from Open Electives.", source);
    } else if (grade === "Pass/Fail" || grade === "Multi-Term Course: Not Graded") {
      result = unavailable("ineligible", "TMU requires graded courses for Open Electives. The catalogue marks this course as ungraded or pass/fail.", course.source);
    } else {
      const excluded = restrictions.find((record) => !permittedByRestrictions(course, [record]));
      if (excluded) result = unavailable("ineligible", excluded.text, excluded.source);
      else if (!program || unverifiedScopes.some((record) => !permittedByRestrictions(course, [record]))) {
        result = unavailable("unverified", "The program, route or semester needed to verify this restriction is missing.", source);
      } else if (needsDirectEntryReview) {
        result = unavailable("unverified", "TMU excludes first- and second-year core requirements and their antirequisites for this Direct Entry route. Check the applicable curriculum and transfer assessment with TMU.", source);
      } else if (upper.has(code) || sections.includes("Upper Liberal Studies")) {
        result = unavailable("unverified", "TMU requires departmental permission to use an Upper Level Liberal Studies course as an Open Elective.", source);
      } else if (grade !== "Graded" || !hasIndividualCalendarRecord(course) || !(Number(course.gpa_weight) > 0)) {
        result = unavailable("unverified", "An individual degree-level calendar record and consistent grading evidence are required. Verify catalogue-only, Chang School, or conflicting records with TMU.", course.source);
      } else if (Number(course.course_count) !== 1) {
        result = unavailable("unverified", "The planner cannot apply an unverified or weighted course count to this Open Elective slot. Check the official course count with TMU.", course.source);
      } else {
        result = courseRestriction(course, programLabel, knownPrograms);
      }
    }
    if (result) blocked.push({ code, ...result });
    else codes.push(code);
  }
  return { status: "resolved", codes, unavailable: blocked, source, table: shared, restrictions, rules: [], openElective: true };
}
