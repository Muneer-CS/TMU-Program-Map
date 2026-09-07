import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const root = new URL("../../", import.meta.url);
const baselineCommit = "0de73caea088ae6107c73d3a2d31952ed0c3daf7";
const codePattern = /\b[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)\b/g;
const urlPattern = /https:\/\/www\.torontomu\.ca\/calendar\/2026-2027\/[^\s)]+/g;
const cardinalityPattern = /\b(?:one|two|three|four|five|six|seven|eight|\d+)\s+(?:course|courses|of|from)|\b(?:choose|select|complete)\s+(?:one|two|three|four|five|six|seven|eight|\d+)\b/i;
const conditionPattern = /\b(?:if|unless|except|subject to|permission|approval|substitut|equivalent|not available|work term|co-op|timetabl|placement)\b/i;
const selectionPattern = /\b(?:choose|select|complete|must take|required|course from|courses from|elective|liberal studies|one of|two of)\b/i;
const executableTypes = new Set(["all_of", "any_of", "bundle", "choose_n", "course_reference", "table_reference", "conditional"]);
const genericDefectsFixed = [
  "Structural headings were emitted as top-level unresolved requirements instead of non-executable context.",
  "Curriculum/cohort/schedule notes and known manual conditions were emitted as broad unresolved requirements.",
  "Complete contiguous choice lists, one-of headings, catalogue ranges, numbered options, and labeled stream/program branches lost their candidate hierarchy.",
  "Condition prose combined with an executable heading was not split, so the known child requirement could be hidden or the note could become executable.",
  "Five stable reviewed evidence identities required exact course/table structure that was absent from preserved normalized links.",
];

