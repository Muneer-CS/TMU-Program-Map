import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { academicTableReferences } from "../../app/academic-table-resolution.mjs";
import { validateSelectionScope } from "./selection_scope_validation.mjs";

const nodeTypes = new Set(["all_of", "any_of", "bundle", "choose_n", "selection_scope", "requirement_occurrence", "course_reference", "table_reference", "conditional", "manual_condition", "informational", "obsolete_or_replaced", "unresolved"]);
const conditionPattern = /admitted|students? in|program|co-?op|if not|not previously taken|only|cannot|may count|may be used|prerequisite|antirequisite/i;
const coursePattern = /\b[A-Z]{2,4} (?:\d{3}|\d{2}[A-Z](?:\/[A-Z])?)\b/g;
const countWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const selectionMeaningPattern = /\b(?:choose|select|complete|must take|required|course from|courses from|elective|liberal studies)\b/i;
const unresolvedResolutions = JSON.parse(readFileSync(new URL("../phase-4c/unresolved-reviewed-resolutions.json", import.meta.url), "utf8")).records;

function exactEvidenceResolution(sourceUrl, rawText) {
  return unresolvedResolutions.find((record) => record.program_url === sourceUrl && record.raw_texts.includes(rawText)) ?? null;
}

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
    calendar_year: sourceUrl.match(/\/calendar\/(\d{4}-\d{4})\//)?.[1] ?? "2026-2027",
    evidence_id: stableRequirementId("evidence", sourceUrl, evidenceIdentity),
    evidence_status: status,
  };
}

function validation(status = "proven", diagnostic = null) {
  return { status, diagnostic };
}

function statedCount(text, fallback = 1) {
  const match = text.match(/\b(one|two|three|four|five|six|seven|eight|\d+)\s*(?:\(\d+\))?\s+(?:(?:course|elective|selection)s?\b|of\b)/i);
  if (!match) return fallback;
  return countWords[match[1].toLowerCase()] ?? Number(match[1]);
}

export function isPassFailNote(text) {
  return /^(?:[*†‡¶]+\s*)?(?:[A-Z]{2,4}\s+\d{3}|this (?:course|test))\s+is graded\s+(?:on a\s+)?pass\/fail(?:\s+basis)?\.?$/i.test(text.trim());
}

function exactCourseCodes(text) {
  return isPassFailNote(text) ? [] : [...new Set(text.match(coursePattern) ?? [])];
}

function catalogueRangeCodes(text, catalogueCodes) {
  const match = text.match(/\bAny(?:\s+(?:one|two|three|four|five|six|seven|eight|\d+))?\s+([A-Z]{2,4})\s+courses?\s+numbered\s+between\s+\1\s+(\d{3})\s+and\s+\1\s+(\d{3})\b/i);
  if (!match) return [];
  const prefix = match[1].toUpperCase();
  const minimum = Number(match[2]);
  const maximum = Number(match[3]);
  return [...catalogueCodes].filter((code) => {
    const candidate = code.match(/^([A-Z]{2,4}) (\d{3})$/);
    return candidate && candidate[1] === prefix && Number(candidate[2]) >= minimum && Number(candidate[2]) <= maximum;
  }).sort();
}

