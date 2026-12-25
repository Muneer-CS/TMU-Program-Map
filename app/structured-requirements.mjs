import { permittedByRestrictions, restrictionsForProgram } from "./restriction-resolution.mjs";
import { resolveOpenElectives } from "./open-elective-eligibility.mjs";

export const ADMISSION_COHORTS = Object.freeze({
  UNSPECIFIED: "unspecified",
  BEFORE_FALL_2026: "before-fall-2026",
  FALL_2026_OR_LATER: "fall-2026-or-later",
});

export function createStructuredPlannerState() {
  return { activeAlternatives: {}, selections: {}, scopeAssignments: {}, admissionCohort: ADMISSION_COHORTS.UNSPECIFIED };
}

export function definitionIndex(structuredRequirements) {
  return new Map((structuredRequirements?.definitions ?? []).map((definition) => [definition.id, definition]));
}

export function structuredPathOptions(program) {
  if (program?.curriculum_paths) {
    const terms = new Map((program.structured_requirements?.children ?? []).flatMap((path) =>
      (path.children ?? []).map((term) => [term.id, term])));
    return program.curriculum_paths.map((path) => ({
      key: path.key,
      label: path.label,
      missingTerms: path.missing_terms,
      node: { children: path.term_ids.map((id) => terms.get(id)).filter(Boolean) },
    }));
  }
  return (program?.structured_requirements?.children ?? [])
    .filter((node) => node?.structure_role === "path")
    .map((node) => ({ key: node.path_key, label: node.path_label, node }));
}

export function structuredProgramRows(program, pathKey) {
  const root = program?.structured_requirements;
  if (!root) return [];
  const definitions = definitionIndex(root);
  const paths = structuredPathOptions(program);
  const exact = paths.filter((path) => path.key === pathKey);
  const common = paths.filter((path) => /common/i.test(path.label));
  const selected = program.curriculum_paths ? exact : [...common, ...exact].length ? [...common, ...exact] : paths;
  return selected.flatMap((path) => (path.node.children ?? [])
    .filter((term) => term?.structure_role === "term")
    .map((term) => ({
      key: term.id,
      title: typeof term.placement?.term === "number" ? `Semester ${term.placement.term}` : term.raw_text,
      subtitle: term.placement?.academic_year ? `Year ${term.placement.academic_year}` : term.placement?.period ?? "Official placement",
      pathKey: path.key,
      pathLabel: path.label,
      placement: term.placement,
      requirements: (term.children ?? []).map((occurrence) => ({ occurrence, definition: definitions.get(occurrence.definition_id) ?? null })),
    })));
}

export function electiveSlotContext(row) {
  return { pathKey: row.pathKey, term: row.placement?.term, sourceUrl: row.placement?.source_url };
}

export function predicateState(predicate, context = {}) {
  if (!predicate) return "manual";
  if (predicate.context_key === "program_path") {
    if (!context.activePath) return "manual";
    if (predicate.operator === "contains") return context.activePath.toLowerCase().includes(String(predicate.value).toLowerCase()) ? "met" : "unmet";
    if (predicate.operator === "requires_reviewed_match") return context.activePath === predicate.value ? "met" : "unmet";
  }
  if (predicate.context_key === "admission_cohort" && predicate.operator === "on_or_after" && Number(predicate.value) === 2026) {
    if (context.admissionCohort === ADMISSION_COHORTS.FALL_2026_OR_LATER) return "met";
    if (context.admissionCohort === ADMISSION_COHORTS.BEFORE_FALL_2026) return "unmet";
    return "manual";
  }
  return "manual";
}

function sharedRequirementByUrl(atlas, tableUrl) {
  return Object.values(atlas?.shared_requirements ?? {}).find((requirement) => requirement?.source === tableUrl);
}

