function cleanLinkText(text) {
  return text
    .replace(/\s*\(opens in new window\)\s*/gi, " ")
    .replace(/[.،,;:]+$/g, "")
    .trim();
}

function phrasePattern(text) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?:^|\\W)${escaped}(?=\\W|$)`, "i");
}

export function academicTableReferences(requirementText, links = []) {
  return [...new Set(links
    .filter((link) => link?.url && cleanLinkText(link.text ?? "") && phrasePattern(cleanLinkText(link.text)).test(requirementText))
    .map((link) => link.url))];
}

export function resolveAcademicTables(tableReferences, tables) {
  const references = new Set(tableReferences);
  return tables.filter((table) => references.has(table.source));
}
