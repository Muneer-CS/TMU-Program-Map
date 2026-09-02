export const PREREQUISITE_STATUSES = Object.freeze({
  MET: "met",
  UNMET: "unmet",
  MANUAL_CHECK: "manual_check",
});

const CONDITION_CLASSIFIERS = [
  ["grade", /\b(?:minimum\s+)?(?:grade|mark)\b|\b(?:grade|mark)\s+of\b|\b\d{1,3}\s*%/i],
  ["placement_test", /\bplacement\s+test\b/i],
  ["learner_fact", /\bnative speakers?\b|\badvanced french students?\b/i],
  ["program", /\b(?:program|major|stream|student|students|enrol(?:led|ment)?|admission|direct entry|degree completion|post-bacc|all programs)\b/i],
  ["course_count", /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:TMU\s+)?(?:[A-Z]{2,4}(?:\/[A-Z]{2,4})?\s+)?(?:courses?|credits?|units?)\b|\bcourse\s+count\b/i],
  ["standing", /\b(?:year|semester|standing|level)\b/i],
  ["gpa", /\b(?:c?gpa|grade point average)\b/i],
  ["permission", /\b(?:consent|permission|approval)\b/i],
];
const CONDITION_CATEGORIES = [...CONDITION_CLASSIFIERS.map(([category]) => category), "cardinality", "unknown_course_reference", "other"];

const COURSE_LIKE = /^[A-Z]{2,4}\s*\d{2,3}(?:[A-Z](?:\/B)?)?\b/;
const COURSE_LIKE_GLOBAL = /[A-Z]{2,4}\s*\d{2,3}(?:[A-Z](?:\/B)?)?\b/g;
const OPERATOR = /^(?:and|or)\b/i;
const PROTECTED_AND = "\uE000";
const PROTECTED_OR = "\uE001";
const PROTECTED_UP002 = "\uE002";
const PROTECTED_UP003 = "\uE003";
const PROTECTED_BARE_UP002 = "\uE004";
const PROTECTED_BARE_UP003 = "\uE005";
const NUMBER_WORD = "one|two|three|four|five|six|seven|eight|nine|ten|\\d+";
const KNOWN_PROGRAM_CONDITION_PHRASES = [
  "Urban and Regional Planning",
  "Occupational Health and Safety",
  "Occ. Health and Safety",
  "Law and Business",
  "Child and Youth Care",
  "Language and Intercultural Relations",
  "Professional Communication and Creative Industries",
  "NSE and PPN courses for Nursing students only",
  "Disability Studies",
  "Public Health for Graduates",
  "Architecture",
];
const EXACT_NON_BOOLEAN_CONDITION_PHRASES = ["native speakers of French or advanced French students"];

function compactCourseCode(value) {
  return value.toUpperCase().replace(/\s+/g, "");
}

function catalogueLookup(catalogueCodes) {
  return new Map([...catalogueCodes].map((code) => [compactCourseCode(code), code]));
}

function restoreProtectedText(value) {
  return value
    .replaceAll(PROTECTED_AND, "and")
    .replaceAll(PROTECTED_OR, "or")
    .replaceAll(PROTECTED_UP002, "(UP002)")
    .replaceAll(PROTECTED_UP003, "(UP003)")
    .replaceAll(PROTECTED_BARE_UP002, "UP002")
    .replaceAll(PROTECTED_BARE_UP003, "UP003");
}

function protectExactProgramPhrases(source, programNames = [], dependentCourseCode = "") {
  let protectedSource = source;
  const phrases = [...new Set([...KNOWN_PROGRAM_CONDITION_PHRASES, ...EXACT_NON_BOOLEAN_CONDITION_PHRASES, ...programNames])]
    .filter((phrase) => /\b(?:and|or)\b/i.test(phrase))
    .sort((left, right) => right.length - left.length);
  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    protectedSource = protectedSource.replace(new RegExp(escaped, "gi"), (match) => match
      .replace(/\band\b/gi, PROTECTED_AND)
      .replace(/\bor\b/gi, PROTECTED_OR));
  }
  if (/Urban Plan/i.test(source)) {
    protectedSource = protectedSource.replace(/\(UP002\)/g, PROTECTED_UP002).replace(/\(UP003\)/g, PROTECTED_UP003);
  }
  if (dependentCourseCode === "PLG 520" && source.trim() === "PLG 420 or UP002 or UP003") {
    protectedSource = protectedSource.replace("UP002", PROTECTED_BARE_UP002).replace("UP003", PROTECTED_BARE_UP003);
  }
  return protectedSource;
}