function tableCandidateRecords(table, context) {
  if (!Array.isArray(table?.structured_candidates)) return (table?.course_codes ?? []).map((courseCode) => ({ courseCode, state: "met" }));
  return table.structured_candidates.flatMap((candidate) => {
    if (candidate.type === "course_reference") return [{ courseCode: candidate.course_code, state: "met", node: candidate }];
    if (candidate.type === "conditional") {
      const state = predicateState(candidate.predicate, context);
      return (candidate.children ?? []).filter((child) => child.type === "course_reference").map((child) => ({ courseCode: child.course_code, state, node: child, condition: candidate }));
    }
    return [];
  });
}

export function resolveStructuredTable(tableReference, { atlas, courses = [], program, activeContext = [], admissionCohort = ADMISSION_COHORTS.UNSPECIFIED, slotContext } = {}) {
  const tableUrl = tableReference?.table_url;
  if (!tableUrl) return { status: "unresolved", codes: [], unavailable: [], source: null, diagnostic: "Missing exact academic-table URL." };
  const shared = sharedRequirementByUrl(atlas, tableUrl);
  if (shared && shared === atlas.shared_requirements.open_elective) return resolveOpenElectives(shared, { atlas, courses, program, slotContext });
  const courseMap = new Map(courses.map((course) => [course.code, course]));
  const context = { activePath: activeContext[0] ?? "", admissionCohort };
  if (shared) {
    const codes = shared.course_codes ?? [];
    const restrictions = program ? restrictionsForProgram(program.name, shared.restrictions ?? []) : [];
    return {
      status: "resolved",
      codes: [...new Set(codes.filter((code) => courseMap.has(code) && permittedByRestrictions(courseMap.get(code), restrictions, activeContext)))],
      unavailable: [],
      source: tableUrl,
      table: shared,
      restrictions,
      rules: [],
    };
  }
  const table = (atlas?.program_tables ?? []).find((candidate) => candidate.source === tableUrl);
  if (!table) return { status: "unresolved", codes: [], unavailable: [], source: tableUrl, diagnostic: "The exact official academic table is unavailable; no fallback table was used." };
  let records = tableCandidateRecords(table, context);
  const groupLabel = tableReference.selection_filter?.group_label;
  if (groupLabel) {
    const group = (table.groups ?? []).find((candidate) => candidate.label === groupLabel);
    if (!group) return { status: "unresolved", codes: [], unavailable: [], source: tableUrl, diagnostic: `The exact table group “${groupLabel}” is unavailable.` };
    const groupCodes = new Set(group.course_codes ?? []);
    records = records.filter((record) => groupCodes.has(record.courseCode));
  }
  const unavailable = records.filter((record) => record.state !== "met" || !courseMap.has(record.courseCode)).map((record) => ({
    code: record.courseCode,
    state: courseMap.has(record.courseCode) ? record.state : "missing_catalogue",
    wording: record.condition?.raw_text ?? record.node?.raw_text ?? record.courseCode,
  }));
  return {
    status: "resolved",
    codes: [...new Set(records.filter((record) => record.state === "met" && courseMap.has(record.courseCode)).map((record) => record.courseCode))],
    unavailable,
    source: tableUrl,
    table,
    restrictions: [],
    rules: table.rules ?? [],
  };
}

