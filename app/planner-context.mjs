import { createStructuredPlannerState } from "./structured-requirements.mjs";

export function clearPlanningContext({ setSelected, setSlotSelections, setStructuredPlanner, setMinorPanel, setQuery }) {
  setSelected(null);
  setSlotSelections({});
  setStructuredPlanner(createStructuredPlannerState());
  setMinorPanel(false);
  setQuery("");
}

export function toggleCompletedCourse(previous, code) {
  const next = new Set(previous);
  if (next.has(code)) next.delete(code);
  else next.add(code);
  return next;
}