function stripUrlAnnotations(source) {
  const annotations = [];
  const semanticSource = source.replace(/\(\s*((?:https?:\/\/|www\.|torontomu\.ca\/)[^)]+)\s*\)|((?:https?:\/\/|www\.|torontomu\.ca\/)[^\s)]+)/gi, (match, parenthesized, bare) => {
    annotations.push({ type: "source_url", value: (parenthesized ?? bare).replace(/[.;]+$/, "") });
    return " ";
  });
  return { semanticSource, annotations };
}

function recoverOperatorSpacing(source, lookup) {
  const annotations = [];
  const coursePattern = "([A-Z]{2,4}\\s*\\d{2,3}(?:[A-Z](?:\\/B)?)?)";
  const record = (match, left, operator, right) => {
    annotations.push({ type: "recovered_operator_spacing", value: match });
    return `${left} ${operator.toLowerCase()} ${right}`;
  };
  let recovered = source.replace(new RegExp(`${coursePattern}(and|or)\\s+${coursePattern}`, "g"), (match, left, operator, right) => {
    if (!lookup.has(compactCourseCode(right))) return match;
    return record(match, left, operator, right);
  });
  recovered = recovered.replace(new RegExp(`${coursePattern}\\s+(and|or)${coursePattern}`, "g"), (match, left, operator, right) => {
    if (!lookup.has(compactCourseCode(left)) || !lookup.has(compactCourseCode(right))) return match;
    return record(match, left, operator, right);
  });
  return { source: recovered, annotations };
}

function unresolvedLookup(unresolvedReferences = []) {
  return new Map(unresolvedReferences.map((record) => [compactCourseCode(record.code), record]));
}

function conditionCategory(raw) {
  if (/^UP00[23]$/.test(raw)) return "program";
  if (KNOWN_PROGRAM_CONDITION_PHRASES.some((phrase) => raw.toLowerCase().includes(phrase.toLowerCase()))) return "program";
  return CONDITION_CLASSIFIERS.find(([, pattern]) => pattern.test(raw))?.[0] ?? "other";
}

function conditionAtom(raw) {
  const restored = restoreProtectedText(raw);
  return { type: "condition", category: conditionCategory(restored), raw: restored };
}

function meaningfulText(raw) {
  return restoreProtectedText(raw.replace(/^[\s.:;/-]+|[\s.:;/-]+$/g, "").trim());
}

function specialConditionAt(source) {
  const standing = source.match(/^All \d+(?:st|nd|rd|th)(?:\s+and\s+\d+(?:st|nd|rd|th))?\s+(?:Semester|Year) Required(?:\s+[A-Z][A-Za-z]*)*\s+Courses\b/i)?.[0];
  if (standing) return { length: standing.length, token: { kind: "atom", value: { type: "condition", category: "standing", raw: standing } } };

  const placement = source.match(/^placement test\b[\s\S]*?\brequired\b/i)?.[0];
  if (placement) return { length: placement.length, token: { kind: "atom", value: { type: "condition", category: "placement_test", raw: placement } } };

  const subjectList = source.match(/^(?:one|any)(?:\s+\d+-level)?\s+[A-Z]{2,4}(?:\s*,\s*[A-Z]{2,4})*(?:\s+or\s+[A-Z]{2,4})?\s+courses?\b/i)?.[0];
  if (subjectList) return { length: subjectList.length, token: { kind: "atom", value: { type: "condition", category: "course_count", raw: subjectList } } };

  const coursesFrom = source.match(/^(one|two|three)\s+courses?\s+from\b/i);
  if (coursesFrom) {
    const counts = { one: 1, two: 2, three: 3 };
    return { length: coursesFrom[0].length, token: { kind: "binding", value: { type: "cardinality", category: "cardinality", kind: "choose", count: counts[coursesFrom[1].toLowerCase()], raw: coursesFrom[0] } } };
  }

  const courseCount = source.match(new RegExp(`^(?:(?:have completed\\s+)?(?:a\\s+)?minimum(?:\\s+of)?\\s+(?:${NUMBER_WORD})|(?:completion\\s+of\\s+)?(?:${NUMBER_WORD}))\\s+(?:[A-Z]{2,4}(?:\\/[A-Z]{2,4})?\\s+)?courses?\\b`, "i"))?.[0];
  if (courseCount) return { length: courseCount.length, token: { kind: "atom", value: { type: "condition", category: "course_count", raw: courseCount } } };

  const cardinalityPatterns = [
    ["one_of_which", 1, /^one of which must be\b/i],
    ["must_include", 1, /^which must include\b/i],
    ["including_either", 1, /^including either\b/i],
    ["choose", 1, /^one of\b/i],
    ["choose", 2, /^two of\b/i],
    ["choose", 3, /^three of\b/i],
  ];
  for (const [kind, count, pattern] of cardinalityPatterns) {
    const raw = source.match(pattern)?.[0];
    if (raw) return { length: raw.length, token: { kind: "binding", value: { type: "cardinality", category: "cardinality", kind, count, raw } } };
  }
  return null;
}

