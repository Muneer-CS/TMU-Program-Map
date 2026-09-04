import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { academicTableReferences } from "../../app/academic-table-resolution.mjs";
import { validateSelectionScope } from "./selection_scope_validation.mjs";

const nodeTypes = new Set(["all_of", "any_of", "bundle", "choose_n", "selection_scope", "course_reference", "table_reference", "conditional", "informational", "obsolete_or_replaced", "unresolved"]);
const conditionPattern = /admitted|students? in|program|co-?op|if not|only|cannot|may count|may be used|prerequisite|antirequisite/i;
const coursePattern = /\b[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)\b/g;
const countWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 56) || "requirement";
}

export function stableRequirementId(prefix, ...identity) {
  const digest = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 12);
  return `${slug(prefix)}-${digest}`;
}

function provenance(sourceUrl, evidenceIdentity, status = "collected") {
  return {
    source_url: sourceUrl,
    calendar_year: "2026-2027",
    evidence_id: stableRequirementId("evidence", sourceUrl, evidenceIdentity),
    evidence_status: status,
  };
}

function validation(status = "proven", diagnostic = null) {
  return { status, diagnostic };
}

function statedCount(text, fallback = 1) {
  const match = text.match(/\b(one|two|three|four|five|six|seven|eight|\d+)\s*(?:\(\d+\))?\s+(?:course|elective|selection)/i);
  if (!match) return fallback;
  return countWords[match[1].toLowerCase()] ?? Number(match[1]);
}

function exactCourseCodes(text) {
  return [...new Set(text.match(coursePattern) ?? [])];
}

function tableChoice(rawText, urls, identity, sourceUrl) {
  const count = statedCount(rawText);
  return {
    id: stableRequirementId("choose", identity, rawText, urls),
    type: "choose_n",
    raw_text: rawText,
    selection: { minimum: count, maximum: count, distinct: true, reuse_scope: stableRequirementId("scope", identity) },
    provenance: provenance(sourceUrl, identity),
    validation: validation(),
    children: urls.map((url) => ({
      id: stableRequirementId("table", identity, url),
      type: "table_reference",
      table_url: url,
      raw_text: rawText,
      provenance: provenance(sourceUrl, [identity, url]),
      validation: validation(),
    })),
  };
}

function courseNode(code, identity, sourceUrl, catalogueCodes) {
  if (!catalogueCodes.has(code)) return {
    id: stableRequirementId("unknown-course", identity, code),
    type: "unresolved",
    raw_text: code,
    diagnostic: `Official course reference ${code} is absent from the current catalogue.`,
    provenance: provenance(sourceUrl, [identity, code], "unresolved_reference"),
    validation: validation("unresolved", "Unknown catalogue course remains unavailable."),
  };
  return {
    id: stableRequirementId("course", identity, code),
    type: "course_reference",
    course_code: code,
    raw_text: code,
    provenance: provenance(sourceUrl, [identity, code]),
    validation: validation(),
  };
}

function blockNode(block, identity, sourceUrl, tableSources, sharedSources, catalogueCodes) {
  const tableUrls = academicTableReferences(block.text, block.links ?? []).filter((url) => tableSources.has(url));
  const shared = [];
  if (/lower liberal/i.test(block.text)) shared.push(sharedSources.lower_liberal);
  if (/upper liberal/i.test(block.text)) shared.push(sharedSources.upper_liberal);
  if (/open elective/i.test(block.text)) shared.push(sharedSources.open_elective);
  const urls = [...new Set([...tableUrls, ...shared].filter(Boolean))];
  if (urls.length) return tableChoice(block.text, urls, identity, sourceUrl);

  const codes = exactCourseCodes(block.text);
  if (codes.length) {
    const children = codes.map((code) => courseNode(code, identity, sourceUrl, catalogueCodes));
    if (children.length === 1) return { ...children[0], raw_text: block.text };
    const type = /\bor\b/i.test(block.text) ? "any_of" : "all_of";
    return {
      id: stableRequirementId(type, identity, block.text), type, raw_text: block.text,
      provenance: provenance(sourceUrl, identity), validation: validation(),
      children: type === "any_of" ? children.map((child) => ({
        id: stableRequirementId("bundle", child.id), type: "bundle", raw_text: child.raw_text,
        provenance: child.provenance, validation: child.validation, children: [child],
      })) : children,
    };
  }

  const conditional = conditionPattern.test(block.text);
  return {
    id: stableRequirementId(conditional ? "unresolved-condition" : "information", identity, block.text),
    type: conditional ? "unresolved" : "informational",
    raw_text: block.text,
    ...(conditional ? { diagnostic: "Official condition is preserved but is not executable without a reviewed predicate." } : {}),
    provenance: provenance(sourceUrl, identity, conditional ? "condition_unresolved" : "collected"),
    validation: validation(conditional ? "unresolved" : "proven", conditional ? "No condition was inferred from prose." : null),
  };
}