export function selectableCandidates(node, options = {}) {
  const records = [];
  const visit = (candidate) => {
    if (!candidate) return;
    if (candidate.type === "course_reference") {
      const known = options.courseMap?.has(candidate.course_code) ?? true;
      records.push({ code: candidate.course_code, node: candidate, selectable: known, reason: known ? null : "Official course code is absent from the current catalogue." });
      return;
    }
    if (candidate.type === "table_reference") {
      const resolved = resolveStructuredTable(candidate, options);
      resolved.codes.forEach((code) => records.push({ code, node: candidate, selectable: true, source: resolved.source, openElective: resolved.openElective }));
      resolved.unavailable.forEach((entry) => records.push({
        code: entry.code, node: candidate, selectable: false,
        reason: entry.state === "missing_catalogue" ? "Official course code is absent from the current catalogue." : entry.wording,
        eligibility: entry.state, evidenceSource: entry.evidenceSource, source: resolved.source, openElective: resolved.openElective,
      }));
      if (resolved.status === "unresolved") records.push({ code: null, node: candidate, selectable: false, reason: resolved.diagnostic, source: resolved.source });
      return;
    }
    if (candidate.type === "conditional") {
      const state = predicateState(candidate.predicate, { activePath: options.activeContext?.[0], admissionCohort: options.admissionCohort });
      (candidate.children ?? []).forEach((child) => {
        if (state === "met") visit(child);
        else if (child.type === "course_reference") records.push({ code: child.course_code, node: child, selectable: false, reason: candidate.raw_text, conditionState: state });
      });
      return;
    }
    if (["bundle", "all_of", "choose_n", "any_of"].includes(candidate.type)) (candidate.children ?? []).forEach(visit);
  };
  (node?.children ?? []).forEach(visit);
  return [...new Map(records.map((record) => [`${record.code ?? "warning"}|${record.reason ?? ""}`, record])).values()];
}

export function selectedCodesFor(instanceId, state) {
  return state?.selections?.[instanceId] ?? [];
}

export function updateRequirementSelection(state, instanceId, code, maximum, allowedCodes) {
  if (!allowedCodes.includes(code)) return state;
  const current = [...new Set(selectedCodesFor(instanceId, state).filter((candidate) => allowedCodes.includes(candidate)))].slice(0, maximum);
  const next = current.includes(code) ? current.filter((candidate) => candidate !== code) : current.length < maximum ? [...current, code] : current;
  return { ...state, selections: { ...state.selections, [instanceId]: next } };
}

function eligibleSelectedCodes(node, instanceId, state, options) {
  const selected = selectedCodesFor(instanceId, state);
  if (!selected.length || !options?.atlas) return selected;
  const allowed = candidateCodes(node, options);
  return [...new Set(selected.filter((code) => allowed.has(code)))].slice(0, node.selection?.maximum ?? node.selection?.minimum ?? 1);
}

function candidateCodes(node, options) {
  return new Set(selectableCandidates(node, options).filter((candidate) => candidate.selectable && candidate.code).map((candidate) => candidate.code));
}

export function switchAlternative(state, instanceId, anyOfNode, alternativeId, options = {}) {
  const previousId = state.activeAlternatives?.[instanceId];
  if (previousId === alternativeId) return state;
  const previous = (anyOfNode.children ?? []).find((child) => child.id === previousId);
  const next = (anyOfNode.children ?? []).find((child) => child.id === alternativeId);
  if (!alternativeSelectable(next)) return state;
  const previousCodes = previous ? candidateCodes(previous, options) : new Set();
  const nextCodes = candidateCodes(next, options);
  const selections = { ...state.selections };
  const retained = [];
  for (const [key, codes] of Object.entries(selections)) {
    if (!key.startsWith(`${instanceId}/`)) continue;
    const keep = codes.filter((code) => !previousCodes.has(code) || nextCodes.has(code));
    if (keep.length) retained.push(...keep);
    delete selections[key];
  }
  const selectionTarget = (node, prefix, code) => {
    if (node?.type === "choose_n" && candidateCodes(node, options).has(code)) return { key: prefix, maximum: node.selection?.maximum ?? node.selection?.minimum ?? 1 };
    for (const child of node?.children ?? []) {
      const target = selectionTarget(child, `${prefix}/${child.id}`, code);
      if (target) return target;
    }
    return null;
  };
  for (const code of [...new Set(retained)].filter((candidate) => nextCodes.has(candidate))) {
    const target = selectionTarget(next, `${instanceId}/${alternativeId}`, code);
    if (target) selections[target.key] = [...new Set([...(selections[target.key] ?? []), code])].slice(0, target.maximum);
  }
  return { ...state, activeAlternatives: { ...state.activeAlternatives, [instanceId]: alternativeId }, selections };
}

