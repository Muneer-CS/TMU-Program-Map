import {
  activePlannedCourseOccurrences,
  alternativeSelectable,
  structuredPathOptions,
  structuredProgramRows,
  switchAlternative,
  updateRequirementSelection,
} from "./structured-requirements.mjs";

const scienceCodes = ["BLG 143", "CHY 103", "PCS 110"];
const introCodes = ["CPS 109", "CPS 106"];

export function csFirstSemesterChoice(programId, semester, { occurrence, definition }) {
  if (programId !== "computer-science" || semester !== "Semester 1" || !definition) return null;
  const children = definition.children ?? [];
  const { minimum, maximum } = definition.selection ?? {};
  const science = definition.type === "choose_n" && minimum === 1 && maximum === 1;
  const intro = definition.type === "any_of";
  if (!science && !intro) return null;
  const options = children.map((child) => {
    const leaf = science ? child : child.type === "bundle" && alternativeSelectable(child) && child.children?.length === 1 ? child.children[0] : null;
    return leaf?.type === "course_reference" ? { id: child.id, code: leaf.course_code } : null;
  });
  const expected = science ? scienceCodes : introCodes;
  if (options.length !== expected.length || !expected.every((code) => options.some((option) => option?.code === code))) return null;
  return { kind: science ? "science" : "intro", instanceId: occurrence.id, definition, options: expected.map((code) => options.find((option) => option.code === code)) };
}

export function csChoiceSelection(state, group) {
  return group.kind === "science" ? state.selections[group.instanceId]?.[0]
    : group.options.find((option) => option.id === state.activeAlternatives[group.instanceId])?.code;
}

export function changeCsChoice(state, group, code) {
  const { instanceId, definition, options } = group;
  const previous = csChoiceSelection(state, group);
  if (previous === code) return state;
  const target = options.find((option) => option.code === code);
  if (code && !target) return state;
  if (group.kind === "intro") {
    const next = target ? switchAlternative(state, instanceId, definition, target.id)
      : { ...state, activeAlternatives: { ...state.activeAlternatives, [instanceId]: null } };
    return { ...next, automaticIntroChoice: null };
  }
  const allowed = options.map((option) => option.code);
  const cleared = previous ? updateRequirementSelection(state, instanceId, previous, 1, allowed) : state;
  return code ? updateRequirementSelection(cleared, instanceId, code, 1, allowed) : cleared;
}

function groupsInRows(programId, rows) {
  return rows.flatMap((row) => (row.requirements ?? [])
    .map((requirement) => csFirstSemesterChoice(programId, row.title, requirement))
    .filter(Boolean));
}

export function defaultCsIntroChoice(state, program, catalogueCodes) {
  if (program?.id !== "computer-science" || !catalogueCodes.has("CPS 109")) return state;
  const path = structuredPathOptions(program).find((option) => !/common/i.test(option.label));
  const group = groupsInRows(program.id, structuredProgramRows(program, path?.key)).find((item) => item.kind === "intro");
  if (!group || Object.hasOwn(state.activeAlternatives, group.instanceId)) return state;
  const next = changeCsChoice(state, group, "CPS 109");
  return { ...next, automaticIntroChoice: group.instanceId };
}

export function carryCsFirstSemesterChoices(previous, next, programId, fromRows, toRows) {
  if (programId !== "computer-science") return next;
  const previousGroups = groupsInRows(programId, fromRows);
  for (const group of groupsInRows(programId, toRows)) {
    const source = previousGroups.find((item) => item.kind === group.kind);
    if (!source) continue;
    const code = csChoiceSelection(previous, source);
    if (code) next = changeCsChoice(next, group, code);
    else if (source.kind === "intro" && previous.activeAlternatives[source.instanceId] === null) {
      next = changeCsChoice(next, group, null);
    }
    if (previous.automaticIntroChoice === source.instanceId && code) {
      next = { ...next, automaticIntroChoice: group.instanceId };
    }
  }
  return next;
}

export function csChoiceOrigin(state, group) {
  return activePlannedCourseOccurrences(group.definition, group.instanceId, state)[0];
}
