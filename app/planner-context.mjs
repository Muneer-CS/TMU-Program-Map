import { createStructuredPlannerState } from "./structured-requirements.mjs";
import { createCoursePlacementState } from "./course-placement.mjs";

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

export function toggleCompletedCourse(previous, code) {
  const next = new Set(previous);
  if (next.has(code)) next.delete(code);
  else next.add(code);
  return next;
}