export function setAdmissionCohort(state, cohort, mediaTableUrl) {
  const selections = { ...state.selections };
  if (cohort !== ADMISSION_COHORTS.FALL_2026_OR_LATER) {
    for (const [key, codes] of Object.entries(selections)) {
      if (!key.includes(mediaTableUrl) && !codes.includes("RTA 210")) continue;
      selections[key] = codes.filter((code) => code !== "RTA 210");
    }
  }
  return { ...state, admissionCohort: cohort, selections };
}

const engineeringPrograms = new Set([
  "aerospace-engineering", "biomedical-engineering", "chemical-engineering-co-operative-program",
  "civil-engineering", "computer-engineering", "electrical-engineering", "industrial-engineering",
  "mechanical-engineering", "mechatronics-engineering", "undeclared-engineering-first-year-studies-only",
]);

export function minorPairContext(program) {
  const source = program?.source ?? "";
  if (/^https:\/\/www\.torontomu\.ca\/calendar\/2026-2027\/programs\/science\//.test(source)) return "science";
  if (/^https:\/\/www\.torontomu\.ca\/calendar\/2026-2027\/programs\/feas\//.test(source) &&
      engineeringPrograms.has(program?.id)) return "engineering";
  return null;
}

export function minorScopeForProgram(scope, programId) {
  const substitution = scope?.program_substitution;
  if (!substitution || substitution.program_id !== programId) return scope;
  return {
    ...scope,
    groups: scope.groups.map((group) => group.id === substitution.group_id ? {
      ...group,
      candidates: group.candidates.map((candidate) => candidate.course_code === substitution.original_course ? substitution.replacement : candidate),
    } : group),
  };
}

function matchingScopePairs(group, codes, context) {
  return group.paired_alternatives.options.filter((option) =>
    (!context || option.context === context) && codes.every((code) => option.course_codes.includes(code)));
}

export function scopeAssignmentAllowed(state, scope, groupId, courseCode, context = null) {
  const group = (scope.groups ?? []).find((candidate) => candidate.id === groupId);
  const candidate = group?.candidates?.find((entry) => entry.course_code === courseCode);
  if (!candidate) return false;
  const assignments = { ...(state.scopeAssignments?.[scope.id] ?? {}) };
  if (assignments[courseCode] === groupId) return true;
  assignments[courseCode] = groupId;
  if (group.paired_alternatives) {
    const codes = Object.keys(assignments).filter((code) => assignments[code] === groupId);
    if (!matchingScopePairs(group, codes, context).length) return false;
  }
  return (scope.constraints ?? []).every((constraint) => {
    if (constraint.max == null) return true;
    const targetGroups = new Set(constraint.target_group_ids ?? []);
    const count = Object.values(assignments).filter((assignedGroup) => targetGroups.has(assignedGroup)).length;
    return count <= constraint.max;
  });
}

export function scopeEvidenceForGroup(scope, groupId) {
  return (scope?.evidence_nodes ?? []).filter((node) =>
    node.condition_attachment?.target_group_ids?.includes(groupId),
  );
}

export function unattachedScopeEvidence(scope) {
  return (scope?.evidence_nodes ?? []).filter((node) =>
    !(node.condition_attachment?.target_group_ids?.length),
  );
}

export function assignScopeCourse(state, scope, groupId, courseCode, context = null) {
  const group = (scope.groups ?? []).find((candidate) => candidate.id === groupId);
  const candidate = group?.candidates?.find((entry) => entry.course_code === courseCode);
  if (!candidate) return state;
  const assignments = { ...(state.scopeAssignments?.[scope.id] ?? {}) };
  if (assignments[courseCode] === groupId) delete assignments[courseCode];
  else {
    if (!scopeAssignmentAllowed(state, scope, groupId, courseCode, context)) return state;
    assignments[courseCode] = groupId;
  }
  return { ...state, scopeAssignments: { ...state.scopeAssignments, [scope.id]: assignments } };
}

export function selectionScopeProgress(scope, state, context = null) {
  const assignments = state.scopeAssignments?.[scope.id] ?? {};
  const byGroup = Object.fromEntries((scope.groups ?? []).map((group) => [group.id, Object.values(assignments).filter((assigned) => assigned === group.id).length]));
  const constraints = (scope.constraints ?? []).map((constraint) => {
    const codes = new Set(Object.entries(assignments).filter(([, groupId]) => constraint.target_group_ids.includes(groupId)).map(([code]) => code));
    const count = codes.size;
    return { ...constraint, count, met: count >= constraint.min && (constraint.max == null || count <= constraint.max) };
  });
  const pairedGroups = (scope.groups ?? []).filter((group) => group.paired_alternatives);
  const pairsMatch = pairedGroups.every((group) => {
    const codes = Object.keys(assignments).filter((code) => assignments[code] === group.id);
    return matchingScopePairs(group, codes, context).some((option) => option.course_codes.length === codes.length);
  });
  const pairApplicabilityUnverified = pairedGroups.length > 0 && !context;
  return { selected: Object.keys(assignments).length, byGroup, constraints, pairApplicabilityUnverified,
    complete: constraints.every((constraint) => constraint.met) && pairsMatch && !pairApplicabilityUnverified };
}

export function requirementProgress(node, instanceId, state, options) {
  if (!node) return { status: "unresolved", text: "Unresolved official requirement" };
  if (["informational", "manual_condition"].includes(node.type)) return { status: "not_applicable", text: node.type === "manual_condition" ? "Check this requirement manually" : "Official information" };
  if (node.type === "unresolved" || node.validation?.status === "unresolved") return { status: "unresolved", text: "Unresolved official requirement" };
  if (node.type === "course_reference") return { status: "planned", text: "Required course" };
  if (node.type === "choose_n") {
    const count = eligibleSelectedCodes(node, instanceId, state, options).length;
    const minimum = node.selection?.minimum ?? 1;
    return { status: count >= minimum ? "complete" : count ? "incomplete" : "not_selected", text: `${count} of ${minimum} selected`, count, minimum };
  }
  if (node.type === "selection_scope") {
    const progress = selectionScopeProgress(node, state);
    return { status: progress.complete ? "complete" : progress.selected ? "incomplete" : "not_selected", text: progress.complete ? "Selection complete" : "Selection incomplete", ...progress };
  }
  if (node.type === "any_of") {
    const active = state.activeAlternatives?.[instanceId];
    const child = (node.children ?? []).find((candidate) => candidate.id === active);
    if (!child) return { status: "not_selected", text: "Not selected" };
    const progress = requirementProgress(child, `${instanceId}/${child.id}`, state, options);
    return { status: progress.status === "complete" ? "complete" : "incomplete", text: progress.status === "complete" ? "Selection complete" : "Alternative selected; complete its requirements" };
  }
  if (["all_of", "bundle"].includes(node.type)) {
    const children = (node.children ?? []).filter((child) => !["informational", "manual_condition"].includes(child.type));
    const childProgress = children.map((child) => requirementProgress(child, `${instanceId}/${child.id}`, state, options));
    const complete = childProgress.length > 0 && childProgress.every((progress) => ["complete", "planned"].includes(progress.status));
    return { status: complete ? "complete" : "incomplete", text: complete ? "Selection complete" : "Selection incomplete" };
  }
  return { status: "incomplete", text: "Selection incomplete" };
}

export function warningIdentity(owner, node) {
  return [owner, node?.provenance?.source_url ?? node?.source_url ?? "", node?.raw_text ?? "", node?.diagnostic ?? node?.validation?.diagnostic ?? ""].join("\u001f");
}

export function groupedWarnings(owner, root) {
  const warnings = new Map();
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "unresolved") warnings.set(warningIdentity(owner, node), node);
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(visit);
  };
  visit(root);
  return [...warnings.values()];
}