function reviewedLinkedNode(record, tableSources, catalogueCodes, override) {
  const base = {
    id: record.id,
    type: record.classification.primary,
    raw_text: override?.raw_text ?? record.raw_text,
    placement: record.placement,
    provenance: provenance(record.program.url, record.id, record.confidence),
    validation: validation(record.confidence, record.confidence === "partially_proven" ? record.reasoning : null),
  };
  if (["informational", "unresolved"].includes(base.type)) return { ...base, links: record.links };
  const children = [];
  for (const code of [...new Set([...exactCourseCodes(record.raw_text), ...(override?.course_codes ?? [])])]) children.push(courseNode(code, record.id, record.program.url, catalogueCodes));
  for (const link of record.links) {
    if (!tableSources.has(link.url)) {
      children.push({ id: stableRequirementId("unknown-table", record.id, link.url), type: "unresolved", raw_text: link.label, diagnostic: "Exact table URL is not canonical.", provenance: provenance(record.program.url, [record.id, link.url], "unresolved_reference"), validation: validation("unresolved", "Unknown table remains unavailable.") });
      continue;
    }
    children.push(tableChoice(record.raw_text, [link.url], [record.id, link.url], record.program.url));
  }
  if (/or equivalent/i.test(record.raw_text) || override?.unresolved_text) children.push({
    id: stableRequirementId("equivalent-unresolved", record.id), type: "unresolved", raw_text: "or equivalent",
    diagnostic: "No equivalent course is identified by the official evidence.",
    provenance: provenance(record.program.url, [record.id, "or equivalent"], "partially_proven"), validation: validation("unresolved", "Manual equivalency decision required."),
  });
  if (base.type === "choose_n") return { ...base, selection: { minimum: statedCount(record.raw_text), maximum: statedCount(record.raw_text), distinct: true }, children };
  if (base.type === "conditional") return { ...base, predicate: { context_key: "program_path", operator: "requires_reviewed_match", value: record.placement.path }, context_resolution: "manual_until_phase_4d", children };
  return { ...base, children };
}

function conditionClassification(text) {
  if (/antirequisite|prerequisites?.*more than 6/i.test(text)) return { category: "informational", execution: "none" };
  if (/if not.*required|students in .*program.*maximum|cannot use|used in place|may therefore be used in place|engineering students|science students/i.test(text)) return { category: "fully_enforceable_from_tracked_data", execution: "deferred_to_phase_4d" };
  if (/maximum|minimum|at least|up to|no more than/i.test(text)) return { category: "structurally_representable_requires_future_user_context", execution: "manual" };
  if (conditionPattern.test(text)) return { category: "partially_resolved", execution: "manual" };
  return { category: "unresolved", execution: "none" };
}