function tokenize(source, catalogueCodes, options = {}) {
  const lookup = catalogueLookup(catalogueCodes);
  const unresolved = unresolvedLookup(options.unresolvedReferences);
  const tokens = [];
  const warnings = [];
  let text = "";
  let index = 0;

  const flushText = () => {
    const raw = meaningfulText(text);
    if (raw) tokens.push({ kind: "atom", value: conditionAtom(raw) });
    text = "";
  };

  while (index < source.length) {
    const rest = source.slice(index);
    const character = source[index];

    const special = specialConditionAt(rest);
    if (special) {
      flushText();
      tokens.push(special.token);
      index += special.length;
      continue;
    }
    if (character === "(" || character === "[") {
      flushText();
      tokens.push({ kind: "open", value: character });
      index += 1;
      continue;
    }
    if (character === ")" || character === "]") {
      flushText();
      tokens.push({ kind: "close", value: character });
      index += 1;
      continue;
    }
    if (character === ",") {
      flushText();
      tokens.push({ kind: "operator", value: "and", raw: character });
      index += 1;
      continue;
    }

    const operator = rest.match(OPERATOR);
    const operatorStartsHere = operator && (index === 0 || !/[A-Z0-9]/i.test(source[index - 1]));
    if (operatorStartsHere) {
      flushText();
      tokens.push({ kind: "operator", value: operator[0].toLowerCase(), raw: operator[0] });
      index += operator[0].length;
      continue;
    }

    const courseLike = rest.match(COURSE_LIKE)?.[0];
    if (courseLike && (index === 0 || !/[A-Z0-9]/i.test(source[index - 1]))) {
      flushText();
      const code = lookup.get(compactCourseCode(courseLike));
      if (code) {
        tokens.push({ kind: "atom", value: { type: "course", code, raw: courseLike } });
      } else {
        const provenance = unresolved.get(compactCourseCode(courseLike));
        tokens.push({ kind: "atom", value: {
          type: "unknown_course_reference",
          category: "unknown_course_reference",
          code: restoreProtectedText(courseLike).replace(/^([A-Z]{2,4})\s*(\d)/, "$1 $2"),
          raw: restoreProtectedText(courseLike),
          ...(provenance ? { provenance: { classification: provenance.classification, occurrences: provenance.occurrences } } : {}),
        } });
        warnings.push({ code: "unknown_course_reference", text: courseLike });
      }
      index += courseLike.length;
      continue;
    }

    text += character;
    index += 1;
  }
  flushText();
  return { tokens, warnings };
}

function validateDelimiters(tokens) {
  const stack = [];
  for (const token of tokens) {
    if (token.kind === "open") stack.push(token.value);
    if (token.kind === "close") {
      const expected = token.value === ")" ? "(" : "[";
      if (stack.pop() !== expected) return false;
    }
  }
  return stack.length === 0;
}

function withImplicitAnd(tokens) {
  const result = [];
  const endsOperand = (token) => token?.kind === "atom" || token?.kind === "close";
  const startsOperand = (token) => token?.kind === "atom" || token?.kind === "open";
  for (const token of tokens) {
    if (token.kind === "operator" && token.value === "and" && result.at(-1)?.kind === "operator" && result.at(-1).value === "and") continue;
    if (endsOperand(result.at(-1)) && startsOperand(token)) result.push({ kind: "operator", value: "and", raw: "implicit" });
    result.push(token);
  }
  return result;
}

function group(type, operands) {
  const flattened = operands.flatMap((operand) => operand.type === type ? operand.operands : [operand]);
  return flattened.length === 1 ? flattened[0] : { type, operands: flattened };
}

