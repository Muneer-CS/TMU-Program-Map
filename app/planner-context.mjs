import { ADMISSION_COHORTS, createStructuredPlannerState } from "./structured-requirements.mjs";
import { createCoursePlacementState } from "./course-placement.mjs";

export function hasProgramPlanningChanges({ completed, placements, slotSelections, structuredPlanner, minorName }) {
  return Boolean(
    completed.size || minorName || Object.keys(placements).length ||
    Object.values(slotSelections).some(Boolean) ||
    Object.values(structuredPlanner.selections).some((codes) => codes.length > 0) ||
    Object.entries(structuredPlanner.activeAlternatives).some(([id, choice]) => choice && id !== structuredPlanner.automaticIntroChoice) ||
    Object.values(structuredPlanner.scopeAssignments).some((assignments) => Object.keys(assignments).length > 0) ||
    structuredPlanner.admissionCohort !== ADMISSION_COHORTS.UNSPECIFIED
  );
}

export function programContextTransition(current, nextProgramId) {
  if (current.programId === nextProgramId) return current;
  return {
    ...current,
    programId: nextProgramId,
    pathKey: "",
    minorName: "",
    completed: new Set(),
    slotSelections: {},
    structuredPlanner: createStructuredPlannerState(),
    placements: createCoursePlacementState(),
    selected: null,
    minorPanel: false,
    query: "",
    placementTarget: null,
    pendingPlacement: null,
  };
}

export function pathContextTransition(current, nextPathKey, compatible = {}) {
  if (current.pathKey === nextPathKey) return current;
  return {
    ...current,
    pathKey: nextPathKey,
    slotSelections: compatible.slotSelections ?? {},
    structuredPlanner: compatible.structuredPlanner ?? createStructuredPlannerState(),
    placements: compatible.placements ?? createCoursePlacementState(),
    selected: null,
    minorPanel: false,
    query: "",
    placementTarget: null,
    pendingPlacement: null,
  };
}

export function pathTransitionDiscardsPlan(current, next) {
  // Compatible requirements and placements may get new occurrence or term keys.
  const chosenCourses = (plan) => [
    ...Object.values(plan.slotSelections).filter(Boolean),
    ...Object.values(plan.structuredPlanner.selections).flat(),
  ];
  const chosenAlternatives = (plan) => Object.entries(plan.structuredPlanner.activeAlternatives)
    .filter(([id]) => id !== plan.structuredPlanner.automaticIntroChoice).map(([, choice]) => choice);
  const losesEntries = (before, after) => {
    const remaining = [...after];
    return before.some((value) => {
      const index = remaining.indexOf(value);
      if (index < 0) return true;
      remaining.splice(index, 1);
      return false;
    });
  };
  return losesEntries(chosenCourses(current), chosenCourses(next)) ||
    losesEntries(chosenAlternatives(current), chosenAlternatives(next)) ||
    Object.entries(current.placements).some(([code, placement]) => next.placements[code]?.kind !== placement.kind) ||
    Object.entries(current.structuredPlanner.scopeAssignments).some(([scope, assignments]) =>
      Object.entries(assignments).some(([code, group]) => next.structuredPlanner.scopeAssignments[scope]?.[code] !== group)) ||
    current.structuredPlanner.admissionCohort !== next.structuredPlanner.admissionCohort;
}

export function toggleCompletedCourse(previous, code) {
  const next = new Set(previous);
  if (next.has(code)) next.delete(code);
  else next.add(code);
  return next;
}