export function buildMinorStructuredRequirements(minor, audit, catalogueCodes) {
  const candidateGroups = [];
  const evidenceNodes = [];
  const sourceUrl = minor.evidence.source_url;
  minor.curriculum_groups.forEach((group, sourceIndex) => {
    const reviewed = audit.groups[sourceIndex];
    assert.equal(reviewed?.official_wording, group.label, `Minor audit order changed for ${minor.name}`);
    if (!reviewed || ["condition_or_exception", "informational_overlay", "structural_heading", "candidate_normalization_gap"].includes(reviewed.pattern)) {
      const isCondition = reviewed?.pattern === "condition_or_exception";
      evidenceNodes.push({
        id: reviewed?.id ?? stableRequirementId("minor-evidence", minor.name, group.label),
        type: reviewed?.pattern === "candidate_normalization_gap" ? "unresolved" : "informational",
        raw_text: group.label,
        ...(isCondition ? { condition_classification: conditionClassification(group.label) } : { evidence_classification: reviewed?.pattern ?? "unreviewed" }),
        provenance: provenance(sourceUrl, [minor.name, group.label], reviewed?.pattern ?? "unreviewed"),
        validation: validation(reviewed?.pattern === "candidate_normalization_gap" ? "unresolved" : "proven"),
      });
      if (isCondition) for (const option of group.options.filter((item) => item.course_codes.length > 0)) {
        const unknownCodes = option.course_codes.filter((code) => !catalogueCodes.has(code));
        evidenceNodes.push({
          id: stableRequirementId("minor-condition-reference", minor.name, group.label, option.text),
          type: unknownCodes.length ? "unresolved" : "informational",
          raw_text: option.text,
          referenced_course_codes: option.course_codes,
          evidence_classification: "condition_candidate_reference",
          ...(unknownCodes.length ? { diagnostic: `Unknown referenced courses: ${unknownCodes.join(", ")}` } : {}),
          provenance: provenance(sourceUrl, [minor.name, group.label, option.text], "condition_candidate_reference"),
          validation: validation(unknownCodes.length ? "unresolved" : "proven", unknownCodes.length ? "Condition reference is absent from the current catalogue." : null),
        });
      }
      return;
    }
    if (!group.options.length) return;
    const candidates = [];
    for (const option of group.options) for (const code of option.course_codes) {
      if (!catalogueCodes.has(code)) {
        evidenceNodes.push(courseNode(code, [minor.name, group.label, option.text], sourceUrl, catalogueCodes));
        continue;
      }
      candidates.push({ id: stableRequirementId("candidate", minor.name, group.label, option.text, code), type: "course_reference", course_code: code, raw_text: option.text, provenance: provenance(sourceUrl, [minor.name, group.label, option.text, code]), validation: validation() });
    }
    const uniqueCandidates = [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()];
    if (!uniqueCandidates.length) {
      evidenceNodes.push({ id: reviewed.id, type: "unresolved", raw_text: group.label, diagnostic: "No resolved catalogue candidates remain.", provenance: provenance(sourceUrl, reviewed.id, "unresolved"), validation: validation("unresolved") });
      return;
    }
    const fixed = (reviewed.pattern === "fixed_requirements" && group.options.every((option) => option.course_codes.length === 1) && reviewed.constraint?.min === uniqueCandidates.length)
      || (/required/i.test(group.label) && uniqueCandidates.length <= (reviewed.constraint?.min ?? 0));
    candidateGroups.push({ id: reviewed.id, role: fixed ? "fixed" : "selectable", raw_text: group.label, source_index: sourceIndex, candidates: uniqueCandidates, provenance: provenance(sourceUrl, reviewed.id) });
    if (conditionPattern.test(group.label) && /students?|cannot|prerequisite|antirequisite|if not|only/i.test(group.label)) {
      evidenceNodes.push({ id: stableRequirementId("embedded-minor-condition", minor.name, group.label), type: "informational", raw_text: group.label, condition_classification: conditionClassification(group.label), provenance: provenance(sourceUrl, [minor.name, group.label, "embedded-condition"]), validation: validation() });
    }
  });

  const constraints = [];
  for (const [reviewedIndex, reviewed] of audit.groups.entries()) {
    if (!reviewed.constraint) continue;
    let targets = candidateGroups.some((group) => group.id === reviewed.id) ? [reviewed.id] : [];
    if (reviewed.pattern === "parent_total_wrapper") {
      targets = candidateGroups.filter((group) => group.source_index > reviewedIndex).map((group) => group.id);
    }
    if (targets.length && reviewed.constraint.min > new Set(candidateGroups.filter((group) => targets.includes(group.id)).flatMap((group) => group.candidates.map((candidate) => candidate.course_code))).size) {
      for (const group of candidateGroups.filter((group) => group.source_index > reviewedIndex && !targets.includes(group.id))) {
        targets.push(group.id);
        const capacity = new Set(candidateGroups.filter((candidateGroup) => targets.includes(candidateGroup.id)).flatMap((candidateGroup) => candidateGroup.candidates.map((candidate) => candidate.course_code))).size;
        if (capacity >= reviewed.constraint.min) break;
      }
    }
    if (!targets.length) continue;
    const min = reviewed.constraint.min;
    const max = reviewed.constraint.max;
    constraints.push({
      id: stableRequirementId("constraint", minor.name, reviewed.id, targets), type: "cardinality",
      mode: reviewed.constraint.mode, min, max,
      ...(min === 0 ? { optional: true } : {}), target_group_ids: targets,
      raw_text: reviewed.official_wording, provenance: provenance(sourceUrl, [reviewed.id, "constraint"]),
    });
  }
  const allGroupIds = candidateGroups.map((group) => group.id);
  constraints.push({ id: stableRequirementId("overall-six", minor.name), type: "cardinality", mode: "exact", min: minor.required_course_count, max: minor.required_course_count, target_group_ids: allGroupIds, raw_text: audit.overall_constraint.raw_text, provenance: provenance(sourceUrl, [minor.name, "overall"]) });
  for (const group of candidateGroups.filter((group) => group.role === "fixed")) {
    const fixedCount = new Set(group.candidates.map((candidate) => candidate.course_code)).size;
    if (!constraints.some((constraint) => constraint.mode === "exact" && constraint.target_group_ids.length === 1 && constraint.target_group_ids[0] === group.id && constraint.min === fixedCount)) {
      constraints.push({ id: stableRequirementId("fixed", minor.name, group.id), type: "cardinality", mode: "exact", min: fixedCount, max: fixedCount, target_group_ids: [group.id], raw_text: group.raw_text, provenance: provenance(sourceUrl, [group.id, "fixed"]) });
    }
  }
  for (const text of audit.count_conditions) {
    if (audit.groups.some((group) => group.official_wording === text)) continue;
    if (evidenceNodes.some((node) => node.raw_text === text)) continue;
    evidenceNodes.push({ id: stableRequirementId("minor-condition", minor.name, text), type: "informational", raw_text: text, condition_classification: conditionClassification(text), provenance: provenance(sourceUrl, [minor.name, text]), validation: validation() });
  }
  return {
    id: stableRequirementId("minor-selection-scope", minor.name, sourceUrl), type: "selection_scope",
    raw_text: audit.overall_constraint.raw_text,
    counting: { unit: "unique_course", identity: "course_code", overlap_rule: "exclusive_group_assignment" },
    groups: candidateGroups.map((group) => {
      const publicGroup = { ...group };
      delete publicGroup.source_index;
      return publicGroup;
    }), constraints, evidence_nodes: evidenceNodes,
    provenance: provenance(sourceUrl, [minor.name, "selection-scope"]), validation: validation(),
  };
}