function parseTokens(tokens) {
  let index = 0;

  function primary() {
    const token = tokens[index];
    if (token?.kind === "atom") {
      index += 1;
      return token.value;
    }
    if (token?.kind === "binding") {
      index += 1;
      const operand = tokens[index]?.kind === "open" ? primary() : orExpression();
      return { ...token.value, operand };
    }
    if (token?.kind !== "open") throw new Error("Expected a prerequisite condition");
    const open = token.value;
    index += 1;
    const expression = orExpression();
    const close = tokens[index];
    if (close?.kind !== "close" || (open === "(" ? close.value !== ")" : close.value !== "]")) throw new Error("Mismatched prerequisite delimiters");
    index += 1;
    return expression;
  }

  function andExpression() {
    const operands = [primary()];
    while (tokens[index]?.kind === "operator" && tokens[index].value === "and") {
      index += 1;
      operands.push(primary());
    }
    return group("and", operands);
  }

  function orExpression() {
    const operands = [andExpression()];
    while (tokens[index]?.kind === "operator" && tokens[index].value === "or") {
      index += 1;
      operands.push(andExpression());
    }
    return group("or", operands);
  }

  if (!tokens.length) return null;
  const expression = orExpression();
  if (index !== tokens.length) throw new Error("Unexpected prerequisite syntax");
  return expression;
}

function atomsIn(expression, result = []) {
  if (!expression) return result;
  if (expression.type === "and" || expression.type === "or") {
    for (const operand of expression.operands) atomsIn(operand, result);
  } else if (expression.type === "cardinality") {
    result.push(expression);
    atomsIn(expression.operand, result);
  } else result.push(expression);
  return result;
}

export function catalogueCourseCodesInPrerequisiteText(source, catalogueCodes) {
  const lookup = catalogueLookup(catalogueCodes);
  return [...new Set([...String(source ?? "").matchAll(COURSE_LIKE_GLOBAL)]
    .map((match) => lookup.get(compactCourseCode(match[0])))
    .filter(Boolean))];
}

export function parsePrerequisiteExpression(source, catalogueCodes, options = {}) {
  const original = String(source ?? "").trim();
  if (!original) return { original, expression: null, course_codes: [], unknown_course_references: [], unevaluated_conditions: [], annotations: [], warnings: [], parse_status: "fully_parsed" };

  const lookup = catalogueLookup(catalogueCodes);
  const urlResult = stripUrlAnnotations(original);
  const spacingResult = recoverOperatorSpacing(urlResult.semanticSource, lookup);
  const semanticSource = protectExactProgramPhrases(spacingResult.source, options.programNames, options.dependentCourseCode);
  const annotations = [...urlResult.annotations, ...spacingResult.annotations];
  const { tokens: rawTokens, warnings } = tokenize(semanticSource, catalogueCodes, options);
  let expression;
  if (!validateDelimiters(rawTokens)) {
    warnings.push({ code: "parse_failure", text: "Mismatched prerequisite delimiters" });
  } else {
    try {
      expression = parseTokens(withImplicitAnd(rawTokens));
    } catch (error) {
      warnings.push({ code: "parse_failure", text: error.message });
    }
  }

  if (!expression) expression = conditionAtom(original);
  const atoms = atomsIn(expression);
  const courseCodes = [...new Set(atoms.filter((atom) => atom.type === "course").map((atom) => atom.code))];
  const unknownCourseReferences = atoms.filter((atom) => atom.type === "unknown_course_reference").map((atom) => ({
    code: atom.code,
    text: atom.raw,
    ...(atom.provenance ? { provenance: atom.provenance } : {}),
  }));
  const unevaluatedConditions = atoms.filter((atom) => ["condition", "cardinality", "unknown_course_reference"].includes(atom.type)).map((atom) => ({
    category: atom.category,
    text: atom.raw,
    ...(atom.type === "cardinality" ? { kind: atom.kind, count: atom.count } : {}),
    ...(atom.provenance ? { provenance: atom.provenance } : {}),
  }));
  const parseFailure = warnings.some((warning) => warning.code === "parse_failure");
  const hasOther = unevaluatedConditions.some((condition) => condition.category === "other");
  const parseStatus = parseFailure || courseCodes.length === 0 ? "manual_only" : hasOther || warnings.length ? "partially_parsed" : "fully_parsed";
  return {
    original,
    expression,
    course_codes: courseCodes,
    unknown_course_references: unknownCourseReferences,
    unevaluated_conditions: unevaluatedConditions,
    annotations,
    warnings,
    parse_status: parseStatus,
  };
}

