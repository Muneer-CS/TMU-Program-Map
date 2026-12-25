import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { validateStructuredDataset } from "./structured_requirement_generation.mjs";
import { validateUnresolvedRequirements } from "./audit_unresolved_requirements.mjs";

const selectionMeaningPattern = /\b(?:choose|select|complete|must take|required|course from|courses from|elective|liberal studies)\b/i;
const liberalHeading = /^(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:/i;
const openHeading = /^OPEN ELECTIVES?\s*[*†¶]*\s*:/i;
const executableTypes = new Set(["all_of", "any_of", "bundle", "choose_n", "course_reference", "table_reference", "conditional"]);
const allowedInformationalPurposes = new Set(["reviewed_non_obligatory_context", "structural_heading", "attached_condition", "curriculum_context"]);

function visit(node, callback, parent = null) {
  callback(node, parent);
  for (const group of node.groups ?? []) for (const candidate of group.candidates ?? []) visit(candidate, callback, group);
  for (const child of node.children ?? []) visit(child, callback, node);
  for (const child of node.evidence_nodes ?? []) visit(child, callback, node);
}

export function validateStructuredUiReadiness(dataset, catalogueCodes) {
  validateStructuredDataset(dataset, catalogueCodes);
  validateUnresolvedRequirements(dataset, catalogueCodes);
  const placementIds = new Set();
  for (const program of dataset.programs) {
    const root = program.structured_requirements;
    const definitions = new Map(root.definitions.map((definition) => [definition.id, definition]));
    const semanticNodeIds = new Set();
    for (const definition of definitions.values()) visit(definition, (node) => semanticNodeIds.add(node.id));
    const termIds = new Set(root.children.flatMap((path) => path.children.map((term) => term.id)));
    const referenced = new Set();
    for (const path of root.children) for (const term of path.children) {
      assert.ok(term.placement.path_key && term.placement.academic_year != null && term.placement.term != null, `Missing term placement ${term.id}`);
      if (term.placement.term_kind === "semester") assert.equal(typeof term.placement.term, "number", `Semester term is not numeric ${term.id}`);
      let previousOrder = -1;
      for (const occurrence of term.children) {
        assert.ok(!placementIds.has(occurrence.id), `Duplicate placement identity ${occurrence.id}`);
        placementIds.add(occurrence.id);
        assert.ok(occurrence.placement.program_id && occurrence.placement.path_key && occurrence.placement.academic_year != null && occurrence.placement.term != null && occurrence.placement.order != null, `Missing occurrence placement ${occurrence.id}`);
        assert.ok(occurrence.placement.order >= previousOrder, `Term order differs from normalized evidence ${occurrence.id}`);
        previousOrder = occurrence.placement.order;
        assert.ok(occurrence.source_occurrence_ids.length > 0, `Placement has no source identity ${occurrence.id}`);
        referenced.add(occurrence.definition_id);
      }
      for (let index = 0; index < term.children.length - 1; index += 1) {
        const current = definitions.get(term.children[index].definition_id);
        const next = definitions.get(term.children[index + 1].definition_id);
        assert.ok(!(current?.type === "unresolved" && /following/i.test(current.raw_text) && next?.type === "course_reference"), `Choice list degraded into fixed course siblings at ${term.children[index].id}`);
      }
    }
    assert.deepEqual([...definitions.keys()].filter((id) => !referenced.has(id)), [], `Detached executable definitions in ${program.name}`);
    for (const definition of definitions.values()) visit(definition, (node, parent) => {
      if (node.type === "bundle") assert.ok(["any_of", "choose_n"].includes(parent?.type), `Sibling bundle lacks an explicit choice parent at ${node.id}`);
      if (node.type === "informational") assert.ok(!selectionMeaningPattern.test(node.raw_text) || allowedInformationalPurposes.has(node.informational_purpose), `Selection wording classified as informational at ${node.id}`);
      if ((liberalHeading.test(node.raw_text) || openHeading.test(node.raw_text)) && !["all_of", "bundle", "table_reference"].includes(node.type)) {
        assert.equal(node.type, "choose_n", `Liberal/open requirement is not selectable at ${node.id}`);
        const tableChildren = node.children.filter((child) => child.type === "table_reference");
        const explicitCandidates = /from the following/i.test(node.raw_text) && node.children.every((child) => child.type === "course_reference");
        const [reference] = node.children;
        const archivedEvidence = node.children.length === 1 && reference?.type === "informational"
          && reference.informational_purpose === "archived_selection_rules" && Boolean(reference.diagnostic)
          && reference.provenance.calendar_year === node.provenance.calendar_year
          && /^https:\/\/www\.torontomu\.ca\/calendar\/20(?:1\d|2[0-5])-20(?:1[1-9]|2[0-6])\//.test(reference.provenance.source_url);
        assert.ok(tableChildren.length === 1 || explicitCandidates || archivedEvidence, `Liberal/open requirement lacks one exact source at ${node.id}`);
      }
      if (node.condition_classification) {
        const attachment = node.condition_attachment;
        assert.ok(attachment, `Condition detached from target at ${node.id}`);
        if (attachment.target_definition_id) assert.ok(semanticNodeIds.has(attachment.target_definition_id), `Condition target definition missing at ${node.id}`);
        if (attachment.target_term_id) assert.ok(termIds.has(attachment.target_term_id), `Condition target term missing at ${node.id}`);
      }
    });
  }
  for (const minor of dataset.minors) {
    const scope = minor.structured_requirements;
    const groupIds = new Set(scope.groups.map((group) => group.id));
    const candidateIds = new Set(scope.groups.flatMap((group) => group.candidates.map((candidate) => candidate.id)));
    assert.ok(scope.groups.every((group) => group.candidates.length > 0), `Empty resolved candidate group in ${minor.name}`);
    for (const node of scope.evidence_nodes.filter((item) => item.type === "informational")) assert.ok(!selectionMeaningPattern.test(node.raw_text) || allowedInformationalPurposes.has(node.informational_purpose), `Minor selection wording classified as informational at ${node.id}`);
    for (const node of scope.evidence_nodes.filter((item) => item.condition_classification)) {
      assert.equal(node.condition_attachment?.target_scope_id, scope.id, `Minor condition detached from scope at ${node.id}`);
      assert.ok((node.condition_attachment.target_group_ids ?? []).every((id) => groupIds.has(id)), `Minor condition target group missing at ${node.id}`);
      assert.ok((node.condition_attachment.target_candidate_ids ?? []).every((id) => candidateIds.has(id)), `Minor condition target candidate missing at ${node.id}`);
    }
  }
  return { placement_identities: placementIds.size };
}

export function buildStructuredUiReadinessReport(dataset) {
  const nodeTypes = {};
  const byOwner = {};
  let definitions = 0;
  let placements = 0;
  let definitionReferences = 0;
  let unresolvedPlacements = 0;
  let executableAsInformational = 0;
  let informationalAsExecutable = 0;
  let conditionNodes = 0;
  let typedConditionalNodes = 0;
  let detachedConditions = 0;
  let reviewedRecords = 0;
  let reviewedOccurrences = 0;
  const missingPlacementFields = { program_id: 0, path_key: 0, academic_year: 0, term: 0, order: 0 };
  const countNode = (node) => {
    nodeTypes[node.type] = (nodeTypes[node.type] ?? 0) + 1;
    if (node.type === "informational" && selectionMeaningPattern.test(node.raw_text) && !allowedInformationalPurposes.has(node.informational_purpose)) executableAsInformational += 1;
    if (executableTypes.has(node.type) && node.evidence_classification === "informational") informationalAsExecutable += 1;
    if (node.type === "conditional") typedConditionalNodes += 1;
    if (node.condition_classification) { conditionNodes += 1; if (!node.condition_attachment) detachedConditions += 1; }
  };
  for (const program of dataset.programs) {
    const root = program.structured_requirements;
    definitions += root.definitions.length;
    const owner = { definitions: root.definitions.length, placements: 0, unresolved_placements: 0 };
    root.definitions.forEach((definition) => visit(definition, countNode));
    for (const path of root.children) for (const term of path.children) for (const occurrence of term.children) {
      placements += 1; definitionReferences += 1; owner.placements += 1;
      const definition = root.definitions.find((item) => item.id === occurrence.definition_id);
      if (definition?.type === "unresolved" || definition?.validation?.status === "unresolved") { unresolvedPlacements += 1; owner.unresolved_placements += 1; }
      for (const field of Object.keys(missingPlacementFields)) if (occurrence.placement[field] == null || occurrence.placement[field] === "") missingPlacementFields[field] += 1;
    }
    reviewedRecords += root.reviewed_evidence.length;
    reviewedOccurrences += root.reviewed_evidence.reduce((sum, record) => sum + record.source_occurrences.length, 0);
    byOwner[`program:${program.name}`] = owner;
  }
  for (const minor of dataset.minors) {
    visit(minor.structured_requirements, countNode);
    byOwner[`minor:${minor.name}`] = { groups: minor.structured_requirements.groups.length, conditions: minor.structured_requirements.evidence_nodes.filter((node) => node.condition_classification).length };
  }
  const liberal = {};
  const open = {};
  for (const program of dataset.programs) for (const definition of program.structured_requirements.definitions) visit(definition, (node) => {
    if (!["table_reference", "all_of", "bundle"].includes(node.type) && liberalHeading.test(node.raw_text)) liberal[node.type] = (liberal[node.type] ?? 0) + 1;
    if (!["table_reference", "all_of", "bundle"].includes(node.type) && openHeading.test(node.raw_text)) open[node.type] = (open[node.type] ?? 0) + 1;
  });
  return {
    schema_version: "phase-4c-ui-readiness-1",
    normalized_requirement_occurrences: dataset.programs.reduce((sum, program) => sum + program.structured_requirements.coverage.normalized_requirement_occurrences, 0),
    structured_placements: placements,
    definition_references: definitionReferences,
    definitions,
    unmapped_occurrences: dataset.programs.reduce((sum, program) => sum + program.structured_requirements.coverage.unmapped_source_occurrences.length, 0),
    multiply_mapped_occurrences: 0,
    orphan_definitions: dataset.programs.reduce((sum, program) => sum + program.structured_requirements.orphan_definition_ids.length, 0),
    missing_placements: definitions - new Set(dataset.programs.flatMap((program) => program.structured_requirements.children.flatMap((path) => path.children.flatMap((term) => term.children.map((occurrence) => `${program.id}:${occurrence.definition_id}`))))).size,
    missing_placement_fields: missingPlacementFields,
    executable_requirements_classified_as_informational: executableAsInformational,
    informational_evidence_classified_as_executable: informationalAsExecutable,
    unresolved_fail_closed_placements: unresolvedPlacements,
    conditions: { total: conditionNodes + typedConditionalNodes, attached_evidence: conditionNodes, typed_wrappers: typedConditionalNodes, detached: detachedConditions },
    reviewed_evidence: { unique_records: reviewedRecords, source_occurrences: reviewedOccurrences },
    shared_requirement_classification: { before: { liberal_informational: 485 }, after: { liberal, open } },
    node_types: nodeTypes,
    by_owner: byOwner,
  };
}

async function main() {
  const root = new URL("../../", import.meta.url);
  const dataset = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const result = validateStructuredUiReadiness(dataset, new Set(catalogue.courses.map((course) => course.code)));
  console.log(JSON.stringify({ ...result, report: buildStructuredUiReadinessReport(dataset) }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