export function buildProgramStructuredRequirements(program, { tableSources, sharedSources, catalogueCodes, linkedRecords, linkedOverrides = new Map() }) {
  const reviewedKeys = new Set(linkedRecords.map((record) => JSON.stringify([record.placement.period, record.raw_text])));
  const sequenceNodes = program.sequences.map((sequence) => {
    const containers = sequence.semesters.length ? sequence.semesters.map((semester) => ({ term: semester.number, blocks: semester.blocks })) : [{ term: null, blocks: sequence.period_blocks }];
    const children = [];
    const seen = new Set();
    for (const container of containers) {
      for (const block of container.blocks) {
        const signature = JSON.stringify([container.term, block.text, block.links ?? []]);
        if (seen.has(signature) || reviewedKeys.has(JSON.stringify([sequence.period, block.text]))) continue;
        seen.add(signature);
        children.push(blockNode(block, [program.id, sequence.id, sequence.period, container.term, signature], program.source, tableSources, sharedSources, catalogueCodes));
      }
    }
    return { id: stableRequirementId("program-sequence", program.id, sequence.id, sequence.period, sequence.path_key), type: "all_of", raw_text: sequence.period, placement: { program_id: program.id, path_key: sequence.path_key, period: sequence.period, term: null, order: 0 }, provenance: provenance(program.source, [sequence.id, sequence.period]), validation: validation(), children };
  }).filter((node) => node.children.length > 0);
  const linkedNodes = linkedRecords.map((record) => reviewedLinkedNode(record, tableSources, catalogueCodes, linkedOverrides.get(record.id)));
  return { id: stableRequirementId("program-requirements", program.id, program.source), type: "all_of", raw_text: program.title, provenance: provenance(program.source, program.id), validation: validation(), children: sequenceNodes, reviewed_linked_prose: linkedNodes };
}