export function hasUnresolvedRequirement(node) {
  if (!node) return true;
  if (node.type === "unresolved" || node.validation?.status === "unresolved") return true;
  return (node.children ?? []).some(hasUnresolvedRequirement);
}

export function alternativeSelectable(node) {
  if (!node || node.type === "unresolved" || node.validation?.status === "unresolved") return false;
  if (node.type === "any_of") return (node.children ?? []).some(alternativeSelectable);
  if (["bundle", "all_of"].includes(node.type)) return (node.children ?? []).filter((child) => !["informational", "manual_condition"].includes(child.type)).every(alternativeSelectable);
  return true;
}

export function activePlannedCourseCodes(node, instanceId, state, context = {}) {
  if (!node) return [];
  if (node.type === "course_reference") return [node.course_code];
  if (node.type === "choose_n") return eligibleSelectedCodes(node, instanceId, state, context);
  if (node.type === "any_of") {
    const activeId = state.activeAlternatives?.[instanceId];
    const active = (node.children ?? []).find((child) => child.id === activeId);
    return active ? activePlannedCourseCodes(active, `${instanceId}/${active.id}`, state, context) : [];
  }
  if (node.type === "conditional" && predicateState(node.predicate, context) !== "met") return [];
  if (["all_of", "bundle", "conditional"].includes(node.type)) return (node.children ?? []).flatMap((child) => activePlannedCourseCodes(child, `${instanceId}/${child.id}`, state, context));
  return [];
}

