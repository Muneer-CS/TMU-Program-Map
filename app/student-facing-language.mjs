const DEVELOPMENT_LANGUAGE = /phase\s+\d|structured|fail[- ]closed|legacy|bundle|occurrence id|definition id|parser|schema|audit|unsupported clause|aggregate limit/i;

export function studentFacingReview(value, fallback = "The planner cannot safely confirm how this official requirement applies. Check the official source before planning it.") {
  const text = typeof value === "string" ? value.trim() : "";
  return !text || DEVELOPMENT_LANGUAGE.test(text) ? fallback : text;
}
