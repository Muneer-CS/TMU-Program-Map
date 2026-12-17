import { prerequisiteCourseReferences } from "./prerequisite-ui.mjs";
import { predicateState, selectableCandidates } from "./structured-requirements.mjs";

export function majorOverlap(rows, options) {
  const required = new Set();
  const coreElectives = new Set();
  const placements = new Map();
  const addPlacement = (code, label) => {
    if (!placements.has(code)) placements.set(code, new Set());
    placements.get(code).add(label);
  };
  for (const row of rows) {
    const context = { ...options, activeContext: [row.pathLabel ?? options.activeContext[0]] };
    const visit = (node) => {
      if (!node) return;
      if (node.type === "course_reference") {
        required.add(node.course_code);
        addPlacement(node.course_code, `Required in ${row.title}`);
      }
      if (node.type === "choose_n" && /^core electives?\s*:/i.test(node.raw_text)) {
        for (const candidate of selectableCandidates(node, context)) {
          if (!candidate.selectable) continue;
          coreElectives.add(candidate.code);
          const table = options.atlas?.program_tables.find((entry) => entry.source === candidate.source);
          const label = table?.label?.match(/\bTable\s+[\w-]+\b/i)?.[0] ?? node.raw_text.match(/\bTable\s+[\w-]+\b/i)?.[0];
          addPlacement(candidate.code, label ? `Listed in Core Elective ${label}` : "Listed as a core elective");
        }
      }
      if (["bundle", "all_of"].includes(node.type) ||
          (node.type === "conditional" && predicateState(node.predicate, {
            activePath: context.activeContext[0], admissionCohort: context.admissionCohort,
          }) === "met")) {
        for (const child of node.children ?? []) visit(child);
      }
    };
    for (const { definition } of row.requirements ?? []) visit(definition);
  }
  return { required, coreElectives, placements };
}

export function minorCourseContext(scope, parsedPrerequisites) {
  const groupsByCode = new Map();
  for (const group of scope.groups) {
    for (const { course_code: code } of group.candidates ?? []) {
      if (!code) continue;
      if (!groupsByCode.has(code)) groupsByCode.set(code, new Set());
      groupsByCode.get(code).add(group.id);
    }
  }
  const dependents = new Map();
  for (const code of groupsByCode.keys()) {
    for (const reference of prerequisiteCourseReferences(parsedPrerequisites.get(code) ?? [])) {
      if (reference === code || !groupsByCode.has(reference)) continue;
      if (!dependents.has(reference)) dependents.set(reference, new Set());
      dependents.get(reference).add(code);
    }
  }
  return { groupsByCode, dependents };
}