export function activePlannedCourseOccurrences(node, instanceId, state, context = {}) {
  if (!node) return [];
  if (node.type === "course_reference") return [{ code: node.course_code, instanceId, definitionId: node.id, renderId: instanceId, sourceKind: "fixed" }];
  if (node.type === "choose_n") return eligibleSelectedCodes(node, instanceId, state, context).map((code) => ({ code, instanceId, definitionId: node.id, renderId: `${instanceId}-${code}`, sourceKind: "selected" }));
  if (node.type === "any_of") {
    const activeId = state.activeAlternatives?.[instanceId];
    const active = (node.children ?? []).find((child) => child.id === activeId);
    return active ? activePlannedCourseOccurrences(active, `${instanceId}/${active.id}`, state, context) : [];
  }
  if (node.type === "conditional" && predicateState(node.predicate, context) !== "met") return [];
  if (["all_of", "bundle", "conditional"].includes(node.type)) return (node.children ?? []).flatMap((child) => activePlannedCourseOccurrences(child, `${instanceId}/${child.id}`, state, context));
  return [];
}

export function structuredPlannerIdentitiesForRows(rows, state, optionsForRow = () => ({})) {
  const selectionIds = new Map();
  const alternativeIds = new Map();
  const occurrenceIds = new Set();
  const openElectiveIds = new Set();
  const visit = (node, instanceId, options) => {
    if (!node) return;
    if (node.type === "choose_n") {
      const openSource = options.atlas?.shared_requirements?.open_elective?.source;
      if (openSource && node.children?.some((child) => child.type === "table_reference" && child.table_url === openSource)) openElectiveIds.add(instanceId);
      selectionIds.set(instanceId, { definitionId: node.id,
        allowedCodes: candidateCodes(node, options), maximum: node.selection?.maximum ?? node.selection?.minimum ?? 1 });
    }
    if (node.type === "any_of") alternativeIds.set(instanceId, { definitionId: node.id, allowedIds: new Set((node.children ?? []).filter(alternativeSelectable).map((child) => child.id)) });
    for (const child of node.children ?? []) visit(child, `${instanceId}/${child.id}`, options);
  };
  for (const row of rows ?? []) for (const { occurrence, definition } of row.requirements ?? []) {
    occurrenceIds.add(occurrence.id);
    visit(definition, occurrence.id, { slotContext: electiveSlotContext(row), ...optionsForRow(row) });
  }
  return { selectionIds, alternativeIds, occurrenceIds, openElectiveIds, rows, optionsForRow };
}

