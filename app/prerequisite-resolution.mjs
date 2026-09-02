export const PREREQUISITE_STATUSES = Object.freeze({
  MET: "met",
  UNMET: "unmet",
  MANUAL_CHECK: "manual_check",
});

const CONDITION_CLASSIFIERS = [
  ["grade", /\b(?:minimum\s+)?(?:grade|mark)\b|\b(?:grade|mark)\s+of\b|\b\d{1,3}\s*%/i],
  ["placement_test", /\bplacement\s+test\b/i],
  ["program", /\b(?:program|major|stream|student|students|enrol(?:led|ment)?|admission|direct entry)\b/i],
  ["course_count", /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:TMU\s+)?(?:courses?|credits?|units?)\b|\bcourse\s+count\b/i],
  ["standing", /\b(?:year|semester|standing|level)\b/i],
  ["gpa", /\b(?:c?gpa|grade point average)\b/i],
  ["permission", /\b(?:consent|permission|approval)\b/i],
];
const CONDITION_CATEGORIES = [...CONDITION_CLASSIFIERS.map(([category]) => category), "other"];

const COURSE_LIKE = /^[A-Z]{2,4}\s*\d{2,3}(?:[A-Z]\/B)?\b/;
const OPERATOR = /^(?:and|or)\b/i;

function compactCourseCode(value) {
  return value.toUpperCase().replace(/\s+/g, "");
}

function catalogueLookup(catalogueCodes) {
  return new Map([...catalogueCodes].map((code) => [compactCourseCode(code), code]));
}

function conditionCategory(raw) {
  return CONDITION_CLASSIFIERS.find(([, pattern]) => pattern.test(raw))?.[0] ?? "other";
}

function conditionAtom(raw) {
  return { type: "condition", category: conditionCategory(raw), raw };
}

function meaningfulText(raw) {
  return raw.replace(/^[\s.:;/-]+|[\s.:;/-]+$/g, "").trim();
}

function tokenize(source, catalogueCodes) {
  const lookup = catalogueLookup(catalogueCodes);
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
        tokens.push({ kind: "atom", value: conditionAtom(courseLike) });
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
  } else result.push(expression);
  return result;
}

export function parsePrerequisiteExpression(source, catalogueCodes) {
  const original = String(source ?? "").trim();
  if (!original) return { original, expression: null, course_codes: [], unevaluated_conditions: [], warnings: [], parse_status: "fully_parsed" };

  const { tokens: rawTokens, warnings } = tokenize(original, catalogueCodes);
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
  const unevaluatedConditions = atoms.filter((atom) => atom.type === "condition").map((atom) => ({ category: atom.category, text: atom.raw }));
  const parseFailure = warnings.some((warning) => warning.code === "parse_failure");
  const hasOther = unevaluatedConditions.some((condition) => condition.category === "other");
  const parseStatus = parseFailure || courseCodes.length === 0 ? "manual_only" : hasOther || warnings.length ? "partially_parsed" : "fully_parsed";
  return {
    original,
    expression,
    course_codes: courseCodes,
    unevaluated_conditions: unevaluatedConditions,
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
    if (expression.type === "condition") {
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

export function auditPrerequisiteExpressions(courses) {
  const catalogueCodes = new Set(courses.map((course) => course.code));
  const records = courses.flatMap((course) => (course.prerequisites ?? []).map((source) => ({
    course: course.code,
    ...parsePrerequisiteExpression(source, catalogueCodes),
  })));
  const manualConditions = records.flatMap((record) => record.unevaluated_conditions);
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
    representative_partially_parsed: examples("partially_parsed"),
    representative_manual_only: examples("manual_only"),
  };
}
