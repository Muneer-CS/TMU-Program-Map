import {
  PREREQUISITE_STATUSES,
  combinePrerequisiteStatuses,
  evaluatePrerequisiteExpression,
} from "./prerequisite-resolution.mjs";

export const PREREQUISITE_UI_STATES = Object.freeze({
  COMPLETED: "completed",
  MET: PREREQUISITE_STATUSES.MET,
  UNMET: PREREQUISITE_STATUSES.UNMET,
  MANUAL_CHECK: PREREQUISITE_STATUSES.MANUAL_CHECK,
  NONE: "none",
});

export const PREREQUISITE_STATUS_TEXT = Object.freeze({
  completed: "Completed.",
  met: "Prerequisites appear met based on courses marked completed.",
  unmet: "Prerequisites not met based on courses marked completed.",
  manual_check: "Check this requirement manually.",
  none: "No prerequisites listed.",
});

const CONDITION_LABELS = Object.freeze({
  grade: "grade",
  placement_test: "placement test",
  learner_fact: "student information",
  program: "program/path",
  course_count: "course count",
  standing: "standing",
  gpa: "GPA",
  permission: "permission",
  cardinality: "number of courses",
  other: "other official condition",
});

export function buildPrerequisiteContext({ catalogueCodes, programNames, activeProgram, activePath, completedCourses }) {
  return {
    catalogueCodes,
    programNames,
    activeProgram,
    activePath,
    completedCourses,
  };
}

export function evaluateCoursePrerequisites(parsedPrerequisites = [], context, options = {}) {
  if (!parsedPrerequisites.length) return PREREQUISITE_UI_STATES.NONE;
  return combinePrerequisiteStatuses("and", parsedPrerequisites.map((parsed) => evaluatePrerequisiteExpression(parsed, {
    completedCourses: context.completedCourses,
    // These facts are deliberately not inferred from a label. They remain visible manual checks.
    evaluateCondition: (condition) => options.evaluateCondition?.(condition, context) ?? PREREQUISITE_STATUSES.MANUAL_CHECK,
  })));
}

export function courseCodeForMapItem(item, slotSelections = {}) {
  if (!item) return null;
  if (item.type === "course") return item.code;
  return slotSelections[item.id] || null;
}

export function courseCanFillSlot(slot, courseCode, slotSelections = {}) {
  if (!slot || slot.type !== "slot" || !slot.allowedCodes?.includes(courseCode)) return false;
  return !Object.entries(slotSelections).some(([id, selectedCode]) => id !== slot.id && selectedCode === courseCode);
}

export function prerequisiteStateForMapItem(item, slotSelections, completedCourses, statusesByCode) {
  const code = courseCodeForMapItem(item, slotSelections);
  if (!code) return null;
  if (completedCourses.has(code)) return PREREQUISITE_UI_STATES.COMPLETED;
  return statusesByCode.get(code) ?? PREREQUISITE_UI_STATES.NONE;
}

export function prerequisiteCourseReferences(parsedPrerequisites = []) {
  return [...new Set(parsedPrerequisites.flatMap((parsed) => parsed.course_codes ?? []))];
}

function expressionStatus(expression, completedCourses) {
  return evaluatePrerequisiteExpression({ expression, warnings: [] }, {
    completedCourses,
    evaluateCondition: () => PREREQUISITE_STATUSES.MANUAL_CHECK,
  });
}

function describeExpression(expression, completedCourses) {
  if (expression.type === "course") return `${expression.code} (${completedCourses.has(expression.code) ? "completed" : "not marked completed"})`;
  if (expression.type === "unknown_course_reference") return `${expression.code} (unknown catalogue reference; manual check)`;
  if (["condition", "cardinality"].includes(expression.type)) return `${expression.raw} (manual check: ${CONDITION_LABELS[expression.category] ?? expression.category})`;
  const separator = expression.type === "and" ? " and " : " or ";
  return `(${expression.operands.map((operand) => describeExpression(operand, completedCourses)).join(separator)})`;
}

export function prerequisiteExplanation(parsedPrerequisites = [], completedCourses = new Set()) {
  const courseCodes = prerequisiteCourseReferences(parsedPrerequisites);
  const conditions = parsedPrerequisites.flatMap((parsed) => parsed.unevaluated_conditions ?? [])
    .filter((condition) => condition.category !== "unknown_course_reference");
  const unknownReferences = parsedPrerequisites.flatMap((parsed) => parsed.unknown_course_references ?? []);
  const warnings = parsedPrerequisites.flatMap((parsed) => parsed.warnings ?? []).map((warning) => warning.code === "parse_failure"
    ? "Part of the official prerequisite wording needs manual review."
    : `The course reference ${warning.text} is not in the current catalogue; check it manually.`);
  const annotations = parsedPrerequisites.flatMap((parsed) => parsed.annotations ?? []).map((annotation) => annotation.type === "recovered_operator_spacing"
    ? "The official wording omits a space around AND/OR; the course choices are still shown."
    : "A source link in the official wording is provided for reference and is not a prerequisite.");
  return {
    logic: parsedPrerequisites.filter((parsed) => parsed.expression).map((parsed) => ({
      text: describeExpression(parsed.expression, completedCourses),
      status: expressionStatus(parsed.expression, completedCourses),
    })),
    satisfiedCourses: courseCodes.filter((code) => completedCourses.has(code)),
    missingCourses: courseCodes.filter((code) => !completedCourses.has(code)),
    manualConditions: conditions.map((condition) => ({ ...condition, label: CONDITION_LABELS[condition.category] ?? condition.category })),
    unknownReferences,
    warnings: [...new Set(warnings)],
    annotations: [...new Set(annotations)],
  };
}