export function combinePrerequisiteStatuses(operator, statuses) {
  if (!statuses.length) return PREREQUISITE_STATUSES.MET;
  if (operator === "and") {
    if (statuses.includes(PREREQUISITE_STATUSES.UNMET)) return PREREQUISITE_STATUSES.UNMET;
    if (statuses.includes(PREREQUISITE_STATUSES.MANUAL_CHECK)) return PREREQUISITE_STATUSES.MANUAL_CHECK;
    return PREREQUISITE_STATUSES.MET;
  }
  if (operator === "or") {
    if (statuses.includes(PREREQUISITE_STATUSES.MET)) return PREREQUISITE_STATUSES.MET;
    if (statuses.includes(PREREQUISITE_STATUSES.MANUAL_CHECK)) return PREREQUISITE_STATUSES.MANUAL_CHECK;
    return PREREQUISITE_STATUSES.UNMET;
  }
  throw new Error(`Unknown prerequisite operator: ${operator}`);
}

export function evaluatePrerequisiteExpression(parsed, options = {}) {
  const completedCourses = options.completedCourses ?? new Set();
  const evaluateCondition = options.evaluateCondition;
  if (!parsed?.expression) return PREREQUISITE_STATUSES.MET;
  if (parsed.warnings?.some((warning) => warning.code === "parse_failure")) return PREREQUISITE_STATUSES.MANUAL_CHECK;

  function evaluate(expression) {
    if (expression.type === "course") return completedCourses.has(expression.code) ? PREREQUISITE_STATUSES.MET : PREREQUISITE_STATUSES.UNMET;
    if (expression.type === "unknown_course_reference") return PREREQUISITE_STATUSES.MANUAL_CHECK;
    if (["condition", "cardinality"].includes(expression.type)) {
      const status = evaluateCondition?.(expression);
      return Object.values(PREREQUISITE_STATUSES).includes(status) ? status : PREREQUISITE_STATUSES.MANUAL_CHECK;
    }
    return combinePrerequisiteStatuses(expression.type, expression.operands.map(evaluate));
  }

  return evaluate(parsed.expression);
}

function countBy(values) {
  return Object.fromEntries([...Map.groupBy(values, (value) => value).entries()].map(([value, items]) => [value, items.length]));
}

export function auditPrerequisiteExpressions(courses, options = {}) {
  const catalogueCodes = new Set(courses.map((course) => course.code));
  const records = courses.flatMap((course) => (course.prerequisites ?? []).map((source) => ({
    course: course.code,
    ...parsePrerequisiteExpression(source, catalogueCodes, { ...options, dependentCourseCode: course.code }),
  })));
  const manualConditions = records.flatMap((record) => record.unevaluated_conditions);
  const annotations = records.flatMap((record) => record.annotations);
  const unknownReferences = records.flatMap((record) => record.unknown_course_references);
  const unknownReferenceGroups = [...Map.groupBy(unknownReferences, (reference) => compactCourseCode(reference.code)).values()];
  const lostCatalogueReferences = records.flatMap((record) => {
    const expected = catalogueCourseCodesInPrerequisiteText(record.original, catalogueCodes);
    return expected.filter((code) => !record.course_codes.includes(code)).map((code) => ({ course: record.course, code, expression: record.original }));
  });
  const examples = (status) => records.filter((record) => record.parse_status === status).slice(0, 5).map((record) => ({
    course: record.course,
    expression: record.original,
    warnings: record.warnings,
  }));
  return {
    expressions: records.length,
    parse_statuses: Object.fromEntries(["fully_parsed", "partially_parsed", "manual_only"].map((status) => [status, records.filter((record) => record.parse_status === status).length])),
    manual_condition_categories: Object.fromEntries(CONDITION_CATEGORIES.map((category) => [category, manualConditions.filter((condition) => condition.category === category).length])),
    warning_codes: countBy(records.flatMap((record) => record.warnings.map((warning) => warning.code))),
    annotation_types: countBy(annotations.map((annotation) => annotation.type)),
    unknown_references: {
      occurrences: unknownReferences.length,
      unique: unknownReferenceGroups.length,
      with_inventory_provenance: unknownReferenceGroups.filter((references) => references.some((reference) => reference.provenance)).length,
      without_inventory_provenance: unknownReferenceGroups.filter((references) => !references.some((reference) => reference.provenance)).length,
      inventory_classifications: countBy(unknownReferenceGroups.flatMap((references) => references[0].provenance?.classification ?? [])),
    },
    lost_catalogue_references: lostCatalogueReferences,
    representative_partially_parsed: examples("partially_parsed"),
    representative_manual_only: examples("manual_only"),
  };
}
