const courseCodePattern = /\b[A-Z]{2,4} \d{3}\b/g;

// Official restriction headings retain these legacy labels. Keep this list explicit so
// only evidence-confirmed labels can map to their exact active-program replacements.
const exactProgramAliases = new Map([
  ["performance acting dance production", "Performance: Acting/Dance/Design and Production"],
  ["sports media", "Sport Media"],
]);

export function normalizeProgramLabel(value) {
  return value
    .replace(/\s*\(opens in new window\)\s*/gi, " ")
    .replace(/&/g, " and ")
    .replace(/\bmajors\b/gi, "major")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function exactProgram(label, programNames) {
  const normalized = normalizeProgramLabel(label);
  return programNames.filter((name) => normalizeProgramLabel(name) === normalized);
}

function groupedProgramParts(label) {
  return label.split(/\s*,\s*|\s+and\s+|\s*\/\s*/i).map((part) => part.trim()).filter(Boolean);
}

export function resolveProgramAssociation(label, programNames) {
  const exact = exactProgram(label, programNames);
  if (exact.length === 1) return { status: "exact", matched_programs: exact, unresolved_parts: [] };
  if (exact.length > 1) return { status: "unresolved", matched_programs: [], unresolved_parts: [label] };

  const alias = exactProgramAliases.get(normalizeProgramLabel(label));
  if (alias && programNames.includes(alias)) return { status: "alias", matched_programs: [alias], unresolved_parts: [] };

  if (normalizeProgramLabel(label) === "engineering all") {
    const engineering = programNames.filter((name) => / Engineering(?: Co-operative Program)?$/i.test(name) && !/^Undeclared /i.test(name));
    return engineering.length ? { status: "grouped", matched_programs: engineering, unresolved_parts: [] } : { status: "unresolved", matched_programs: [], unresolved_parts: [label] };
  }

  const parts = groupedProgramParts(label);
  if (parts.length < 2) return { status: "unresolved", matched_programs: [], unresolved_parts: [label] };
  const hasEngineeringSuffix = parts.some((part) => /\bEngineering\b/i.test(part));
  const matched = [];
  const unresolved = [];
  for (const part of parts) {
    const candidates = exactProgram(part, programNames);
    if (candidates.length === 1) {
      matched.push(candidates[0]);
      continue;
    }
    if (hasEngineeringSuffix) {
      const normalizedPart = normalizeProgramLabel(part.replace(/\bEngineering\b/i, ""));
      const engineeringCandidates = programNames.filter((name) => {
        const normalizedName = normalizeProgramLabel(name);
        return normalizedName === `${normalizedPart} engineering` || normalizedName.startsWith(`${normalizedPart} engineering `);
      });
      if (engineeringCandidates.length === 1) {
        matched.push(engineeringCandidates[0]);
        continue;
      }
    }
    unresolved.push(part);
  }
  if (unresolved.length || !matched.length) return { status: "unresolved", matched_programs: [...new Set(matched)], unresolved_parts: unresolved.length ? unresolved : parts };
  return { status: "grouped", matched_programs: [...new Set(matched)], unresolved_parts: [] };
}

export function buildSubjectPrefixMap(courses) {
  const result = {};
  for (const course of courses) {
    const match = course.source?.match(/\/courses\/([^/]+)\/([A-Z]{2,4})\//i);
    if (!match) continue;
    const subject = normalizeProgramLabel(match[1].replace(/-/g, " "));
    const prefix = match[2].toUpperCase();
    result[subject] = [...new Set([...(result[subject] ?? []), prefix])];
    for (const part of subject.split(" and ").filter((item) => item.length >= 6)) {
      result[part] = [...new Set([...(result[part] ?? []), prefix])];
    }
  }
  return result;
}

function codesIn(text) {
  return [...new Set(text.match(courseCodePattern) ?? [])];
}

function exceptionDetails(text) {
  const marker = text.match(/\b(?:except(?:ion)?(?: of)?|other than)\b/i);
  if (!marker || marker.index === undefined) return { restrictedText: text, exceptions: [] };
  return { restrictedText: text.slice(0, marker.index), exceptions: codesIn(text.slice(marker.index)) };
}

function subjectPrefixes(text, subjectPrefixMap, knownPrefixes) {
  const prefixes = new Set();
  for (const match of text.matchAll(/\b((?:[A-Z]{2,4})(?:\s*(?:,|or|and)\s*[A-Z]{2,4})*)\s+courses?\b/gi)) {
    const after = text.slice((match.index ?? 0) + match[0].length);
    if (/^\s+between\b/i.test(after)) continue;
    for (const acronym of match[1].match(/\b[A-Z]{2,4}\b/g) ?? []) {
      if (knownPrefixes.has(acronym)) prefixes.add(acronym);
    }
  }
  const normalized = ` ${normalizeProgramLabel(text)} `;
  for (const [subject, subjectCodes] of Object.entries(subjectPrefixMap)) {
    const phrase = ` ${subject} `;
    let start = normalized.indexOf(phrase);
    while (start >= 0) {
      const tail = normalized.slice(start + phrase.length);
      const courseWord = tail.search(/\bcourses?\b/);
      if (courseWord >= 0 && courseWord <= 80 && !/^\s+courses?\s+between\b/.test(tail)) {
        for (const prefix of subjectCodes) prefixes.add(prefix);
        break;
      }
      start = normalized.indexOf(phrase, start + phrase.length);
    }
  }
  return [...prefixes];
}

function sentenceFragments(text) {
  return text.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
}

function restrictionConditions(sentence) {
  const admission = sentence.match(/\badmitted\s+Fall\s+(\d{4})\s+and\s+(before|after)\b/i);
  const scopes = [];
  for (const pattern of [
    /(?:^|:)\s*([^:]*?\b(?:Major|Stream|Option)s?)\s*:/gi,
    /\bstudents?\s+in\s+the\s+([^:]*?\b(?:Major|Stream|Option)s?)\s*:/gi,
    /[-–]\s*([A-Za-z][A-Za-z &-]*?\bOption)\s+students?\b/gi,
  ]) {
    for (const match of sentence.matchAll(pattern)) {
      const scope = match[1].replace(/^Students admitted[^:]*:\s*/i, "").trim();
      if (scope && !scopes.includes(scope)) scopes.push(scope);
    }
  }
  return { ...(admission ? { admission: { year: Number(admission[1]), direction: admission[2].toLowerCase() } } : {}), scopes };
}

export function classifyRestrictionText(text, subjectPrefixMap) {
  const knownPrefixes = new Set(Object.values(subjectPrefixMap).flat());
  return sentenceFragments(text).map((sentence) => {
    const conditional = /\badmitted\b|\bstudents? in the\b|\b(?:major|stream|option)s?\b|\bdegree completion\b|\b4\s*-?\s*yr\b|\bwho choose\b/i.test(sentence);
    const numerical = /\b(?:may take only|only (?:one|two|three|four|five|six|seven|eight|\d+)|no more than|maximum of|minimum of)\b/i.test(sentence);
    const { restrictedText, exceptions } = exceptionDetails(sentence);
    const explicitCodes = codesIn(restrictedText);
    const ranges = [...restrictedText.matchAll(/\b([A-Z]{2,4}) courses? between \1 (\d{3}) and \1 (\d{3})\b/gi)]
      .map((match) => ({ prefix: match[1].toUpperCase(), minimum: Number(match[2]), maximum: Number(match[3]) }));
    const prefixes = subjectPrefixes(restrictedText, subjectPrefixMap, knownPrefixes);
    const categories = [
      ...(explicitCodes.length ? ["explicit_course_exclusion"] : []),
      ...(prefixes.length || ranges.length ? ["subject_prefix_exclusion"] : []),
      ...(exceptions.length ? ["exception"] : []),
      ...(conditional ? ["conditional"] : []),
      ...(numerical ? ["numerical_limit"] : []),
    ];
    const hasExclusionLanguage = /not available|cannot|may not include|\bNo\s+[A-Z]|other than/i.test(sentence);
    const enforceable = !conditional && !numerical && (explicitCodes.length || prefixes.length || ranges.length) && hasExclusionLanguage;
    const status = enforceable ? "enforced" : conditional ? "conditional" : numerical ? "informational" : hasExclusionLanguage ? "unresolved" : "informational";
    return { text: sentence, status, categories: categories.length ? categories : ["informational_or_unsupported"], explicit_codes: explicitCodes, prefixes, ranges, exceptions, conditions: restrictionConditions(sentence) };
  });
}

export function auditRestrictionRecords(records, programNames, courses, source) {
  const subjectPrefixMap = buildSubjectPrefixMap(courses);
  return records.map((record) => {
    const association = resolveProgramAssociation(record.program_label, programNames);
    return { ...record, source, association_status: association.status, matched_programs: association.matched_programs, unresolved_parts: association.unresolved_parts, clauses: classifyRestrictionText(record.text, subjectPrefixMap) };
  });
}

export function restrictionsForProgram(programName, records = []) {
  return records.filter((record) => record.matched_programs?.includes(programName));
}

export function conditionApplies(clause, activeContext = []) {
  const context = normalizeProgramLabel(activeContext.join(" "));
  const admission = clause.conditions?.admission;
  if (admission && !context.includes(`fall ${admission.year} ${admission.direction}`) && !context.includes(`admitted fall ${admission.year} and ${admission.direction}`)) return false;
  const scopes = clause.conditions?.scopes ?? [];
  if (scopes.length && !scopes.some((scope) => context.includes(normalizeProgramLabel(scope)))) return false;
  return Boolean(admission || scopes.length) && !/\bwho choose\b|\bdegree completion\b|\b4\s*-?\s*yr\b/i.test(clause.text);
}

export function permittedByRestrictions(course, restrictions, activeContext = []) {
  const [prefix, numberText] = course.code.split(" ");
  const number = Number(numberText);
  for (const restriction of restrictions) {
    for (const clause of restriction.clauses ?? []) {
      const applicable = clause.status === "enforced" || (clause.status === "conditional" && conditionApplies(clause, activeContext));
      if (!applicable || clause.exceptions.includes(course.code)) continue;
      if (clause.explicit_codes.includes(course.code) || clause.prefixes.includes(prefix)) return false;
      if (clause.ranges.some((range) => range.prefix === prefix && number >= range.minimum && number <= range.maximum)) return false;
    }
  }
  return true;
}
