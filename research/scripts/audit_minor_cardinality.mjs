import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const normalized = JSON.parse(await readFile(new URL("research/calendar-2026-2027/normalized/minors.json", root), "utf8"));
const collectedRoot = new URL("research/calendar-2026-2027/collected/minors/", root);
const output = new URL("research/phase-4b/minor-cardinality-audit.json", root);
const numberWords = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

const collected = new Map();
for (const file of (await readdir(collectedRoot)).filter((name) => name.endsWith(".json"))) {
  const page = JSON.parse(await readFile(new URL(file, collectedRoot), "utf8"));
  collected.set(page.source_url, page);
}

function mentionedNumbers(text) {
  const parenthetical = [...text.matchAll(/\b(zero|one|two|three|four|five|six|seven|eight)\s*\((\d+)\)/gi)]
    .map((match) => Number(match[2]));
  if (parenthetical.length) return parenthetical;
  return [...text.matchAll(/\b(zero|one|two|three|four|five|six|seven|eight|\d+)\b/gi)]
    .map((match) => numberWords[match[1].toLowerCase()] ?? Number(match[1]));
}

function classifyGroup(group, index, groups, minor) {
  const text = group.label;
  const numbers = mentionedNumbers(text);
  const laterCandidateGroups = groups.slice(index + 1).filter((item) => item.options.length > 0);
  const startsCardinality = /^(?:plus|one|two|three|four|five|six|students must select|a (?:minimum|maximum|total)|group \d)/i.test(text);
  const combinesConditionWithCardinality = group.options.length > 0 && /\b(?:minimum|maximum|at least|up to|no more than)\b/i.test(text);
  const informational = (!combinesConditionWithCardinality && /^(?:note|\*|†)/i.test(text)) || /^focus \d|^elective group \d/i.test(text)
    || (!startsCardinality && /grouped into|not a requirement|cannot use|may count|antirequisite/i.test(text));
  if (informational) return { pattern: /cannot use|may count|antirequisite|if not|in place of/i.test(text) ? "condition_or_exception" : "informational_overlay", constraint: null };
  if (text === "Published curriculum") {
    const laterConstraintGroup = groups.slice(index + 1).some((item) => item.options.length > 0 && !/grouped into|focus \d|note:/i.test(item.label));
    if (!laterConstraintGroup && group.options.length > minor.required_course_count) return {
      pattern: "overall_candidate_pool",
      constraint: { min: minor.required_course_count, max: minor.required_course_count, mode: "exact", counts: "unique courses from this pool" },
    };
    return {
      pattern: "fixed_requirements",
      constraint: group.options.length ? { min: group.options.length, max: group.options.length, mode: "exact", counts: "one unique course per fixed requirement option" } : null,
    };
  }
  if (group.options.length === 0 && /^required courses?:?$/i.test(text)) return { pattern: "structural_heading", constraint: null };
  if (group.options.length === 0 && /maximum/i.test(text) && /marked with an asterisk/i.test(text)) return {
    pattern: "global_subset_cap",
    constraint: { min: 0, max: numbers[0], mode: "maximum", counts: "asterisk-marked candidates across the owning scope" },
  };
  if (group.options.length === 0 && numbers.length && laterCandidateGroups.length) return {
    pattern: "parent_total_wrapper",
    constraint: { min: numbers[0], max: numbers[0], mode: "exact", counts: "following candidate subgroups" },
  };
  if (group.options.length === 0) return { pattern: "candidate_normalization_gap", constraint: null };
  if (/^required:?$|^plus:?$/i.test(text)) return {
    pattern: "fixed_requirements",
    constraint: { min: group.options.length, max: group.options.length, mode: "exact", counts: "one unique course per fixed requirement option" },
  };
  if (/total of three \(3\).*at least one \(1\).*each category/i.test(text)) return {
    pattern: "cross_group_total_with_subgroup_minimum",
    constraint: { min: 3, max: 3, mode: "exact", nested: { min: 1, target: "each named category" } },
  };
  if (/^plus two \(2\).*at least one \(1\).*cmn course/i.test(text)) return {
    pattern: "exact_with_subset_minimum",
    constraint: { min: 2, max: 2, mode: "exact", nested: { min: 1, target: "CMN-coded candidates" } },
  };
  if (/minimum(?: of)? zero|no minimum/i.test(text)) {
    const maximum = /maximum/i.test(text) ? numbers.at(-1) : null;
    return { pattern: "optional_zero_minimum", constraint: { min: 0, max: maximum, mode: maximum === 0 ? "exact" : "range" } };
  }
  if (/minimum|at least/i.test(text) && /maximum/i.test(text)) return {
    pattern: "bounded_range",
    constraint: { min: numbers[0], max: numbers.at(-1), mode: "range" },
  };
  if (/\b(?:one|two|three|four|five|six)\s*\(\d+\)\s+or\s+(?:one|two|three|four|five|six)\s*\(\d+\)/i.test(text)) return {
    pattern: "bounded_range",
    constraint: { min: numbers[0], max: numbers[1], mode: "range" },
  };
  if (/minimum|at least/i.test(text)) return { pattern: "minimum_only", constraint: { min: numbers[0], max: null, mode: "minimum" } };
  if (/maximum|up to|no more than/i.test(text)) return { pattern: "maximum_only_optional", constraint: { min: 0, max: numbers[0], mode: "maximum" } };
  if (numbers.length) return { pattern: "exact_group", constraint: { min: numbers[0], max: numbers[0], mode: "exact" } };
  return { pattern: "unresolved_wording", constraint: null };
}