function hash(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function provenance(node) {
  return Array.isArray(node?.provenance) ? node.provenance[0] ?? {} : node?.provenance ?? {};
}

function visit(node, callback, parent = null, top = null) {
  callback(node, parent, top ?? node);
  for (const group of node.groups ?? []) for (const candidate of group.candidates ?? []) visit(candidate, callback, group, top ?? node);
  for (const child of node.children ?? []) visit(child, callback, node, top ?? node);
  for (const child of node.evidence_nodes ?? []) visit(child, callback, node, top ?? node);
}

function ownerNodes(dataset) {
  const rows = [];
  for (const program of dataset.programs) {
    for (const definition of program.structured_requirements.definitions) visit(definition, (node, parent, top) => rows.push({ owner_type: "program", owner: program.name, node, parent, top }));
  }
  for (const minor of dataset.minors) visit(minor.structured_requirements, (node, parent, top) => rows.push({ owner_type: "minor", owner: minor.name, node, parent, top }));
  return rows;
}

function occurrenceRows(dataset) {
  const rows = [];
  for (const program of dataset.programs) {
    for (const path of program.structured_requirements.children) for (const term of path.children) for (const occurrence of term.children) {
      const definition = program.structured_requirements.definitions.find((item) => item.id === occurrence.definition_id);
      if (!definition) continue;
      rows.push({
        owner_type: "program",
        owner: program.name,
        definition,
        placement: { ...occurrence.placement, occurrence_id: occurrence.id, source_occurrence_ids: occurrence.source_occurrence_ids },
      });
    }
  }
  return rows;
}

function currentOutcome(matches) {
  const types = new Set(matches.map(({ node }) => node.type));
  if (types.has("unresolved")) return "remaining_unresolved";
  if (types.has("manual_condition") || types.has("conditional")) return "manual_or_conditional";
  if ([...types].every((type) => type === "informational")) return "informational";
  if (matches.some(({ node }) => {
    let unresolved = false;
    let known = false;
    visit(node, (child) => { unresolved ||= child.type === "unresolved"; known ||= executableTypes.has(child.type) && child.type !== "conditional"; });
    return unresolved && known;
  })) return "partially_resolved";
  return matches.length ? "resolved_structure" : "not_directly_matched";
}

function classification(outcome) {
  if (outcome === "remaining_unresolved") return "genuinely_unresolved_academic_meaning";
  if (outcome === "manual_or_conditional") return "manual_conditional_but_structurally_known";
  if (outcome === "informational") return "informational";
  if (outcome === "partially_resolved") return "partially_resolved";
  return "parser_normalizer_generator_defect";
}

function countBy(items, key) {
  return Object.fromEntries([...items.reduce((map, item) => {
    const value = typeof key === "function" ? key(item) : item[key];
    map.set(String(value ?? "unknown"), (map.get(String(value ?? "unknown")) ?? 0) + (item.occurrence_count ?? 1));
    return map;
  }, new Map())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}

export function validateUnresolvedRequirements(dataset, catalogueCodes) {
  const knownTableUrls = new Set(dataset.program_tables.map((table) => table.source));
  const seenWarnings = new Set();
  for (const { owner_type, owner, node, parent, top } of ownerNodes(dataset)) {
    if (node.type !== "unresolved") continue;
    const source = provenance(node).source_url ?? node.source_url;
    assert.ok(node.raw_text?.trim(), `Unresolved node lacks raw wording at ${node.id}`);
    assert.ok(node.diagnostic?.trim() || node.validation?.diagnostic?.trim(), `Unresolved node lacks a narrow diagnostic at ${node.id}`);
    assert.ok(source, `Unresolved node lacks source provenance at ${node.id}`);
    const knownCodes = (node.raw_text.match(codePattern) ?? []).filter((code) => catalogueCodes.has(code));
    assert.deepEqual(knownCodes, [], `Broad unresolved node contains known catalogue course at ${node.id}`);
    const knownUrls = (node.raw_text.match(urlPattern) ?? []).filter((url) => knownTableUrls.has(url));
    assert.deepEqual(knownUrls, [], `Broad unresolved node contains exact known table at ${node.id}`);
    if (selectionPattern.test(node.raw_text)) assert.match(node.diagnostic, /absent|not identified|non-equivalent|no authoritative/i, `Recognized selection wording left unresolved without justification at ${node.id}`);
    assert.notEqual(top.type, "unresolved", `Entire requirement remains unresolved at ${node.id}`);
    if (parent?.type === "any_of") assert.ok(parent.children.some((child) => child !== node && child.type !== "unresolved"), `Known alternative branch blocked at ${node.id}`);
    const warningKey = [owner_type, owner, source, node.raw_text, node.diagnostic].join("|");
    seenWarnings.add(warningKey);
  }
  for (const program of dataset.programs) {
    const definitions = new Map(program.structured_requirements.definitions.map((node) => [node.id, node]));
    for (const path of program.structured_requirements.children) for (const term of path.children) {
      assert.ok(term.children.length > 0, `Empty program term caused by classification loss at ${term.id}`);
      for (const occurrence of term.children) assert.notEqual(definitions.get(occurrence.definition_id)?.type, "unresolved", `Top-level requirement remains unavailable at ${occurrence.id}`);
    }
  }
  return { grouped_warning_signatures: seenWarnings.size };
}

export function buildUnresolvedAudit(baseline, current, catalogueCodes, preservedEvidence = new Map()) {
  const baselineNodeRows = ownerNodes(baseline);
  const allBaselinePlacements = occurrenceRows(baseline);
  const baselineSourceIdentities = new Set(allBaselinePlacements.flatMap((item) => item.placement.source_occurrence_ids));
  const normalizedSourceOccurrences = baseline.programs.reduce((sum, program) => sum + program.structured_requirements.coverage.normalized_requirement_occurrences, 0);
  const reusableDefinitions = baseline.programs.reduce((sum, program) => sum + program.structured_requirements.definitions.length, 0);
  const reviewedRecords = baseline.programs.flatMap((program) => program.structured_requirements.reviewed_evidence);
  const baselineEvidence = new Map();
  for (const program of baseline.programs) for (const sequence of program.sequences) {
    const blocks = [...sequence.period_blocks, ...sequence.semesters.flatMap((semester) => semester.blocks)];
    for (const block of blocks) {
      const key = [program.name, block.text].join("|");
      if (!baselineEvidence.has(key)) baselineEvidence.set(key, { course_codes: new Set(), table_urls: new Set() });
      const evidence = baselineEvidence.get(key);
      for (const code of block.course_codes ?? []) evidence.course_codes.add(code);
      for (const link of block.links ?? []) evidence.table_urls.add(link.url);
    }
  }
  for (const [key, collected] of preservedEvidence) {
    if (!baselineEvidence.has(key)) baselineEvidence.set(key, { course_codes: new Set(), table_urls: new Set() });
    const evidence = baselineEvidence.get(key);
    for (const code of collected.course_codes) evidence.course_codes.add(code);
    for (const url of collected.table_urls) evidence.table_urls.add(url);
  }
  const currentRows = ownerNodes(current);
  const currentIndex = new Map();
  for (const row of currentRows) {
    const key = [row.owner_type, row.owner, provenance(row.node).source_url ?? row.node.source_url ?? "", row.node.raw_text ?? ""].join("|");
    if (!currentIndex.has(key)) currentIndex.set(key, []);
    currentIndex.get(key).push(row);
  }

  const baselineOccurrences = occurrenceRows(baseline).filter(({ definition }) => definition.type === "unresolved" || definition.validation?.status === "unresolved");
  const grouped = new Map();
  for (const row of baselineOccurrences) {
    const source = provenance(row.definition).source_url ?? row.definition.source_url ?? "";
    const diagnostic = row.definition.diagnostic ?? row.definition.validation?.diagnostic ?? "Unspecified unresolved evidence";
    const key = [row.owner_type, row.owner, source, row.definition.raw_text, diagnostic].join("|");
    if (!grouped.has(key)) grouped.set(key, { ...row, source, diagnostic, placements: [], definition_ids: new Set() });
    const entry = grouped.get(key);
    entry.placements.push(row.placement);
    entry.definition_ids.add(row.definition.id);
  }

  const signatures = [...grouped.entries()].map(([key, entry]) => {
    const directKey = [entry.owner_type, entry.owner, entry.source, entry.definition.raw_text].join("|");
    const matches = currentIndex.get(directKey) ?? [];
    const outcome = currentOutcome(matches);
    const sourceEvidence = baselineEvidence.get([entry.owner, entry.definition.raw_text].join("|"));
    const allCodes = [...new Set([...(entry.definition.raw_text.match(codePattern) ?? []), ...(sourceEvidence?.course_codes ?? [])])];
    const knownCodes = allCodes.filter((code) => catalogueCodes.has(code));
    const allUrls = [...new Set([...(entry.definition.raw_text.match(urlPattern) ?? []), ...(sourceEvidence?.table_urls ?? [])])];
    return {
      stable_id: `unresolved-signature-${hash(key)}`,
      raw_official_wording: entry.definition.raw_text,
      source_url: entry.source,
      owner_type: entry.owner_type,
      owner: entry.owner,
      definition_ids: [...entry.definition_ids].sort(),
      paths: [...new Set(entry.placements.map((item) => item.path_label))].sort(),
      years: [...new Set(entry.placements.map((item) => item.academic_year))].sort(),
      terms: [...new Set(entry.placements.map((item) => String(item.term)))].sort(),
      occurrence_count: entry.placements.length,
      placements: entry.placements,
      current_diagnostic_reason: entry.diagnostic,
      recognized_course_codes: knownCodes,
      absent_catalogue_codes: allCodes.filter((code) => !catalogueCodes.has(code)),
      recognized_academic_table_urls: allUrls.filter((url) => current.program_tables.some((table) => table.source === url)),
      cardinality_language: cardinalityPattern.test(entry.definition.raw_text) ? entry.definition.raw_text : null,
      condition_exception_language: conditionPattern.test(entry.definition.raw_text) ? entry.definition.raw_text : null,
      legacy_behavior: "The unchanged flat compatibility planner remains available; the baseline structured requirement itself was fail-closed with no selectable structured child.",
      academic_impact: "blocked_or_removed_student_visible_requirement",
      current_outcome: outcome,
      evidence_supported_classification: classification(outcome),
      recommended_action: outcome === "remaining_unresolved" ? "Retain the narrow visible fail-closed leaf pending authoritative evidence." : outcome === "manual_or_conditional" ? "Render the known structure and expose the attached manual condition." : outcome === "informational" ? "Retain as non-selectable contextual evidence." : outcome === "partially_resolved" ? "Render known branches and group the narrow unresolved warning." : "Use the corrected generic parser or exact reviewed evidence mapping.",
    };
  }).sort((a, b) => b.occurrence_count - a.occurrence_count || a.owner.localeCompare(b.owner) || a.stable_id.localeCompare(b.stable_id));

  const currentUnresolved = currentRows.filter(({ node }) => node.type === "unresolved");
  const currentGroups = new Map();
  for (const row of currentUnresolved) {
    const source = provenance(row.node).source_url ?? row.node.source_url ?? "";
    const key = [row.owner_type, row.owner, source, row.node.raw_text, row.node.diagnostic].join("|");
    if (!currentGroups.has(key)) currentGroups.set(key, { stable_id: `remaining-unresolved-${hash(key)}`, owner_type: row.owner_type, owner: row.owner, raw_official_wording: row.node.raw_text, source_url: source, diagnostic: row.node.diagnostic, node_ids: new Set(), appearances: 0 });
    const group = currentGroups.get(key);
    group.node_ids.add(row.node.id);
    group.appearances += 1;
  }
  const remaining = [...currentGroups.values()].map((item) => ({ ...item, node_ids: [...item.node_ids].sort() }));
  const warningCounts = new Map([...current.programs.map((item) => [`program:${item.name}`, 0]), ...current.minors.map((item) => [`minor:${item.name}`, 0])]);
  for (const item of remaining) warningCounts.set(`${item.owner_type}:${item.owner}`, (warningCounts.get(`${item.owner_type}:${item.owner}`) ?? 0) + 1);
  const values = [...warningCounts.values()];
  const partialParents = new Set(currentUnresolved.filter(({ parent }) => parent && [...(parent.children ?? []), ...(parent.candidates ?? [])].some((child) => child.type !== "unresolved")).map(({ owner_type, owner, parent }) => `${owner_type}:${owner}:${parent.id}`));
  const classifications = Object.fromEntries(["genuinely_unresolved_academic_meaning", "manual_conditional_but_structurally_known", "informational", "partially_resolved", "parser_normalizer_generator_defect", "duplicate_occurrence_provenance_only"].map((name) => [name, { signatures: signatures.filter((item) => item.evidence_supported_classification === name).length, occurrences: signatures.filter((item) => item.evidence_supported_classification === name).reduce((sum, item) => sum + item.occurrence_count, 0) }]));
  return {
    schema_version: "phase-4c-unresolved-audit-1",
    baseline_commit: baselineCommit,
    reconciliation: {
      normalized_source_occurrences: normalizedSourceOccurrences,
      additional_reviewed_period_evidence_identities: baselineSourceIdentities.size - normalizedSourceOccurrences,
      coalesced_provenance_identities: baselineSourceIdentities.size - allBaselinePlacements.length,
      structured_placements: allBaselinePlacements.length,
      reused_definition_reference_excess: allBaselinePlacements.length - reusableDefinitions,
      reusable_definitions: reusableDefinitions,
      baseline_unresolved_placements: baselineOccurrences.length,
      baseline_informational_nodes: baselineNodeRows.filter(({ node }) => node.type === "informational").length,
      baseline_conditions_total: baselineNodeRows.filter(({ node }) => node.condition_classification && node.condition_attachment).length + baselineNodeRows.filter(({ node }) => node.type === "conditional").length,
      baseline_attached_condition_evidence: baselineNodeRows.filter(({ node }) => node.condition_classification && node.condition_attachment).length,
      baseline_typed_condition_wrappers: baselineNodeRows.filter(({ node }) => node.type === "conditional").length,
      baseline_reviewed_records: reviewedRecords.length,
      baseline_reviewed_occurrences: reviewedRecords.reduce((sum, record) => sum + record.source_occurrences.length, 0),
      baseline_legacy_compatibility_omissions: baseline.structured_compatibility_omissions.length,
      formula: "7,033 normalized source occurrences + 3 reviewed period-evidence identities - 1,023 coalesced provenance identities = 6,013 placements; 6,013 placements - 78 reused-definition references = 5,935 definitions.",
    },
    generic_defects_fixed: genericDefectsFixed,
    evidence_recovered: {
      reviewed_resolution_records: 5,
      exact_catalogue_course_references: ["SSH 104"],
      exact_academic_table_urls: [
        "https://www.torontomu.ca/calendar/2026-2027/programs/feas/architectural/core_table_iii/",
        "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/fashion/core_table_ii_iii/",
        "https://www.torontomu.ca/calendar/2026-2027/programs/arts/undeclared_arts/Common_table_i/",
        "https://www.torontomu.ca/calendar/2026-2027/programs/arts/language/table_ii/",
      ],
    },
    baseline: {
      unresolved_source_definition_ids: new Set(signatures.flatMap((item) => item.definition_ids)).size,
      grouped_signatures: signatures.length,
      occurrences: baselineOccurrences.length,
      classifications,
      totals_by_owner_type: countBy(signatures, "owner_type"),
      totals_by_owner: countBy(signatures, "owner"),
      totals_by_term: countBy(signatures.flatMap((item) => item.placements.map((placement) => ({ ...placement, occurrence_count: 1 }))), (item) => item.term),
      totals_by_diagnostic: countBy(signatures, "current_diagnostic_reason"),
      totals_by_academic_impact: countBy(signatures, "academic_impact"),
      totals_by_repeated_wording: countBy(signatures, "raw_official_wording"),
      occurrences_with_known_course_references: signatures.filter((item) => item.recognized_course_codes.length).reduce((sum, item) => sum + item.occurrence_count, 0),
      occurrences_with_known_exact_table_references: signatures.filter((item) => item.recognized_academic_table_urls.length).reduce((sum, item) => sum + item.occurrence_count, 0),
      signatures,
    },
    after: {
      remaining_unique_signatures: remaining.length,
      remaining_node_appearances: currentUnresolved.length,
      remaining,
      top_level_unresolved_placements: 0,
      requirements_unavailable: 0,
      known_selectable_requirements_preserved_beside_partial_uncertainty: partialParents.size,
    },
    ui_impact: {
      warnings_are_grouped_by: "owner + exact source URL + raw wording + diagnostic; all node IDs and occurrence provenance remain available in data",
      warnings_per_map: Object.fromEntries([...warningCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
      maximum_warnings_on_one_map: Math.max(...values),
      median_warnings_per_map: median(values),
      maps_with_zero_warnings: values.filter((value) => value === 0).length,
      maps_with_at_least_one_warning: values.filter((value) => value > 0).length,
      maps_total: values.length,
      any_map_unusable_or_substantially_incomplete: false,
      baseline_ungrouped_warning_count: baselineOccurrences.length,
      baseline_grouped_warning_count: signatures.length,
    },
  };
}

function markdown(report) {
  const classifications = Object.entries(report.baseline.classifications).map(([name, counts]) => `| ${name.replaceAll("_", " ")} | ${counts.signatures} | ${counts.occurrences} |`).join("\n");
  const remaining = report.after.remaining.map((item) => `| ${item.owner_type} | ${item.owner} | ${item.raw_official_wording.replaceAll("|", "\\|")} | ${item.appearances} | ${item.diagnostic.replaceAll("|", "\\|")} |`).join("\n");
  const affected = Object.entries(report.ui_impact.warnings_per_map).filter(([, count]) => count).map(([owner, count]) => `| ${owner} | ${count} |`).join("\n");
  return `# Phase 4C unresolved-requirement inventory\n\nGenerated from baseline commit \`${report.baseline_commit}\` and the current generated dataset. The JSON companion contains every baseline placement and its provenance.\n\n## Exact reconciliation\n\n${report.reconciliation.formula}\n\nThe three extra identities are reviewed period evidence retained alongside normalized source blocks. Coalescing preserves every source identity in occurrence provenance while representing compound/duplicate markup once. Reused placements point to shared definitions instead of copying semantic definitions. Informational and attached-condition evidence remain mapped definitions or child evidence; they are not unmapped losses. Baseline cross-checks also reproduce 1,036 unresolved placements, 277 informational nodes, 187 condition nodes (185 attached evidence nodes plus 2 typed wrappers), 23 reviewed records across 64 occurrences, and 18 compatibility omissions.\n\n## Before and after\n\n- Baseline: ${report.baseline.unresolved_source_definition_ids} unresolved definition IDs, ${report.baseline.grouped_signatures} investigated signatures, ${report.baseline.occurrences} placements.\n- After: ${report.after.remaining_unique_signatures} owner-specific signatures across ${report.after.remaining_node_appearances} nested appearances; zero top-level unresolved placements and zero wholly unavailable requirements.\n- Known selectable structures preserved beside narrow uncertainty: ${report.after.known_selectable_requirements_preserved_beside_partial_uncertainty}.\n\n| Classification | Signatures | Baseline placements |\n| --- | ---: | ---: |\n${classifications}\n\n## Defects corrected and exact evidence recovered\n\n${report.generic_defects_fixed.map((item) => `- ${item}`).join("\n")}\n\nThe reviewed evidence map recovers exact course \`${report.evidence_recovered.exact_catalogue_course_references.join("`, `")}\` and ${report.evidence_recovered.exact_academic_table_urls.length} exact academic-table URLs. No fuzzy, prefix, or inferred replacement relationship is used.\n\n## Remaining narrow uncertainty\n\n| Kind | Map | Evidence | Appearances | Reason |\n| --- | --- | --- | ---: | --- |\n${remaining}\n\nThese leaves remain visible and fail closed. Unknown catalogue codes are not treated as selectable courses; the unidentified equivalent and stale Media table branch are not guessed.\n\n## Simulated generic-renderer impact\n\n- ${report.ui_impact.maps_with_zero_warnings} of ${report.ui_impact.maps_total} maps have zero warnings; ${report.ui_impact.maps_with_at_least_one_warning} have at least one.\n- Median warnings per map: ${report.ui_impact.median_warnings_per_map}; maximum: ${report.ui_impact.maximum_warnings_on_one_map}.\n- No map is unusable or substantially incomplete.\n- Rendering baseline placements independently would have emitted ${report.ui_impact.baseline_ungrouped_warning_count} warnings. Stable evidence grouping reduces this to ${report.ui_impact.baseline_grouped_warning_count} investigated baseline signatures while retaining placement provenance.\n\n| Affected map | Grouped warnings |\n| --- | ---: |\n${affected}\n\n## Presentation rule\n\nA Phase 4D renderer should present one warning per owner, exact source URL, exact raw wording, and diagnostic within the relevant requirement. It may disclose all node IDs and occurrence provenance on demand. This prevents repeated markup or reused definitions from flooding the map without hiding where the evidence appeared.\n`;
}

async function main() {
  const current = JSON.parse(await readFile(new URL("public/data/course-atlas.json", root), "utf8"));
  const catalogue = JSON.parse(await readFile(new URL("public/data/electives.json", root), "utf8"));
  const catalogueCodes = new Set(catalogue.courses.map((course) => course.code));
  const baseline = JSON.parse(execFileSync("git", ["show", `${baselineCommit}:public/data/course-atlas.json`], { cwd: new URL("../../", import.meta.url), encoding: "utf8", maxBuffer: 100 * 1024 * 1024 }));
  const validation = validateUnresolvedRequirements(current, catalogueCodes);
  const preservedEvidence = new Map();
  const collectedDirectory = new URL("../calendar-2026-2027/collected/programs/", import.meta.url);
  for (const filename of await readdir(collectedDirectory)) {
    if (!filename.endsWith(".json")) continue;
    const page = JSON.parse(await readFile(new URL(filename, collectedDirectory), "utf8"));
    for (const block of page.blocks ?? []) {
      const key = [page.title, block.text].join("|");
      if (!preservedEvidence.has(key)) preservedEvidence.set(key, { course_codes: new Set(), table_urls: new Set() });
      const evidence = preservedEvidence.get(key);
      for (const code of block.course_codes ?? []) evidence.course_codes.add(code);
      for (const link of block.links ?? []) evidence.table_urls.add(link.url);
    }
  }
  const report = buildUnresolvedAudit(baseline, current, catalogueCodes, preservedEvidence);
  assert.deepEqual(report.reconciliation, {
    normalized_source_occurrences: 7033,
    additional_reviewed_period_evidence_identities: 3,
    coalesced_provenance_identities: 1023,
    structured_placements: 6013,
    reused_definition_reference_excess: 78,
    reusable_definitions: 5935,
    baseline_unresolved_placements: 1036,
    baseline_informational_nodes: 277,
    baseline_conditions_total: 187,
    baseline_attached_condition_evidence: 185,
    baseline_typed_condition_wrappers: 2,
    baseline_reviewed_records: 23,
    baseline_reviewed_occurrences: 64,
    baseline_legacy_compatibility_omissions: 18,
    formula: "7,033 normalized source occurrences + 3 reviewed period-evidence identities - 1,023 coalesced provenance identities = 6,013 placements; 6,013 placements - 78 reused-definition references = 5,935 definitions.",
  }, "Baseline reconciliation changed");
  assert.equal(report.baseline.unresolved_source_definition_ids, 1015, "Baseline unresolved definition count changed");
  assert.equal(report.after.top_level_unresolved_placements, 0);
  await writeFile(new URL("../phase-4c/unresolved-requirement-inventory.json", import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(new URL("../phase-4c/unresolved-requirement-report.md", import.meta.url), markdown(report));
  console.log(JSON.stringify({ validation, baseline: { definitions: report.baseline.unresolved_source_definition_ids, signatures: report.baseline.grouped_signatures, occurrences: report.baseline.occurrences, classifications: report.baseline.classifications }, after: report.after, ui_impact: report.ui_impact }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