export function buildReviewedMediaSemesterEight(groups, { sourceUrl, tableUrl, catalogueCodes }) {
  return {
    id: "media-sem8-reviewed-requirements", type: "all_of", raw_text: "Media Production eighth-semester reviewed requirement groups",
    provenance: provenance(sourceUrl, "media-sem8-reviewed-requirements"), validation: validation(),
    children: groups.map((group) => ({
      id: group.id, type: "any_of", raw_text: group.raw_text, provenance: provenance(sourceUrl, group.id), validation: validation(),
      children: group.options.map((option) => ({
        id: option.id, type: "bundle", raw_text: option.raw_text, provenance: provenance(sourceUrl, option.id), validation: validation(),
        children: [
          ...option.fixed_courses.map((code) => courseNode(code, option.id, sourceUrl, catalogueCodes)),
          tableChoice(option.raw_text, [tableUrl], [option.id, "table"], sourceUrl),
        ],
      })),
    })),
  };
}

export function hydrateReviewedTree(root, inherited = {}) {
  const sourceUrl = root.provenance?.source_url ?? inherited.provenance?.source_url ?? root.source_url;
  const current = {
    ...root,
    raw_text: root.raw_text ?? root.label ?? inherited.raw_text ?? root.id,
    provenance: { ...inherited.provenance, ...root.provenance, source_url: sourceUrl, evidence_id: root.provenance?.evidence_id ?? stableRequirementId("evidence", sourceUrl, root.id) },
    validation: root.validation ?? inherited.validation ?? validation(),
  };
  current.children = (root.children ?? []).map((child) => hydrateReviewedTree(child, current));
  return current;
}