export function pruneStructuredPlannerForRows(state, identities, { resetCohort = false, previousIdentities } = {}) {
  const selections = {};
  for (const [instanceId, codes] of Object.entries(state.selections ?? {})) {
    const previous = previousIdentities?.selectionIds.get(instanceId);
    const exact = identities.selectionIds.get(instanceId);
    const compatible = exact ?? (previous ? [...identities.selectionIds.entries()].filter(([, entry]) => entry.definitionId === previous.definitionId) : []);
    const target = exact ? [instanceId, exact] : compatible.length === 1 ? compatible[0] : null;
    if (!target) continue;
    const retained = codes.filter((code) => target[1].allowedCodes.has(code));
    if (retained.length) selections[target[0]] = [...new Set([...(selections[target[0]] ?? []), ...retained])].slice(0, target[1].maximum);
  }
  const activeAlternatives = {};
  for (const [instanceId, alternativeId] of Object.entries(state.activeAlternatives ?? {})) {
    const previous = previousIdentities?.alternativeIds.get(instanceId);
    const exact = identities.alternativeIds.get(instanceId);
    const compatible = exact ?? (previous ? [...identities.alternativeIds.entries()].filter(([, entry]) => entry.definitionId === previous.definitionId) : []);
    const target = exact ? [instanceId, exact] : compatible.length === 1 ? compatible[0] : null;
    if (target?.[1].allowedIds.has(alternativeId)) activeAlternatives[target[0]] = alternativeId;
  }
  const next = { ...state, selections, activeAlternatives, scopeAssignments: {}, ...(resetCohort ? { admissionCohort: ADMISSION_COHORTS.UNSPECIFIED } : {}) };
  const hasOpenSelection = [...(identities.openElectiveIds ?? [])].some((id) => selections[id]?.length);
  if (hasOpenSelection) {
    // TMU does not let one course satisfy an Open Elective and another program
    // requirement. A route can turn a formerly elective course into a fixed one.
    const used = new Set();
    const activeOpenIds = new Set();
    for (const row of identities.rows) for (const { occurrence, definition } of row.requirements ?? []) {
      const activePath = identities.optionsForRow(row).activeContext?.[0];
      const occurrences = activePlannedCourseOccurrences(definition, occurrence.id, next, { activePath, admissionCohort: next.admissionCohort });
      for (const entry of occurrences) {
        if (identities.openElectiveIds.has(entry.instanceId)) activeOpenIds.add(entry.instanceId);
        else used.add(entry.code);
      }
    }
    for (const id of activeOpenIds) {
      const retained = (selections[id] ?? []).filter((code) => {
        if (used.has(code)) return false;
        used.add(code);
        return true;
      });
      if (retained.length) selections[id] = retained;
      else delete selections[id];
    }
  }
  return next;
}

export function activeChoiceCount(node, instanceId, state, context = {}) {
  if (!node) return 0;
  if (node.type === "choose_n") return 1;
  if (node.type === "any_of") {
    const activeId = state.activeAlternatives?.[instanceId];
    const active = (node.children ?? []).find((child) => child.id === activeId);
    return active ? activeChoiceCount(active, `${instanceId}/${active.id}`, state, context) : 0;
  }
  if (node.type === "conditional" && predicateState(node.predicate, context) !== "met") return 0;
  if (["all_of", "bundle", "conditional"].includes(node.type)) return (node.children ?? []).reduce((total, child) => total + activeChoiceCount(child, `${instanceId}/${child.id}`, state, context), 0);
  return 0;
}