const structuralHeadingPattern = /^(?:(?:\d+(?:st|nd|rd|th) Semester\s+)?REQUIRED\s*:|REQUIRED GROUP\s+\d+\s*:|(?:Aircraft|Avionics|Spacecraft) Stream (?:Required|Core Elective)\s*:|CORE ELECTIVE\s*:?|CORE ELECTIVE\s*[*†¶]*\s*:\s*(?:Two|Three)(?:\s*\(\d+\))? courses? (?:total )?as (?:follows|described below):)$/i;
const curriculumContextPattern = /^(?:\d+(?:st|nd|rd|th) Semester \(Offered|(?:\d+(?:st|nd|rd|th) Semester\s+)?(?:First offered|Last offered|Revised curriculum)|Full-Time,|Common to |Curriculum variations|Chemical Engineering Co-operative Program$|Revised WKT sequence|The first three years of the program provide students with a common foundation|(?:NOTE\s*:\s*)?All required courses .* prerequisites? to all required courses|Some courses have .* prerequisites|(?:NOTE\s*:\s*)?Students after the 6th semester have options|Note: Students after the 6th semester have options|¶ Not every Core Elective course will be offered|\*Required for application to dietetic practical training programs|All program transfers will be considered)/i;
const standaloneManualConditionPattern = /(?:maximum of (?:four|nine) liberal studies HST courses may be substituted|Course selection may not include|Timetabling Flexibility:|successfully complete (?:a minimum of )?three work terms in order to graduate|normally enrol in the Required Group 1 course during the term of their placement|must be successfully completed in order to be eligible to begin the co-op placements|Not available if taken as a Core Elective)/i;

function manualConditionNode(block, identity, sourceUrl, catalogueCodes) {
  const codes = exactCourseCodes(block.text);
  const range = block.text.match(/\b([A-Z]{2,4})\s+courses?\s+between\s+\1\s+(\d{3})\s+and\s+\1\s+(\d{3})\b/i);
  return {
    id: stableRequirementId("manual-condition", identity, block.text), type: "manual_condition", raw_text: block.text,
    diagnostic: "The official relationship is known, but satisfaction requires student or cross-term context not evaluated in Phase 4C.",
    condition_classification: { category: "manual_conditional_but_structurally_known", execution: "manual" },
    context_resolution: "manual_until_phase_4d",
    ...(codes.length ? {
      referenced_course_codes: codes.filter((code) => catalogueCodes.has(code)),
      unresolved_course_references: codes.filter((code) => !catalogueCodes.has(code)),
    } : {}),
    ...(range ? { course_range: { subject: range[1].toUpperCase(), minimum: Number(range[2]), maximum: Number(range[3]), relation: "excluded" } } : {}),
    provenance: provenance(sourceUrl, identity, "manual_condition"), validation: validation("partially_proven", "Manual context is required."),
  };
}

function sharedRequirementKey(text) {
  const normalized = text.replace(/\s*\(opens in new window\)\s*/gi, " ").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  if (/^(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES)\s*[*†¶]*\s*:/i.test(normalized)
    && /(?:\bTable A\b|\bLower Level Liberal Studies\b)/i.test(normalized)) return "lower_liberal";
  if (/^(?:LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:/i.test(normalized)
    && /(?:\bTable B\b|\bUpper Level Liberal Studies\b)/i.test(normalized)) return "upper_liberal";
  if (/^OPEN ELECTIVES?\s*[*†¶]*\s*:/i.test(normalized)) return "open_elective";
  return null;
}

function tableChoice(rawText, urls, identity, sourceUrl, count = statedCount(rawText)) {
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
  if (block.archived_course) return {
    id: stableRequirementId("archived-required-course", identity), type: "informational", raw_text: block.text,
    informational_purpose: "archived_required_course", referenced_course_codes: [block.archived_course],
    provenance: provenance(sourceUrl, identity, "collected"), validation: validation(),
  };
  if (block.kind === "curriculum_note") return {
    id: stableRequirementId("curriculum-note", identity), type: "informational", raw_text: block.text,
    informational_purpose: "curriculum_context",
    ...(block.links?.length ? { source_links: block.links } : {}),
    provenance: provenance(sourceUrl, identity, "curriculum_context"), validation: validation(),
  };
  if (block.archived_selection || block.reviewed_table_selection) {
    const reviewedTable = block.reviewed_table_selection;
    const { minimum, source_url: rulesUrl, reference_only: referenceOnly = Boolean(reviewedTable) } = reviewedTable ?? block.archived_selection;
    const diagnostic = reviewedTable
      ? ["Use the official table for your cohort. The planner does not apply these table rules automatically.", reviewedTable.condition].filter(Boolean).join(" ")
      : "Selection is unavailable because no authoritative list of courses has been verified for these archived rules.";
    return {
      id: stableRequirementId("archived-choice", identity, rulesUrl),
      type: "choose_n", raw_text: block.text,
      selection: { minimum, maximum: minimum, distinct: true },
      provenance: provenance(sourceUrl, identity),
      validation: validation("partially_proven", diagnostic),
      children: [{
        id: stableRequirementId("archived-choice-candidates", identity, rulesUrl),
        type: referenceOnly ? "informational" : "unresolved", raw_text: reviewedTable ? "Cohort-specific table rules" : referenceOnly ? "Archived planning rules" : "Archived Open Elective rules", diagnostic,
        ...(referenceOnly ? { informational_purpose: "archived_selection_rules" } : {}),
        ...(reviewedTable?.additional_sources?.length ? { additional_sources: reviewedTable.additional_sources } : {}),
        provenance: provenance(rulesUrl, identity, "unresolved_reference"),
        validation: referenceOnly ? validation() : validation("unresolved", diagnostic),
      }],
    };
  }
  const evidenceResolution = exactEvidenceResolution(sourceUrl, block.text);
  if (evidenceResolution?.resolution_type === "conditional_course") {
    const course = courseNode(evidenceResolution.course_code, [evidenceResolution.id, evidenceResolution.course_code], sourceUrl, catalogueCodes);
    return {
      id: evidenceResolution.id, type: "conditional", raw_text: block.text,
      predicate: { context_key: "program_path", operator: "contains", value: "co-op" }, context_resolution: "manual_until_phase_4d",
      diagnostic: evidenceResolution.diagnostic, provenance: provenance(evidenceResolution.evidence_url, evidenceResolution.id, "reviewed"),
      validation: validation(), children: [course],
    };
  }
  if (["manual_alternative_table", "manual_selection_constraint"].includes(evidenceResolution?.resolution_type)) return {
    id: stableRequirementId(evidenceResolution.id, identity), type: "manual_condition", raw_text: block.text,
    diagnostic: evidenceResolution.diagnostic,
    condition_classification: { category: evidenceResolution.resolution_type === "manual_selection_constraint" ? "fully_structured_deferred" : "partially_resolved", execution: "deferred_to_phase_4d" },
    condition_target_kind: evidenceResolution.resolution_type === "manual_alternative_table" ? "open_elective" : "term",
    context_resolution: "manual_until_phase_4d", exact_table_urls: [evidenceResolution.table_url],
    ...(evidenceResolution.constraint ? { constraint: evidenceResolution.constraint } : {}),
    provenance: provenance(evidenceResolution.evidence_url, evidenceResolution.id, "reviewed"), validation: validation("partially_proven", evidenceResolution.diagnostic),
  };
  if (evidenceResolution?.resolution_type === "table_group_all_of") return {
    id: evidenceResolution.id, type: "all_of", raw_text: block.text,
    provenance: provenance(evidenceResolution.evidence_url, evidenceResolution.id, "reviewed"), validation: validation(),
    children: evidenceResolution.groups.map((group) => {
      if (block.reviewed_table_groups) return blockNode({
        text: `One course from double-major Table I (${group})`,
        reviewed_table_selection: {
          minimum: 1, source_url: block.reviewed_table_groups.source_url,
          condition: `Use the ${group} section. ${block.reviewed_table_groups.condition}`,
        },
      }, [evidenceResolution.id, group], sourceUrl, tableSources, sharedSources, catalogueCodes);
      const choice = tableChoice(`One course from ${group}`, [evidenceResolution.table_url], [evidenceResolution.id, group], sourceUrl);
      choice.children[0].selection_filter = { group_label: group };
      return choice;
    }),
  };
  if (evidenceResolution?.resolution_type === "exact_table_option") return tableChoice(block.text, [evidenceResolution.table_url], [evidenceResolution.id, identity], sourceUrl);
  const embeddedSelectionIndex = block.text.search(/\s(?=(?:CORE ELECTIVES?|OPEN ELECTIVES?|LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:)/i);
  if (embeddedSelectionIndex > 0 && standaloneManualConditionPattern.test(block.text.slice(0, embeddedSelectionIndex))) {
    const conditionText = block.text.slice(0, embeddedSelectionIndex).trim();
    const selectionText = block.text.slice(embeddedSelectionIndex).trim();
    const selection = blockNode({ ...block, text: selectionText }, [identity, "embedded-selection", selectionText], sourceUrl, tableSources, sharedSources, catalogueCodes);
    const condition = manualConditionNode({ text: conditionText, links: [] }, [identity, "attached-condition", conditionText], sourceUrl, catalogueCodes);
    condition.condition_attachment = { target_definition_id: selection.id, context_status: condition.condition_classification.execution };
    return {
      id: stableRequirementId("all-of", identity, conditionText, selectionText), type: "all_of", raw_text: block.text,
      provenance: provenance(sourceUrl, identity), validation: validation("partially_proven", "The selection is exact and its manual condition remains attached."),
      children: [selection, condition],
    };
  }
  if (/^CORE ELECTIVES?\s*\/\s*OPEN ELECTIVES?\s*[*†¶]*\s*:/i.test(block.text)) {
    const followingHeading = block.text.slice(1).search(/\sCORE ELECTIVES?\s*[*†¶]*\s*:/i);
    if (followingHeading >= 0) {
      const split = followingHeading + 1;
      const clauses = [block.text.slice(0, split).trim(), block.text.slice(split).trim()];
      return {
        id: stableRequirementId("all-of", identity, clauses), type: "all_of", raw_text: block.text,
        provenance: provenance(sourceUrl, identity), validation: validation(),
        children: clauses.map((text, index) => blockNode({ ...block, text }, [identity, "clause", index, text], sourceUrl, tableSources, sharedSources, catalogueCodes)),
      };
    }
  }
  const headingPattern = /(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES|OPEN ELECTIVES?|CORE ELECTIVES?)\s*[*†¶]*\s*:/gi;
  const headingIndexes = [...block.text.matchAll(headingPattern)]
    .filter((match) => !(/^OPEN ELECTIVES?/i.test(match[0]) && /\/\s*$/.test(block.text.slice(0, match.index))))
    .map((match) => match.index);
  if (headingIndexes.length > 1 && headingIndexes[0] === 0) {
    const clauses = headingIndexes.map((start, index) => block.text.slice(start, headingIndexes[index + 1] ?? block.text.length).trim());
    return {
      id: stableRequirementId("all-of", identity, clauses), type: "all_of", raw_text: block.text,
      provenance: provenance(sourceUrl, identity), validation: validation(),
      children: clauses.map((text, index) => blockNode({ ...block, text }, [identity, "clause", index, text], sourceUrl, tableSources, sharedSources, catalogueCodes)),
    };
  }
  const tableUrls = academicTableReferences(block.text, block.links ?? []).filter((url) => tableSources.has(url));
  if (/^CORE ELECTIVES?\s*\/\s*OPEN ELECTIVES?\s*[*†¶]*\s*:/i.test(block.text)) {
    const openUrl = sharedSources.open_elective;
    if (tableUrls.length !== 1 || !openUrl) return {
      id: stableRequirementId("unresolved-core-open", identity, block.text), type: "unresolved", raw_text: block.text,
      diagnostic: "The combined core/open alternative does not have exactly one canonical core table and one canonical open-elective source.",
      provenance: provenance(sourceUrl, identity, "unresolved_reference"), validation: validation("unresolved", "Combined alternative remains unavailable."),
    };
    const core = tableChoice(block.text.replace(/\/\s*OPEN ELECTIVES?/i, ""), tableUrls, [identity, "core"], sourceUrl);
    const open = tableChoice("OPEN ELECTIVE: One Open Elective", [openUrl], [identity, "open"], sourceUrl);
    return {
      id: stableRequirementId("any-of", identity, "core-or-open"), type: "any_of", raw_text: block.text,
      provenance: provenance(sourceUrl, identity), validation: validation(),
      children: [core, open].map((choice, index) => ({
        id: stableRequirementId("bundle", identity, index), type: "bundle", raw_text: choice.raw_text,
        provenance: choice.provenance, validation: choice.validation, children: [choice],
      })),
    };
  }
  const sharedKey = sharedRequirementKey(block.text);
  const shared = sharedKey ? [sharedSources[sharedKey]] : [];
  const urls = [...new Set([...tableUrls, ...shared].filter(Boolean))];
  const codes = exactCourseCodes(block.text);
  if (standaloneManualConditionPattern.test(block.text.trim()) && tableUrls.length === 0) return manualConditionNode(block, identity, sourceUrl, catalogueCodes);
  if (urls.length && codes.length) {
    return {
      id: stableRequirementId("all-of", identity, block.text, urls, codes), type: "all_of", raw_text: block.text,
      provenance: provenance(sourceUrl, identity), validation: validation(),
      children: [
        ...codes.map((code) => courseNode(code, [identity, code], sourceUrl, catalogueCodes)),
        tableChoice(block.text, urls, [identity, "table-choice"], sourceUrl),
      ],
    };
  }
  if (urls.length) return tableChoice(block.text, urls, identity, sourceUrl, block.selection_count);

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
  const unresolvedSelection = selectionMeaningPattern.test(block.text);
  if (structuralHeadingPattern.test(block.text.trim())) return {
    id: stableRequirementId("structural-heading", identity, block.text), type: "informational", raw_text: block.text,
    informational_purpose: "structural_heading",
    provenance: provenance(sourceUrl, identity, "structural_heading"), validation: validation(),
  };
  if (curriculumContextPattern.test(block.text.trim())) return {
    id: stableRequirementId("curriculum-context", identity, block.text), type: "informational", raw_text: block.text,
    informational_purpose: "curriculum_context",
    ...(conditional ? { condition_classification: conditionClassification(block.text) } : {}),
    provenance: provenance(sourceUrl, identity, "curriculum_context"), validation: validation(),
  };
  if (standaloneManualConditionPattern.test(block.text.trim())) return manualConditionNode(block, identity, sourceUrl, catalogueCodes);
  return {
    id: stableRequirementId(conditional ? "unresolved-condition" : unresolvedSelection ? "unresolved-selection" : "information", identity, block.text),
    type: conditional || unresolvedSelection ? "unresolved" : "informational",
    raw_text: block.text,
    ...(conditional || unresolvedSelection ? { diagnostic: conditional ? "Official condition is preserved but is not executable without a reviewed predicate." : "Selection wording requires an explicit candidate relationship and remains fail-closed." } : {}),
    ...(conditional ? { condition_classification: conditionClassification(block.text) } : {}),
    provenance: provenance(sourceUrl, identity, conditional ? "condition_unresolved" : unresolvedSelection ? "selection_unresolved" : "collected"),
    validation: validation(conditional || unresolvedSelection ? "unresolved" : "proven", conditional ? "No condition was inferred from prose." : unresolvedSelection ? "No candidate relationship was inferred from wording alone." : null),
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
  if (["informational", "unresolved"].includes(base.type)) return { ...base, ...(base.type === "informational" ? { informational_purpose: "reviewed_non_obligatory_context" } : {}), links: record.links };
  if (base.type === "choose_n" && override?.manual_table_condition && record.links.length === 1 && tableSources.has(record.links[0].url)) {
    const choice = blockNode({
      text: record.raw_text, reviewed_table_selection: { minimum: statedCount(record.raw_text), source_url: record.links[0].url, condition: override.manual_table_condition },
    }, [record.id], record.program.url, tableSources, new Map(), catalogueCodes);
    return { ...base, selection: choice.selection, validation: choice.validation, children: choice.children };
  }
  const children = [];
  const reviewedCodes = [...new Set([...exactCourseCodes(record.raw_text), ...(override?.course_codes ?? [])])];
  if (override?.unresolved_text && reviewedCodes.length) {
    const alternatives = reviewedCodes.map((code) => {
      const course = courseNode(code, [record.id, "proven-alternative"], record.program.url, catalogueCodes);
      return { id: stableRequirementId("bundle", record.id, code), type: "bundle", raw_text: code, provenance: course.provenance, validation: course.validation, children: [course] };
    });
    const unresolved = {
      id: stableRequirementId("equivalent-unresolved", record.id), type: "unresolved", raw_text: override.unresolved_text,
      diagnostic: "No equivalent course is identified by the official evidence.",
      provenance: provenance(record.program.url, [record.id, override.unresolved_text], "partially_proven"), validation: validation("unresolved", "Manual equivalency decision required."),
    };
    alternatives.push({ id: stableRequirementId("bundle", record.id, "unresolved-equivalent"), type: "bundle", raw_text: override.unresolved_text, provenance: unresolved.provenance, validation: unresolved.validation, children: [unresolved] });
    children.push({ id: stableRequirementId("any-of", record.id, "course-or-equivalent"), type: "any_of", raw_text: `${reviewedCodes.join(" or ")} or equivalent`, provenance: provenance(record.program.url, [record.id, "course-or-equivalent"]), validation: validation("partially_proven", "Equivalent course remains unresolved."), children: alternatives });
  } else {
    for (const code of reviewedCodes) children.push(courseNode(code, record.id, record.program.url, catalogueCodes));
  }
  for (const link of record.links) {
    if (!tableSources.has(link.url)) {
      children.push({ id: stableRequirementId("unknown-table", record.id, link.url), type: "unresolved", raw_text: link.label, diagnostic: "Exact table URL is not canonical.", provenance: provenance(record.program.url, [record.id, link.url], "unresolved_reference"), validation: validation("unresolved", "Unknown table remains unavailable.") });
      continue;
    }
    if (override?.manual_table_condition) {
      children.push(blockNode({
        text: record.raw_text, reviewed_table_selection: { minimum: 1, source_url: link.url, condition: override.manual_table_condition },
      }, [record.id, link.url], record.program.url, tableSources, new Map(), catalogueCodes));
    } else {
      children.push(tableChoice(record.raw_text, [link.url], [record.id, link.url], record.program.url));
    }
  }
  if (/or equivalent/i.test(record.raw_text) && !override?.unresolved_text) children.push({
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

export function buildMinorStructuredRequirements(minor, audit, catalogueCodes, reviewedNotes = []) {
  const candidateGroups = [];
  const evidenceNodes = [];
  const rowConstraints = [];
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
        ...(reviewed?.pattern === "structural_heading" ? { informational_purpose: "structural_heading" } : {}),
        ...(reviewed?.pattern === "informational_overlay" ? { informational_purpose: "reviewed_non_obligatory_context" } : {}),
        ...(isCondition ? { informational_purpose: "attached_condition" } : {}),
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
    if (minor.name === "Accounting" && group.label === "Three (3) Required courses:") {
      const names = ["Introductory financial accounting", "Introductory management accounting", "Data analytics"];
      assert.deepEqual(group.options.map(({ course_codes }) => course_codes), [
        ["ACC 100", "ACC 110", "AFA 100"], ["ACC 406", "ACC 410", "AFA 200"], ["AFA 620"],
      ]);
      group.options.forEach(({ course_codes: codes, text }, index) => {
        const id = `${reviewed.id}-row-${index + 1}`;
        const wording = codes.length === 1 ? "Required course: Data analytics" : `Choose one: ${names[index]}`;
        const options = text.split(/\s+or\s+/i);
        assert.equal(options.length, codes.length, `Invalid alternatives in Accounting: ${text}`);
        candidateGroups.push({ id, role: codes.length === 1 ? "fixed" : "selectable", raw_text: wording,
          source_index: sourceIndex, candidates: uniqueCandidates.filter(({ course_code }) => codes.includes(course_code))
            .map((candidate) => ({ ...candidate, raw_text: options[codes.indexOf(candidate.course_code)] })),
          provenance: provenance(sourceUrl, id) });
        rowConstraints.push({ id: stableRequirementId("constraint", id), type: "cardinality", mode: "exact", min: 1, max: 1,
          target_group_ids: [id], raw_text: wording, provenance: provenance(sourceUrl, [id, "constraint"]) });
      });
      return;
    }
    const fixed = (reviewed.pattern === "fixed_requirements" && group.options.every((option) => option.course_codes.length === 1) && reviewed.constraint?.min === uniqueCandidates.length)
      || (/required/i.test(group.label) && uniqueCandidates.length <= (reviewed.constraint?.min ?? 0));
    candidateGroups.push({ id: reviewed.id, role: fixed ? "fixed" : "selectable", raw_text: group.label, source_index: sourceIndex, candidates: uniqueCandidates, provenance: provenance(sourceUrl, reviewed.id) });
    if (conditionPattern.test(group.label) && /students?|cannot|prerequisite|antirequisite|if not|only/i.test(group.label)) {
      evidenceNodes.push({ id: stableRequirementId("embedded-minor-condition", minor.name, group.label), type: "informational", raw_text: group.label, informational_purpose: "attached_condition", condition_classification: conditionClassification(group.label), provenance: provenance(sourceUrl, [minor.name, group.label, "embedded-condition"]), validation: validation() });
    }
  });

  if (sourceUrl === "https://www.torontomu.ca/calendar/2026-2027/minors/physics_minor/") {
    const introductoryGroup = candidateGroups.find((group) => group.id === "physics-group-1");
    assert.ok(introductoryGroup, "Physics introductory group is missing.");
    introductoryGroup.paired_alternatives = {
      options: [
        { context: "science", course_codes: ["PCS 120", "PCS 130"] },
        { context: "engineering", course_codes: ["PCS 125", "PCS 211"] },
      ],
      note: "Engineering students will take PCS 125 and PCS 211. Science students will take PCS 120 and PCS 130.",
      provenance: provenance(sourceUrl, [minor.name, "introductory-course-pairs"]),
    };
  }

  const constraints = [...rowConstraints];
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
  for (const text of [...audit.count_conditions, ...reviewedNotes]) {
    if (audit.groups.some((group) => group.official_wording === text)) continue;
    if (evidenceNodes.some((node) => node.raw_text === text)) continue;
    evidenceNodes.push({ id: stableRequirementId("minor-condition", minor.name, text), type: "informational", raw_text: text, informational_purpose: "attached_condition", condition_classification: conditionClassification(text), provenance: provenance(sourceUrl, [minor.name, text]), validation: validation() });
  }
  const scopeId = stableRequirementId("minor-selection-scope", minor.name, sourceUrl);
  let programSubstitution;
  if (minor.name === "Finance") {
    const group = candidateGroups.find(({ candidates }) => candidates.some(({ course_code }) => course_code === "FIN 300"));
    assert.ok(group?.role === "fixed" && catalogueCodes.has("HTA 602"));
    programSubstitution = {
      program_id: "hospitality-and-tourism-management", group_id: group.id, original_course: "FIN 300",
      replacement: courseNode("HTA 602", [minor.name, "hospitality substitution"], sourceUrl, catalogueCodes),
    };
  }
  for (const node of evidenceNodes.filter((item) => item.condition_classification)) {
    if (minor.name === "Physics" && /if not already taken as a required course/i.test(node.raw_text)) {
      const group = candidateGroups.find((item) => item.id === "physics-group-3");
      const targetCandidateIds = group?.candidates
        .filter((candidate) => ["PCS 228", "PCS 300"].includes(candidate.course_code))
        .map((candidate) => candidate.id) ?? [];
      node.condition_attachment = {
        target_scope_id: scopeId,
        target_group_ids: group ? [group.id] : [],
        target_candidate_ids: targetCandidateIds,
        context_status: "tracked_but_deferred_to_phase_4d",
      };
    } else {
      node.condition_attachment = { target_scope_id: scopeId, context_status: node.condition_classification.execution };
    }
  }
  return {
    id: scopeId, type: "selection_scope",
    raw_text: audit.overall_constraint.raw_text,
    counting: { unit: "unique_course", identity: "course_code", overlap_rule: "exclusive_group_assignment" },
    groups: candidateGroups.map((group) => {
      const publicGroup = { ...group };
      delete publicGroup.source_index;
      return publicGroup;
    }), constraints, evidence_nodes: evidenceNodes,
    ...(programSubstitution ? { program_substitution: programSubstitution } : {}),
    provenance: provenance(sourceUrl, [minor.name, "selection-scope"]), validation: validation(),
  };
}

function normalizedHeading(text) {
  return text.toLowerCase().replace(/\(opens in new window\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

function sourceBlockIdentity(program, sequence, containerKind, term, containerIdentity, block, duplicateOrdinal) {
  return stableRequirementId("source-occurrence", program.id, sequence.id, containerKind, term, containerIdentity, block.text, block.links ?? [], duplicateOrdinal);
}

function placementFor(program, sequence, term, termKind, order) {
  const academicYear = typeof term === "number"
    ? Math.ceil(term / 2)
    : sequence.academic_years.length === 1 ? sequence.academic_years[0] : sequence.academic_years;
  return {
    program_id: program.id,
    path_key: sequence.path_key,
    path_label: sequence.path_label,
    academic_year: academicYear,
    period: sequence.period,
    term,
    term_kind: termKind,
    order,
    ...(sequence.source_url ? { source_url: sequence.source_url } : {}),
  };
}

function reviewedSourceOccurrences(program, record) {
  const result = [];
  for (const sequence of program.sequences.filter((item) => item.period === record.placement.period)) {
    const containers = [
      ...sequence.semesters.map((semester) => ({ kind: "semester", term: semester.number, blocks: semester.blocks })),
      { kind: "period_evidence", term: sequence.period, blocks: sequence.period_blocks ?? [] },
    ];
    const containerOrdinals = new Map();
    for (const container of containers) {
      const fingerprint = stableRequirementId("container", container.kind, container.term, container.blocks.map((block) => [block.text, block.links ?? []]));
      const containerOrdinal = (containerOrdinals.get(fingerprint) ?? 0) + 1;
      containerOrdinals.set(fingerprint, containerOrdinal);
      const containerIdentity = [fingerprint, containerOrdinal];
      let duplicateOrdinal = 0;
      for (const [index, block] of container.blocks.entries()) {
        if (block.text !== record.raw_text) continue;
        duplicateOrdinal += 1;
        result.push({
          id: sourceBlockIdentity(program, sequence, container.kind, container.term, containerIdentity, block, duplicateOrdinal),
          placement: placementFor(program, sequence, container.term, container.kind, index + 1),
          raw_text: block.text,
        });
      }
    }
  }
  return result;
}

function reviewedAlternativeDefinition(spec, reviewedNodes, catalogueCodes) {
  const sourceUrl = spec.program_url;
  const children = spec.options ? spec.options.map((option) => {
    const optionChildren = option.fixed_courses.map((code) => courseNode(code, option.id, sourceUrl, catalogueCodes));
    if (option.table_url) {
      const choice = tableChoice(option.raw_text, [option.table_url], [option.id, "table"], sourceUrl);
      choice.selection.minimum = option.table_count;
      choice.selection.maximum = option.table_count;
      optionChildren.push(choice);
    }
    return { id: option.id, type: "bundle", raw_text: option.raw_text, provenance: provenance(sourceUrl, option.id, "reviewed"), validation: validation(), children: optionChildren };
  }) : spec.record_ids.map((id) => reviewedNodes.get(id));
  return {
    id: spec.id,
    type: "any_of",
    raw_text: spec.raw_text,
    provenance: provenance(sourceUrl, [spec.id, spec.record_ids], "reviewed"),
    validation: validation(children.some((child) => child.validation?.status === "partially_proven") ? "partially_proven" : "proven"),
    children,
  };
}

function alternativeSegment(blocks, rawHeading) {
  const target = normalizedHeading(rawHeading);
  const start = blocks.findIndex((block) => {
    const actual = normalizedHeading(block.text);
    return actual === target;
  });
  if (start < 0) return null;
  let end = blocks.length;
  for (let index = start + 1; index < blocks.length; index += 1) {
    if (/^(?:OPEN ELECTIVES?|CORE ELECTIVES?(?:\s*\/\s*OPEN ELECTIVES?)?|LIBERAL STUDIES|UPPER LIBERAL STUDIES|REQUIRED GROUP\s+[2-9IVX]|REQUIRED:)\s*[*†¶]*\s*:/i.test(blocks[index].text)) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function explicitCourseChoiceSegment(blocks, start, catalogueCodes, sourceUrl, tableSources) {
  const heading = blocks[start]?.text?.trim() ?? "";
  const explicitLiberal = /^(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:\s*One course from the following:?$/i.test(heading);
  const namedGroup = /^(?:(?:CORE|PROFESSIONAL|PROFESSIONALLY-RELATED|STREAM) ELECTIVES?|REQUIRED(?:\s*:\s*CORE ELECTIVE| GROUP(?:\s+(?:\d+|[IVX]+|PRACTICUM))?)|REQUIRED SCIENCE GROUP|ELECTIVES?(?:\s+GROUP\s+\d+)?)\b[^:]*:/i.test(heading);
  const bareGroup = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*(?:\(\d+\))?\s+(?:course|courses|of)\b/i.test(heading);
  const explicitGroup = (namedGroup || bareGroup) && (/\bfollowing\b/i.test(heading) || /\bone of\s*:\s*$/i.test(heading));
  if (!explicitLiberal && !explicitGroup) return null;
  const optionIndexes = [];
  let end = start + 1;
  for (; end < blocks.length; end += 1) {
    if (blocks[end].kind === "curriculum_note") break;
    const text = blocks[end].text.trim();
    if (/^(?:OPEN ELECTIVES?|CORE ELECTIVES?|LIBERAL STUDIES|UPPER LIBERAL STUDIES|LOWER LIBERAL STUDIES|REQUIRED(?: GROUP\s+\w+)?|[A-Za-z][A-Za-z ]+ (?:Stream )?(?:Required|Core Elective))\s*[*†¶]*\s*:/i.test(text)) break;
    if (/^(?:One course from the following|OR|AND):?$/i.test(text)) break;
    const codes = exactCourseCodes(text);
    const rangeCodes = catalogueRangeCodes(text, catalogueCodes);
    const resolution = exactEvidenceResolution(sourceUrl, text);
    const resolvedTableOption = resolution?.resolution_type === "exact_table_option" && tableSources.has(resolution.table_url);
    if (codes.length !== 1 && rangeCodes.length === 0 && !resolvedTableOption) break;
    optionIndexes.push(end);
  }
  return optionIndexes.length ? { start, end, optionIndexes } : null;
}

function explicitCourseChoice(blocks, segment, identity, sourceUrl, tableSources, sharedSources, catalogueCodes) {
  const heading = blocks[segment.start].text;
  const count = statedCount(heading);
  const nodeId = stableRequirementId("choose", identity, heading, segment.optionIndexes.map((index) => blocks[index].text));
  const node = {
    id: nodeId,
    type: "choose_n",
    raw_text: heading,
    selection: { minimum: count, maximum: count, distinct: true, reuse_scope: stableRequirementId("scope", identity) },
    provenance: provenance(sourceUrl, identity),
    validation: validation(),
    children: segment.optionIndexes.flatMap((index, optionOrdinal) => {
      const block = blocks[index];
      const rangeCodes = catalogueRangeCodes(block.text, catalogueCodes);
      if (rangeCodes.length) return rangeCodes.map((code) => courseNode(code, [nodeId, optionOrdinal, block.text, code], sourceUrl, catalogueCodes));
      const child = blockNode(block, [nodeId, optionOrdinal, block.text], sourceUrl, tableSources, sharedSources, catalogueCodes);
      if (child.type !== "all_of") return [child];
      return [{ ...child, id: stableRequirementId("bundle", child.id), type: "bundle" }];
    }),
  };
  if (conditionPattern.test(heading)) {
    node.condition_classification = conditionClassification(heading);
    node.condition_attachment = { target_definition_id: node.id, context_status: node.condition_classification.execution };
  }
  return node;
}

function explicitOptionSegment(blocks, start) {
  const heading = blocks[start]?.text?.trim() ?? "";
  if (!/^REQUIRED GROUP\s+\w+\s*[*†¶]*\s*:.*(?:\boptions?\b|continue with the options)/i.test(heading)) return null;
  const optionIndexes = [];
  let end = start + 1;
  for (; end < blocks.length; end += 1) {
    const text = blocks[end].text.trim();
    if (optionIndexes.length && /^(?:OPEN ELECTIVES?|CORE ELECTIVES?|LIBERAL STUDIES|UPPER LIBERAL STUDIES|LOWER LIBERAL STUDIES|REQUIRED GROUP\s+[2-9IVX])\s*[*†¶]*\s*:/i.test(text)) break;
    if (/^Option\s+\d+\s*:/i.test(text)) optionIndexes.push(end);
  }
  return optionIndexes.length >= 2 ? { start, end, optionIndexes } : null;
}

function explicitOptionChoice(blocks, segment, identity, sourceUrl, tableSources, sharedSources, catalogueCodes) {
  const heading = blocks[segment.start].text;
  const rootId = stableRequirementId("any-of", identity, heading, segment.optionIndexes.map((index) => blocks[index].text));
  const bundles = segment.optionIndexes.map((optionIndex, ordinal) => {
    const optionHeading = blocks[optionIndex].text;
    const optionEnd = segment.optionIndexes[ordinal + 1] ?? segment.end;
    const optionChildren = [];
    for (let index = optionIndex + 1; index < optionEnd; index += 1) {
      const block = blocks[index];
      const codes = exactCourseCodes(block.text);
      const urls = academicTableReferences(block.text, block.links ?? []).filter((url) => tableSources.has(url));
      if (codes.length === 1 || urls.length || block.reviewed_table_selection) optionChildren.push(blockNode(block, [rootId, ordinal, index, block.text], sourceUrl, tableSources, sharedSources, catalogueCodes));
    }
    const count = statedCount(optionHeading, 0);
    const children = count > 0 && optionChildren.length
      ? [{
        id: stableRequirementId("choose", rootId, ordinal, optionHeading), type: "choose_n", raw_text: optionHeading,
        selection: { minimum: count, maximum: count, distinct: true, reuse_scope: stableRequirementId("scope", rootId, ordinal) },
        provenance: provenance(sourceUrl, [identity, optionHeading]),
        validation: validation(optionChildren.some((child) => child.type === "unresolved") ? "partially_proven" : "proven"), children: optionChildren,
      }]
      : optionChildren;
    return {
      id: stableRequirementId("bundle", rootId, ordinal, optionHeading), type: "bundle", raw_text: optionHeading,
      option_key: normalizedHeading(optionHeading.replace(/^Option\s+\d+\s*:\s*/i, "")),
      provenance: provenance(sourceUrl, [identity, optionHeading]),
      validation: validation(children.some((child) => child.validation?.status !== "proven") ? "partially_proven" : "proven"), children,
    };
  }).filter((bundle) => bundle.children.length);
  return {
    id: rootId, type: "any_of", raw_text: heading,
    ...(/continue with the options/i.test(heading) ? { continuation: { prior_term: 5, match_by: "option_key", context_resolution: "deferred_to_phase_4d" } } : {}),
    provenance: provenance(sourceUrl, identity),
    validation: validation(bundles.some((bundle) => bundle.validation.status !== "proven") ? "partially_proven" : "proven"), children: bundles,
  };
}

function labeledAlternativeSegment(blocks, start) {
  const heading = blocks[start]?.text?.trim() ?? "";
  let mode = null;
  if (/one of the following Streams/i.test(heading) || /courses from ONE of the Streams listed below/i.test(heading) || /same stream started.*Streams below/i.test(heading)) mode = "stream";
  else if (/based on student's program/i.test(heading)) mode = "program";
  else if (/one of the nine programs of study/i.test(heading)) mode = "program_list";
  if (!mode) return null;
  const isLabel = (text) => mode === "stream"
    ? /^[A-Za-z][A-Za-z ]+ Stream\s*:?$/.test(text)
    : mode === "program" ? /^Performance:\s+.+ students:\s*$/.test(text) : /^(?:Aerospace|Biomedical|Chemical|Civil|Computer and Electrical|Industrial, Mechanical, and Mechatronics)$/.test(text);
  const labels = [];
  const embedded = heading.match(/\.\s*([A-Za-z][A-Za-z ]+ Stream):\s*$/);
  if (embedded) labels.push({ index: start, label: embedded[1] });
  let end = start + 1;
  for (; end < blocks.length; end += 1) {
    const text = blocks[end].text.trim();
    if (/^(?:OPEN ELECTIVES?|CORE ELECTIVES?|LIBERAL STUDIES|UPPER LIBERAL STUDIES|LOWER LIBERAL STUDIES|REQUIRED(?: GROUP\s+\w+)?)\s*[*†¶]*\s*:/i.test(text)) break;
    if (labels.length && /^(?:\*|†|NOTE|Note:|All required courses|For information)/.test(text) && exactCourseCodes(text).length !== 1) break;
    if (isLabel(text)) labels.push({ index: end, label: text.replace(/:\s*$/, "") });
  }
  return labels.length >= 2 ? { start, end, labels, mode } : null;
}

function labeledAlternativeChoice(blocks, segment, identity, sourceUrl, catalogueCodes) {
  const heading = blocks[segment.start].text;
  const rootId = stableRequirementId("any-of", identity, heading, segment.labels.map((item) => item.label));
  const bundles = segment.labels.map((label, ordinal) => {
    const contentStart = label.index === segment.start ? segment.start + 1 : label.index + 1;
    const contentEnd = segment.labels[ordinal + 1]?.index ?? segment.end;
    const children = [];
    for (let index = contentStart; index < contentEnd; index += 1) {
      const codes = exactCourseCodes(blocks[index].text);
      if (codes.length === 1) children.push(courseNode(codes[0], [rootId, ordinal, index, codes[0]], sourceUrl, catalogueCodes));
    }
    return {
      id: stableRequirementId("bundle", rootId, ordinal, label.label), type: "bundle", raw_text: label.label,
      option_key: normalizedHeading(label.label), provenance: provenance(sourceUrl, [identity, label.label]), validation: validation(), children,
    };
  }).filter((bundle) => bundle.children.length);
  return {
    id: rootId, type: "any_of", raw_text: heading,
    selection_context: { kind: segment.mode === "stream" ? "selected_stream" : "program_path", resolution: "manual_until_phase_4d" },
    ...(/continue|same stream started/i.test(heading) ? { continuation: { prior_term: 7, match_by: "option_key", context_resolution: "deferred_to_phase_4d" } } : {}),
    provenance: provenance(sourceUrl, identity), validation: validation(), children: bundles,
  };
}

function contextualCourseChoiceSegment(blocks, start) {
  const heading = blocks[start]?.text?.trim() ?? "";
  if (!/^REQUIRED GROUP\s+\w+.*(?:Capstone Design Project from their selected stream|continue with the Capstone Design Project)/i.test(heading)) return null;
  const optionIndexes = [];
  let end = start + 1;
  for (; end < blocks.length; end += 1) {
    const text = blocks[end].text.trim();
    if (/^(?:OPEN ELECTIVES?|CORE ELECTIVES?|LIBERAL STUDIES|REQUIRED(?: GROUP\s+\w+)?)\s*[*†¶]*\s*:/i.test(text)) break;
    if (exactCourseCodes(text).length !== 1) break;
    optionIndexes.push(end);
  }
  return optionIndexes.length >= 2 ? { start, end, optionIndexes } : null;
}

function contextualCourseChoice(blocks, segment, identity, sourceUrl, catalogueCodes) {
  const heading = blocks[segment.start].text;
  return {
    id: stableRequirementId("any-of", identity, heading), type: "any_of", raw_text: heading,
    selection_context: { kind: "selected_stream", resolution: "manual_until_phase_4d" },
    ...(/continue/i.test(heading) ? { continuation: { prior_term: 7, match_by: "course_code", context_resolution: "deferred_to_phase_4d" } } : {}),
    provenance: provenance(sourceUrl, identity), validation: validation(),
    children: segment.optionIndexes.map((index) => {
      const code = exactCourseCodes(blocks[index].text)[0];
      const course = courseNode(code, [identity, index, code], sourceUrl, catalogueCodes);
      return { id: stableRequirementId("bundle", course.id), type: "bundle", raw_text: blocks[index].text, provenance: course.provenance, validation: course.validation, children: [course] };
    }),
  };
}

function makeOccurrence(program, sequence, term, termKind, order, definition, sourceOccurrenceIds) {
  const placement = placementFor(program, sequence, term, termKind, order);
  return {
    id: stableRequirementId("requirement-occurrence", definition.id, placement.path_key, placement.period, placement.term, sourceOccurrenceIds),
    type: "requirement_occurrence",
    definition_id: definition.id,
    raw_text: definition.raw_text,
    placement,
    source_occurrence_ids: sourceOccurrenceIds,
    provenance: provenance(sequence.source_url ?? program.source, [definition.id, sourceOccurrenceIds], "placed"),
    validation: validation(definition.validation?.status ?? "proven", definition.validation?.diagnostic ?? null),
  };
}

export function buildProgramStructuredRequirements(program, {
  tableSources, sharedSources, catalogueCodes, linkedRecords, linkedOverrides = new Map(), reviewedAlternativeGroups = [], reviewedHierarchies = [],
  includeSourceSequenceIds = false,
}) {
  const definitions = new Map();
  const referencedDefinitionIds = new Set();
  const reviewedNodes = new Map(linkedRecords.map((record) => {
    const node = reviewedLinkedNode(record, tableSources, catalogueCodes, linkedOverrides.get(record.id));
    node.source_occurrences = reviewedSourceOccurrences(program, record);
    return [record.id, node];
  }));
  const reviewedEvidence = linkedRecords.map((record) => ({
    id: record.id,
    classification: record.classification,
    confidence: record.confidence,
    raw_text: record.raw_text,
    placement: record.placement,
    source_occurrences: reviewedNodes.get(record.id).source_occurrences,
    semantic_definition_ids: [],
    provenance: reviewedNodes.get(record.id).provenance,
  }));
  const evidenceById = new Map(reviewedEvidence.map((record) => [record.id, record]));
  const alternativeSpecs = reviewedAlternativeGroups.filter((spec) => spec.program_url === program.source);
  const groupedRecordIds = new Set(alternativeSpecs.flatMap((spec) => spec.record_ids));
  const alternativeDefinitions = new Map(alternativeSpecs.map((spec) => {
    const definition = reviewedAlternativeDefinition(spec, reviewedNodes, catalogueCodes);
    for (const id of spec.record_ids) evidenceById.get(id).semantic_definition_ids.push(definition.id);
    definitions.set(definition.id, definition);
    return [spec.id, definition];
  }));
  for (const hierarchy of reviewedHierarchies) {
    definitions.set(hierarchy.root.id, hierarchy.root);
    for (const recordId of hierarchy.record_ids) evidenceById.get(recordId).semantic_definition_ids.push(hierarchy.root.id);
  }
  for (const [id, node] of reviewedNodes) {
    if (groupedRecordIds.has(id) || reviewedHierarchies.some((hierarchy) => hierarchy.record_ids.includes(id))) continue;
    definitions.set(id, node);
    evidenceById.get(id).semantic_definition_ids.push(id);
  }

  const pathNodes = new Map();
  const sourceOccurrenceIds = new Set();
  const mappedSourceOccurrenceIds = new Set();
  const addDefinition = (definition) => {
    const previous = definitions.get(definition.id);
    if (previous) assert.deepEqual(previous, definition, `Definition identity collision ${definition.id}`);
    else definitions.set(definition.id, definition);
  };

  for (const [sequenceOrder, sequence] of program.sequences.entries()) {
    let pathNode = pathNodes.get(sequence.path_key);
    if (!pathNode) {
      pathNode = {
        id: stableRequirementId("program-path", program.id, sequence.path_key), type: "all_of", structure_role: "path",
        raw_text: sequence.path_label, path_key: sequence.path_key, path_label: sequence.path_label,
        provenance: provenance(program.source, [program.id, sequence.path_key], "normalized_path"), validation: validation(), children: [],
      };
      pathNodes.set(sequence.path_key, pathNode);
    }
    const containers = sequence.semesters.length
      ? sequence.semesters.map((semester) => ({ term: semester.number, termKind: "semester", blocks: semester.blocks, archiveNotes: semester.archive_notes, curriculumNotes: semester.curriculum_notes, academicYear: semester.academic_year }))
      : [{ term: sequence.period, termKind: "published_period", blocks: sequence.period_blocks, archiveNotes: sequence.archive_notes }];
    const containerOrdinals = new Map();
    for (const container of containers) {
      const curriculumNotes = [...(container === containers[0] && includeSourceSequenceIds ? sequence.qualifiers ?? [] : []), ...(container.curriculumNotes ?? [])];
      const fingerprint = stableRequirementId("container", container.termKind, container.term, container.blocks.map((block) => [block.text, block.links ?? []]));
      const containerOrdinal = (containerOrdinals.get(fingerprint) ?? 0) + 1;
      containerOrdinals.set(fingerprint, containerOrdinal);
      const containerIdentity = [fingerprint, containerOrdinal];
      const termPlacement = placementFor(program, sequence, container.term, container.termKind, sequenceOrder + 1);
      const termNode = {
        id: stableRequirementId("program-term", program.id, sequence.id, sequence.path_key, sequence.period, container.term, container.blocks.map((block) => [block.text, block.links ?? []])), type: "all_of", structure_role: "term",
        raw_text: typeof container.term === "number" ? `Semester ${container.term}` : sequence.period,
        placement: {
          ...termPlacement,
          ...(container.academicYear ? { academic_year: container.academicYear } : {}),
          ...(includeSourceSequenceIds ? { source_sequence_id: sequence.id } : {}),
          ...(curriculumNotes.length ? { curriculum_notes: curriculumNotes } : {}),
          ...(container.archiveNotes?.length ? { archive_notes: container.archiveNotes } : {}),
        },
        provenance: provenance(sequence.source_url ?? program.source, [sequence.id, container.term], "normalized_term"), validation: validation(), children: [],
      };
      const duplicateOrdinals = new Map();
      const sourceIds = container.blocks.map((block) => {
        const signature = JSON.stringify([block.text, block.links ?? []]);
        const ordinal = (duplicateOrdinals.get(signature) ?? 0) + 1;
        duplicateOrdinals.set(signature, ordinal);
        const id = sourceBlockIdentity(program, sequence, container.termKind, container.term, containerIdentity, block, ordinal);
        sourceOccurrenceIds.add(id);
        return id;
      });
      const consumed = new Set();
      let previousExecutableDefinitionId = null;

      for (const spec of alternativeSpecs.filter((item) => item.period === sequence.period)) {
        const segment = alternativeSegment(container.blocks, spec.raw_text);
        if (!segment) continue;
        const definition = alternativeDefinitions.get(spec.id);
        const ids = sourceIds.slice(segment.start, segment.end);
        ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
        for (let index = segment.start; index < segment.end; index += 1) consumed.add(index);
        termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, segment.start + 1, definition, ids));
        referencedDefinitionIds.add(definition.id);
        previousExecutableDefinitionId = definition.id;
      }

      for (const hierarchy of reviewedHierarchies.filter((item) => item.placement.period === sequence.period
        && item.placement.term === container.term && sequence.path_key.includes(item.placement.path_key_contains))) {
        const definition = hierarchy.root;
        const segment = hierarchy.segment_heading ? alternativeSegment(container.blocks, hierarchy.segment_heading) : null;
        if (segment && hierarchy.segment_end === "term") segment.end = container.blocks.length;
        const ids = segment
          ? sourceIds.slice(segment.start, segment.end)
          : container.blocks.map((block, index) => hierarchy.match.test(block.text) ? sourceIds[index] : null).filter(Boolean);
        if (segment) for (let index = segment.start; index < segment.end; index += 1) consumed.add(index);
        ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
        termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, hierarchy.placement.order, definition, ids));
        referencedDefinitionIds.add(definition.id);
        previousExecutableDefinitionId = definition.id;
      }

      for (const [index, block] of container.blocks.entries()) {
        if (consumed.has(index)) continue;
        const labeledSegment = labeledAlternativeSegment(container.blocks, index);
        if (labeledSegment) {
          const definition = labeledAlternativeChoice(container.blocks, labeledSegment, [program.id, sequence.id, sequence.period, container.term, block.text], (sequence.source_url ?? program.source), catalogueCodes);
          const ids = sourceIds.slice(labeledSegment.start, labeledSegment.end);
          ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
          for (let item = labeledSegment.start + 1; item < labeledSegment.end; item += 1) consumed.add(item);
          addDefinition(definition);
          termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
          referencedDefinitionIds.add(definition.id);
          previousExecutableDefinitionId = definition.id;
          continue;
        }
        const contextualSegment = contextualCourseChoiceSegment(container.blocks, index);
        if (contextualSegment) {
          const definition = contextualCourseChoice(container.blocks, contextualSegment, [program.id, sequence.id, sequence.period, container.term, block.text], (sequence.source_url ?? program.source), catalogueCodes);
          const ids = sourceIds.slice(contextualSegment.start, contextualSegment.end);
          ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
          for (let item = contextualSegment.start + 1; item < contextualSegment.end; item += 1) consumed.add(item);
          addDefinition(definition);
          termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
          referencedDefinitionIds.add(definition.id);
          previousExecutableDefinitionId = definition.id;
          continue;
        }
        const optionSegment = explicitOptionSegment(container.blocks, index);
        if (optionSegment) {
          const definition = explicitOptionChoice(container.blocks, optionSegment, [program.id, sequence.id, sequence.period, container.term, block.text], (sequence.source_url ?? program.source), tableSources, sharedSources, catalogueCodes);
          const ids = sourceIds.slice(optionSegment.start, optionSegment.end);
          ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
          for (let item = optionSegment.start + 1; item < optionSegment.end; item += 1) consumed.add(item);
          addDefinition(definition);
          termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
          referencedDefinitionIds.add(definition.id);
          previousExecutableDefinitionId = definition.id;
          continue;
        }
        const explicitSegment = explicitCourseChoiceSegment(container.blocks, index, catalogueCodes, program.source, tableSources);
        if (explicitSegment) {
          const definition = explicitCourseChoice(container.blocks, explicitSegment, [program.id, sequence.id, sequence.period, container.term, block.text], (sequence.source_url ?? program.source), tableSources, sharedSources, catalogueCodes);
          const ids = sourceIds.slice(explicitSegment.start, explicitSegment.end);
          ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
          for (let item = explicitSegment.start + 1; item < explicitSegment.end; item += 1) consumed.add(item);
          addDefinition(definition);
          termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
          referencedDefinitionIds.add(definition.id);
          previousExecutableDefinitionId = definition.id;
          continue;
        }
        const record = linkedRecords.find((item) => item.placement.period === sequence.period && item.raw_text === block.text && !groupedRecordIds.has(item.id) && !reviewedHierarchies.some((hierarchy) => hierarchy.record_ids.includes(item.id)));
        if (record) {
          const definition = definitions.get(record.id);
          mappedSourceOccurrenceIds.add(sourceIds[index]);
          termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, [sourceIds[index]]));
          referencedDefinitionIds.add(definition.id);
          previousExecutableDefinitionId = definition.id;
          continue;
        }
        if (/^(?:LIBERAL STUDIES|LOWER LIBERAL STUDIES|UPPER LIBERAL STUDIES)\s*[*†¶]*\s*:\s*(?:One course from the following:?)?$/i.test(block.text.trim()) && container.blocks[index + 1]) {
          const continuation = container.blocks[index + 1];
          const combined = { text: `${block.text} ${continuation.text}`, links: [...(block.links ?? []), ...(continuation.links ?? [])] };
          const definition = blockNode(combined, [program.id, sequence.id, sequence.period, container.term, block.text, continuation.text], (sequence.source_url ?? program.source), tableSources, sharedSources, catalogueCodes);
          if (definition.type === "choose_n") {
            const ids = [sourceIds[index], sourceIds[index + 1]];
            ids.forEach((id) => mappedSourceOccurrenceIds.add(id));
            consumed.add(index + 1);
            addDefinition(definition);
            termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
            referencedDefinitionIds.add(definition.id);
            continue;
          }
        }
        const signature = JSON.stringify([block.text, block.links ?? []]);
        const ids = [sourceIds[index]];
        mappedSourceOccurrenceIds.add(sourceIds[index]);
        const definition = blockNode(block, [program.id, sequence.id, sequence.period, container.term, signature], (sequence.source_url ?? program.source), tableSources, sharedSources, catalogueCodes);
        if (definition.condition_classification) {
          const exactPriorTarget = definition.condition_target_kind === "open_elective"
            ? [...termNode.children].reverse().map((occurrence) => definitions.get(occurrence.definition_id)).find((candidate) => /^OPEN ELECTIVES?\s*[*†¶]*\s*:/i.test(candidate?.raw_text))?.id
            : null;
          definition.condition_attachment = exactPriorTarget
            ? { target_definition_id: exactPriorTarget, context_status: definition.condition_classification.execution }
            : definition.condition_target_kind === "term" || definition.informational_purpose === "curriculum_context"
            ? { target_term_id: termNode.id, context_status: definition.condition_classification.execution }
            : previousExecutableDefinitionId
            ? { target_definition_id: previousExecutableDefinitionId, context_status: definition.condition_classification.execution }
            : { target_term_id: termNode.id, context_status: definition.condition_classification.execution };
        }
        addDefinition(definition);
        termNode.children.push(makeOccurrence(program, sequence, container.term, container.termKind, index + 1, definition, ids));
        referencedDefinitionIds.add(definition.id);
        if (definition.type !== "manual_condition" && (!["informational", "unresolved"].includes(definition.type) || selectionMeaningPattern.test(definition.raw_text))) previousExecutableDefinitionId = definition.id;
      }
      termNode.children.sort((left, right) => left.placement.order - right.placement.order || left.id.localeCompare(right.id));
      if (termNode.children.length) pathNode.children.push(termNode);
    }
  }

  for (const [definitionId, definition] of definitions) {
    if (referencedDefinitionIds.has(definitionId)) continue;
    const evidence = reviewedEvidence.find((record) => record.semantic_definition_ids.includes(definitionId));
    if (!evidence) continue;
    const sourceOccurrence = evidence.source_occurrences.find((occurrence) => occurrence.placement.term_kind === "semester") ?? evidence.source_occurrences[0];
    const pathNode = [...pathNodes.values()].find((path) => path.path_key === sourceOccurrence?.placement.path_key)
      ?? [...pathNodes.values()].find((path) => path.children.some((term) => term.placement.period === evidence.placement.period));
    if (!pathNode) continue;
    const reviewedTerm = Number(evidence.placement.term.match(/\b(\d+)(?:st|nd|rd|th)\s+Semester\b/i)?.[1]);
    const termNode = pathNode.children.find((term) => Number.isFinite(reviewedTerm) && term.placement.term === reviewedTerm)
      ?? pathNode.children.find((term) => term.placement.period === evidence.placement.period);
    if (!termNode) continue;
    const sequence = program.sequences.find((item) => item.path_key === pathNode.path_key && item.period === termNode.placement.period);
    const ids = evidence.source_occurrences.map((occurrence) => occurrence.id);
    termNode.children.push(makeOccurrence(program, sequence, termNode.placement.term, termNode.placement.term_kind, 0, definition, ids));
    termNode.children.sort((left, right) => left.placement.order - right.placement.order || left.id.localeCompare(right.id));
    referencedDefinitionIds.add(definitionId);
  }

  const root = {
    id: stableRequirementId("program-requirements", program.id, program.source), type: "all_of", structure_role: "program",
    raw_text: program.title, provenance: provenance(program.source, program.id), validation: validation(),
    definitions: [...definitions.values()], children: [...pathNodes.values()].filter((path) => path.children.length), reviewed_evidence: reviewedEvidence,
    coverage: {
      normalized_requirement_occurrences: sourceOccurrenceIds.size,
      structured_placements: [...pathNodes.values()].flatMap((path) => path.children.flatMap((term) => term.children)).length,
      mapped_source_occurrences: mappedSourceOccurrenceIds.size,
      unmapped_source_occurrences: [...sourceOccurrenceIds].filter((id) => !mappedSourceOccurrenceIds.has(id)),
    },
  };
  root.orphan_definition_ids = [...definitions.keys()].filter((id) => !referencedDefinitionIds.has(id));
  return root;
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
    if (["course_reference", "table_reference", "manual_condition", "informational", "unresolved", "requirement_occurrence"].includes(node.type)) assert.equal(children.length, 0, `Leaf node has children at ${node.id}`);
    if (["all_of", "any_of", "bundle", "choose_n", "conditional"].includes(node.type)) assert.ok(children.length > 0, `Empty composite node at ${node.id}`);
    if (node.type === "any_of") assert.ok(children.every((child) => child.type === "bundle"), `any_of has an unwrapped alternative at ${node.id}`);
    if (node.type === "course_reference") assert.ok(catalogueCodes.has(node.course_code), `Unknown resolved course ${node.course_code}`);
    if (node.type === "table_reference") assert.ok(tableRegistry.has(node.table_url), `Unknown resolved table ${node.table_url}`);
    if (node.type === "informational") assert.ok(!selectionMeaningPattern.test(node.raw_text) || ["reviewed_non_obligatory_context", "structural_heading", "attached_condition", "curriculum_context"].includes(node.informational_purpose), `Selection wording classified as informational at ${node.id}`);
    if (["manual_condition", "informational", "unresolved"].includes(node.type)) { assert.notEqual(node.selectable, true, `${node.type} node ${node.id} cannot be selectable`); assert.notEqual(node.completed, true, `${node.type} node ${node.id} cannot be complete`); }
    if (node.completed === true) assert.ok(node.validation.status === "proven" && children.every((child) => child.completed !== false && !["unresolved"].includes(child.type)), `Incomplete or unresolved node reported complete at ${node.id}`);
    if (node.type === "conditional") assert.notEqual(node.context_resolution, "satisfied", `Condition assumed satisfied at ${node.id}`);
    if (node.type === "bundle" && node.validation.status === "proven") assert.ok(!children.some((child) => child.type === "unresolved"), `Proven bundle directly requires unresolved alternative at ${node.id}`);
    if (node.type === "choose_n") assert.ok(node.children?.length && node.selection.minimum >= 1 && node.selection.maximum >= node.selection.minimum, `Invalid choice ${node.id}`);
    for (const child of children) walk(child, new Set(ancestors).add(node), graphIds);
    for (const child of node.reviewed_linked_prose ?? []) walk(child, new Set(ancestors).add(node), graphIds);
    for (const child of node.reviewed_hierarchies ?? []) walk(child, new Set(ancestors).add(node), graphIds);
  };
  for (const program of dataset.programs) {
    try {
      const root = program.structured_requirements;
      assert.ok(Array.isArray(root.definitions) && root.definitions.length > 0, "Structured program has no requirement definitions");
      const definitions = new Map(root.definitions.map((definition) => [definition.id, definition]));
      assert.equal(definitions.size, root.definitions.length, "Duplicate top-level requirement definition");
      const graphIds = new Set();
      for (const definition of root.definitions) walk(definition, new Set(), graphIds);
      walk(root, new Set(), graphIds);
      const references = [];
      const sourceMappings = new Map();
      for (const path of root.children) {
        assert.equal(path.structure_role, "path", `Missing explicit path relationship at ${path.id}`);
        assert.ok(path.path_key && path.path_label, `Missing normalized path fields at ${path.id}`);
        for (const term of path.children) {
          assert.equal(term.structure_role, "term", `Missing explicit term relationship at ${term.id}`);
          assert.ok(term.placement?.term !== null && term.placement?.term !== undefined, `Invalid null term at ${term.id}`);
          assert.ok(term.placement?.academic_year !== null && term.placement?.academic_year !== undefined, `Missing academic year at ${term.id}`);
          assert.equal(term.placement.path_key, path.path_key, `Term path mismatch at ${term.id}`);
          let previousOrder = 0;
          for (const occurrence of term.children) {
            assert.equal(occurrence.type, "requirement_occurrence", `Term has non-occurrence child ${occurrence.id}`);
            assert.ok(definitions.has(occurrence.definition_id), `Detached occurrence ${occurrence.id}`);
            assert.equal(occurrence.placement.term, term.placement.term, `Occurrence term mismatch at ${occurrence.id}`);
            assert.equal(occurrence.placement.path_key, path.path_key, `Occurrence path mismatch at ${occurrence.id}`);
            assert.ok(occurrence.placement.order >= previousOrder, `Term order differs from normalized evidence at ${occurrence.id}`);
            previousOrder = occurrence.placement.order;
            references.push(occurrence.definition_id);
            for (const sourceId of occurrence.source_occurrence_ids) {
              assert.ok(!sourceMappings.has(sourceId), `Normalized occurrence ${sourceId} is multiply mapped`);
              sourceMappings.set(sourceId, occurrence.id);
            }
          }
        }
      }
      assert.deepEqual(root.orphan_definition_ids, [], "Orphan requirement definitions remain");
      assert.equal(root.coverage.unmapped_source_occurrences.length, 0, "Unmapped normalized requirement occurrences remain");
      assert.equal(root.coverage.mapped_source_occurrences, root.coverage.normalized_requirement_occurrences, "Structured placement coverage mismatch");
      assert.equal(new Set(references).size, definitions.size, "Definition reference coverage mismatch");
      for (const evidence of root.reviewed_evidence) {
        assert.ok(evidence.semantic_definition_ids.length > 0, `Detached reviewed definition ${evidence.id}`);
        assert.ok(evidence.source_occurrences.length > 0, `Reviewed evidence ${evidence.id} has no occurrence provenance`);
        for (const id of evidence.semantic_definition_ids) assert.ok(definitions.has(id), `Reviewed evidence ${evidence.id} references missing semantic parent ${id}`);
      }
    } catch (error) { throw new Error(`${program.name}: ${error.message}`, { cause: error }); }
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
  };
  dataset.programs.forEach((program) => {
    visit(program.structured_requirements);
    program.structured_requirements.definitions?.forEach(visit);
  });
  dataset.minors.forEach((minor) => visit(minor.structured_requirements));
  dataset.program_tables.forEach((table) => table.structured_candidates?.forEach(visit));
  return { node_types: counts, selection_scopes: counts.selection_scope ?? 0, constraints, conditions, unresolved };
}
