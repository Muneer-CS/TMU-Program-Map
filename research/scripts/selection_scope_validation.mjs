import assert from "node:assert/strict";

const allowedGroupRoles = new Set(["fixed", "selectable"]);
const allowedModes = new Set(["exact", "range", "minimum", "maximum"]);
const stableId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const courseCode = /^[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)$/;

function validateId(id, context) {
  assert.ok(stableId.test(id ?? ""), `${context} has a missing or nondeterministic stable ID`);
}

function expandCandidate(candidate, context, { catalogueCodes, tableRegistry }) {
  validateId(candidate?.id, context);
  if (candidate.type === "course_reference") {
    assert.match(candidate.course_code ?? "", courseCode, `${context} has an invalid course reference`);
    assert.ok(!catalogueCodes || catalogueCodes.has(candidate.course_code), `${context} treats unknown course ${candidate.course_code} as resolved`);
    return [candidate.course_code];
  }

  assert.equal(candidate.type, "table_reference", `${context} has an unsupported candidate type`);
  assert.match(candidate.table_url ?? "", /^https:\/\/www\.torontomu\.ca\//, `${context} has an invalid table URL`);
  const table = tableRegistry?.get(candidate.table_url);
  assert.ok(table, `${context} treats unknown table ${candidate.table_url} as resolved`);
  if (candidate.group_key == null) return table.course_codes;
  const matchingGroups = table.groups.filter((group) => group.label === candidate.group_key);
  assert.equal(matchingGroups.length, 1, `${context} does not resolve group ${candidate.group_key} exactly once`);
  return matchingGroups[0].course_codes;
}

function feasibleByEnumeration(scope, groups, constraints) {
  if (groups.length > 15) return { status: "not_proven", diagnostic: "Exact group-assignment feasibility exceeds 15 groups." };
  const capacities = groups.map((group) => group.expandedCodes.size);
  const counts = new Array(groups.length).fill(0);
  const groupIndex = new Map(groups.map((group, index) => [group.id, index]));
  const overall = constraints.find((constraint) => constraint.target_group_ids.length === groups.length);
  const totalLimit = overall?.effectiveMax ?? capacities.reduce((sum, value) => sum + value, 0);
  const satisfies = () => constraints.every((constraint) => {
    const count = constraint.target_group_ids.reduce((total, id) => total + counts[groupIndex.get(id)], 0);
    return count >= constraint.min && count <= constraint.effectiveMax;
  });
  const hasDistinctAssignment = () => {
    for (let mask = 1; mask < (1 << groups.length); mask += 1) {
      let requested = 0;
      const available = new Set();
      for (let index = 0; index < groups.length; index += 1) {
        if (!(mask & (1 << index))) continue;
        requested += counts[index];
        for (const code of groups[index].expandedCodes) available.add(code);
      }
      if (requested > available.size) return false;
    }
    return true;
  };
  const search = (index, total) => {
    if (total > totalLimit) return false;
    if (index === groups.length) return satisfies() && hasDistinctAssignment();
    for (let count = 0; count <= Math.min(capacities[index], totalLimit - total); count += 1) {
      counts[index] = count;
      if (search(index + 1, total + count)) return true;
    }
    return false;
  };
  return search(0, 0)
    ? { status: "proven_feasible", diagnostic: null }
    : { status: "impossible", diagnostic: `No unique-course assignment satisfies ${scope.id}.` };
}

export function validateSelectionScope(scope, { catalogueCodes = null, tableRegistry = null } = {}) {
  assert.equal(scope.type, "selection_scope", "Expected a selection_scope fixture");
  validateId(scope.id, "Selection scope");
  assert.equal(scope.counting?.unit, "unique_course", `${scope.id} must define its counting unit`);
  assert.equal(scope.counting?.identity, "course_code", `${scope.id} must identify unique courses by course code`);
  assert.equal(scope.counting?.overlap_rule, "exclusive_group_assignment", `${scope.id} must define an unambiguous overlap rule`);
  assert.ok(Array.isArray(scope.groups) && scope.groups.length > 0, `${scope.id} has no candidate groups`);
  assert.ok(Array.isArray(scope.constraints) && scope.constraints.length > 0, `${scope.id} has no cardinality constraints`);
  assert.ok(scope.provenance?.source_url && scope.provenance?.evidence_id, `${scope.id} lacks deterministic provenance`);

  const allIds = new Set([scope.id]);
  const registerId = (id, context) => {
    validateId(id, context);
    assert.ok(!allIds.has(id), `${scope.id} reuses stable identity ${id}`);
    allIds.add(id);
  };

  const groupIds = new Set();
  const isPhysics = scope.provenance.source_url === "https://www.torontomu.ca/calendar/2026-2027/minors/physics_minor/";
  if (isPhysics) assert.ok(scope.groups.find((group) => group.id === "physics-group-1")?.paired_alternatives,
    "Physics introductory requirement must preserve both official pairs.");
  const groups = scope.groups.map((group) => {
    registerId(group.id, `${scope.id} group`);
    groupIds.add(group.id);
    assert.ok(allowedGroupRoles.has(group.role), `${group.id} has an unknown role`);
    assert.ok(Array.isArray(group.candidates) && group.candidates.length > 0, `${group.id} is an empty candidate group`);
    const expandedCodes = new Set();
    for (const candidate of group.candidates) {
      registerId(candidate.id, `${group.id} candidate`);
      for (const code of expandCandidate(candidate, group.id, { catalogueCodes, tableRegistry })) {
        assert.ok(!catalogueCodes || catalogueCodes.has(code), `${group.id} table expands to unknown course ${code}`);
        expandedCodes.add(code);
      }
    }
    assert.ok(expandedCodes.size > 0, `${group.id} has no resolved candidates`);
    if (group.paired_alternatives) {
      const rule = group.paired_alternatives;
      assert.ok(isPhysics && group.id === "physics-group-1", "Unexpected paired requirement.");
      assert.deepEqual(rule.options, [
        { context: "science", course_codes: ["PCS 120", "PCS 130"] },
        { context: "engineering", course_codes: ["PCS 125", "PCS 211"] },
      ], "Physics introductory pairs must match TMU's calendar.");
      assert.deepEqual(expandedCodes, new Set(rule.options.flatMap((option) => option.course_codes)));
      assert.match(rule.note, /Engineering students will take PCS 125 and PCS 211\. Science students will take PCS 120 and PCS 130\./);
      assert.equal(rule.provenance?.source_url, scope.provenance.source_url);
    }
    return { ...group, expandedCodes };
  });

  const constraints = scope.constraints.map((constraint) => {
    registerId(constraint.id, `${scope.id} constraint`);
    assert.equal(constraint.type, "cardinality", `${constraint.id} has an unknown constraint type`);
    assert.ok(allowedModes.has(constraint.mode), `${constraint.id} has an unknown cardinality mode`);
    assert.ok(Number.isInteger(constraint.min) && constraint.min >= 0, `${constraint.id} has a negative or invalid minimum`);
    assert.ok(constraint.max === null || (Number.isInteger(constraint.max) && constraint.max >= 0), `${constraint.id} has a negative or invalid maximum`);
    assert.ok(constraint.max === null || constraint.max >= constraint.min, `${constraint.id} has maximum below minimum`);
    assert.ok(Array.isArray(constraint.target_group_ids) && constraint.target_group_ids.length > 0, `${constraint.id} has an undefined counting scope`);
    assert.equal(new Set(constraint.target_group_ids).size, constraint.target_group_ids.length, `${constraint.id} repeats a target group`);
    for (const id of constraint.target_group_ids) assert.ok(groupIds.has(id), `${constraint.id} references missing group ${id}`);
    const targetGroups = groups.filter((group) => constraint.target_group_ids.includes(group.id));
    const capacity = new Set(targetGroups.flatMap((group) => [...group.expandedCodes])).size;
    const effectiveMax = constraint.max ?? capacity;
    assert.ok(effectiveMax >= constraint.min, `${constraint.id} minimum exceeds its unique candidate capacity ${capacity}`);
    assert.ok(effectiveMax <= capacity, `${constraint.id} exceeds its unique candidate capacity ${capacity}`);
    if (constraint.min === 0) {
      assert.equal(constraint.optional, true, `${constraint.id} uses zero minimum without explicit official optional-group evidence`);
      assert.match(constraint.raw_text ?? "", /minimum(?: of)? zero|no minimum|up to|no more than|maximum/i, `${constraint.id} lacks official optional or zero-minimum wording`);
    }
    if (constraint.mode === "exact") assert.ok(constraint.max !== null && constraint.min === constraint.max, `${constraint.id} has an ambiguous exact count`);
    if (constraint.mode === "minimum") assert.equal(constraint.max, null, `${constraint.id} minimum-only mode has an official maximum`);
    if (constraint.mode === "maximum") assert.equal(constraint.min, 0, `${constraint.id} maximum-only mode has a nonzero minimum`);
    return { ...constraint, effectiveMax };
  });

  for (const group of groups.filter((item) => item.role === "fixed")) {
    const exactFixed = constraints.some((constraint) => constraint.mode === "exact"
      && constraint.target_group_ids.length === 1
      && constraint.target_group_ids[0] === group.id
      && constraint.min === group.expandedCodes.size);
    assert.ok(exactFixed, `${group.id} fixed courses are not constrained as required rather than selectable choices`);
  }

  const feasibility = feasibleByEnumeration(scope, groups, constraints);
  assert.notEqual(feasibility.status, "impossible", feasibility.diagnostic);
  if (feasibility.status === "not_proven") {
    assert.equal(scope.validation?.status, "unresolved", `${scope.id} must fail closed when feasibility is not proven cheaply`);
    assert.ok(scope.validation?.diagnostic, `${scope.id} needs a feasibility diagnostic`);
  }
  return feasibility;
}