const minorRecords = normalized.records.map((minor) => {
  const page = collected.get(minor.evidence.source_url);
  assert.ok(page, `Missing preserved official minor evidence for ${minor.name}`);
  assert.equal(minor.required_course_count, 6, `${minor.name} does not have the expected official six-course total`);
  const sourceTexts = new Set(page.blocks.map((block) => block.text));
  const groups = minor.curriculum_groups.map((group, index, all) => {
    assert.ok(sourceTexts.has(group.label) || group.label === "Published curriculum", `Normalized group lacks preserved wording: ${minor.name} / ${group.label}`);
    const interpretation = classifyGroup(group, index, all, minor);
    for (const option of group.options) assert.ok(sourceTexts.has(option.text), `Normalized option lacks preserved wording: ${minor.name} / ${option.text}`);
    if (minor.name === "Public Relations" && interpretation.pattern === "optional_zero_minimum") {
      interpretation.constraint.derived_effective_max = 2;
      interpretation.constraint.derived_from = ["Plus four (4) electives from the following:", "Group 1 Electives: Select a minimum of two (2) of the following:"];
    }
    return {
      id: `${minor.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-group-${index + 1}`,
      official_wording: group.label,
      normalized_representation: { option_records: group.options.length, distinct_course_codes: new Set(group.options.flatMap((option) => option.course_codes)).size },
      ...interpretation,
    };
  });
  const candidateGroups = minor.curriculum_groups
    .map((group, index) => ({ index, label: group.label, codes: new Set(group.options.flatMap((option) => option.course_codes)) }))
    .filter((group) => group.codes.size > 0 && !/grouped into|focus \d|note:/i.test(group.label));
  const overlaps = [];
  for (let left = 0; left < candidateGroups.length; left += 1) {
    for (let right = left + 1; right < candidateGroups.length; right += 1) {
      const codes = [...candidateGroups[left].codes].filter((code) => candidateGroups[right].codes.has(code)).sort();
      if (codes.length) overlaps.push({ left_group: groups[candidateGroups[left].index].id, right_group: groups[candidateGroups[right].index].id, course_codes: codes });
    }
  }
  const countConditions = [...new Set([...minor.published_notes, ...minor.curriculum_groups.map((group) => group.label)])]
    .filter((text) => /maximum|minimum|at least|up to|no more than|if not|may count|more than 6|same course|in place of|cannot use/i.test(text));
  return {
    minor: minor.name,
    source_url: minor.evidence.source_url,
    overall_constraint: { min: 6, max: 6, mode: "exact", raw_text: minor.published_notes.find((text) => /complete six \(6\) courses/i.test(text)) ?? "To receive this Minor, students must complete six (6) courses from the following curriculum:" },
    groups,
    overlaps,
    count_conditions: countConditions,
    constraint_interaction: "The overall exact-six constraint and every proven fixed, parent-wrapper, subgroup, subset, and cross-group constraint apply simultaneously to unique course identities.",
    evidence_snapshot: { source_sha256: page.source_sha256, source_bytes: page.source_bytes, blocks: page.blocks.length },
    preserved_evidence_verified: true,
  };
});

const allGroups = minorRecords.flatMap((minor) => minor.groups);
const patternCounts = Object.fromEntries([...Map.groupBy(allGroups, (group) => group.pattern)].map(([pattern, records]) => [pattern, records.length]).sort());
const optionalGroups = minorRecords.flatMap((minor) => minor.groups.filter((group) => group.pattern === "optional_zero_minimum").map((group) => ({ minor: minor.minor, source_url: minor.source_url, ...group })));
const overlappingMinors = minorRecords.filter((minor) => minor.overlaps.length > 0).map((minor) => minor.minor);
const result = {
  calendar_year: "2026-2027",
  evidence_basis: "All normalized minor groups cross-checked against preserved official TMU evidence blocks.",
  counts: {
    minors: minorRecords.length,
    exact_total_six: minorRecords.filter((minor) => minor.overall_constraint.min === 6 && minor.overall_constraint.max === 6).length,
    normalized_groups: allGroups.length,
    optional_zero_minimum_groups: optionalGroups.length,
    minors_with_overlapping_candidate_codes: overlappingMinors.length,
  },
  pattern_counts: patternCounts,
  optional_zero_minimum_groups: optionalGroups,
  minors_with_overlapping_candidate_codes: overlappingMinors,
  minors: minorRecords,
};

assert.equal(result.counts.minors, 69);
assert.equal(result.counts.exact_total_six, 69);
assert.deepEqual(optionalGroups.map((record) => record.minor).sort(), ["Biology", "Black Studies", "Law", "Public Relations"].sort());

if (process.argv.includes("--write")) await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ counts: result.counts, pattern_counts: patternCounts, optional_zero_minimum_groups: optionalGroups.map(({ minor, official_wording, constraint }) => ({ minor, official_wording, constraint })), minors_with_overlapping_candidate_codes: overlappingMinors }, null, 2));