export function validateStructuredDataset(dataset, catalogueCodes) {
  const tableRegistry = new Map(dataset.program_tables.map((table) => [table.source, table]));
  for (const shared of Object.values(dataset.shared_requirements)) tableRegistry.set(shared.source, { course_codes: shared.course_codes ?? [...catalogueCodes], groups: [] });
  let structuredIds = 0;
  const walk = (node, ancestors = new Set(), graphIds = new Set()) => {
    assert.ok(nodeTypes.has(node.type), `Unknown structured node type ${node.type}`);
    assert.match(node.id ?? "", /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Missing or nondeterministic structured ID`);
    assert.ok(!ancestors.has(node), `Structured requirement cycle at ${node.id}`);
    assert.ok(!graphIds.has(node.id), `Duplicate structured ID ${node.id}`);
    graphIds.add(node.id);
    structuredIds += 1;
    assert.ok(node.raw_text != null && node.provenance?.source_url && node.provenance?.evidence_id && node.validation?.status, `Lost wording or provenance at ${node.id}`);
    const children = node.children ?? [];
    if (["course_reference", "table_reference", "informational", "unresolved"].includes(node.type)) assert.equal(children.length, 0, `Leaf node has children at ${node.id}`);
    if (["all_of", "any_of", "bundle", "choose_n", "conditional"].includes(node.type)) assert.ok(children.length > 0, `Empty composite node at ${node.id}`);
    if (node.type === "any_of") assert.ok(children.every((child) => child.type === "bundle"), `any_of has an unwrapped alternative at ${node.id}`);
    if (node.type === "course_reference") assert.ok(catalogueCodes.has(node.course_code), `Unknown resolved course ${node.course_code}`);
    if (node.type === "table_reference") assert.ok(tableRegistry.has(node.table_url), `Unknown resolved table ${node.table_url}`);
    if (["informational", "unresolved"].includes(node.type)) { assert.notEqual(node.selectable, true, `${node.type} node ${node.id} cannot be selectable`); assert.notEqual(node.completed, true, `${node.type} node ${node.id} cannot be complete`); }
    if (node.completed === true) assert.ok(node.validation.status === "proven" && children.every((child) => child.completed !== false && !["unresolved"].includes(child.type)), `Incomplete or unresolved node reported complete at ${node.id}`);
    if (node.type === "conditional") assert.notEqual(node.context_resolution, "satisfied", `Condition assumed satisfied at ${node.id}`);
    if (node.type === "choose_n") assert.ok(node.children?.length && node.selection.minimum >= 1 && node.selection.maximum >= node.selection.minimum, `Invalid choice ${node.id}`);
    for (const child of children) walk(child, new Set(ancestors).add(node), graphIds);
    for (const child of node.reviewed_linked_prose ?? []) walk(child, new Set(ancestors).add(node), graphIds);
    for (const child of node.reviewed_hierarchies ?? []) walk(child, new Set(ancestors).add(node), graphIds);
  };
  for (const program of dataset.programs) {
    try { walk(program.structured_requirements); } catch (error) { throw new Error(`${program.name}: ${error.message}`, { cause: error }); }
  }
  for (const minor of dataset.minors) {
    try { validateSelectionScope(minor.structured_requirements, { catalogueCodes, tableRegistry }); } catch (error) { throw new Error(`${minor.name}: ${error.message}`, { cause: error }); }
    for (const group of minor.structured_requirements.groups) for (const candidate of group.candidates) {
      assert.ok(candidate.raw_text && candidate.provenance?.source_url, `Lost minor candidate evidence ${candidate.id}`);
    }
  }
  for (const table of dataset.program_tables) {
    const graphIds = new Set();
    for (const candidate of table.structured_candidates ?? []) walk(candidate, new Set(), graphIds);
    for (const candidate of table.structured_candidates ?? []) {
      if (candidate.type === "conditional") {
        assert.equal(candidate.context_resolution, "manual_until_phase_4d", `Conditional table candidate is not fail-closed in ${table.source}`);
        for (const child of candidate.children) assert.ok(!table.course_codes.includes(child.course_code), `Conditional ${child.course_code} leaked into legacy table output`);
      }
    }
  }
  return { structured_ids: structuredIds };
}

export function summarizeStructuredDataset(dataset) {
  const counts = {};
  let constraints = 0;
  let conditions = 0;
  let unresolved = 0;
  const visit = (node) => {
    counts[node.type] = (counts[node.type] ?? 0) + 1;
    if (node.type === "conditional" || node.condition_classification) conditions += 1;
    if (node.type === "unresolved" || node.validation?.status === "unresolved") unresolved += 1;
    constraints += node.constraints?.length ?? 0;
    for (const group of node.groups ?? []) for (const candidate of group.candidates) visit(candidate);
    for (const child of node.children ?? []) visit(child);
    for (const child of node.evidence_nodes ?? []) visit(child);
    for (const child of node.reviewed_linked_prose ?? []) visit(child);
    for (const child of node.reviewed_hierarchies ?? []) visit(child);
  };
  dataset.programs.forEach((program) => visit(program.structured_requirements));
  dataset.minors.forEach((minor) => visit(minor.structured_requirements));
  dataset.program_tables.forEach((table) => table.structured_candidates?.forEach(visit));
  return { node_types: counts, selection_scopes: counts.selection_scope ?? 0, constraints, conditions, unresolved };
}
