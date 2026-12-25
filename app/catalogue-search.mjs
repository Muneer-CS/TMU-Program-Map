import { normalizeCourseCode } from "./course-search.mjs";

const normalize = (text) => text.toLowerCase().trim().replace(/\s+/g, " ");

export function searchCatalogue(courses, input) {
  const query = normalize(input);
  if (!query) return [];
  const compact = /^[a-z]{1,4}(?:\s*-?\s*\d{1,3}[a-z]?(?:\/[a-z])?)?$/.test(query)
    ? normalizeCourseCode(query) : null;
  return courses.flatMap((course) => {
    const code = normalizeCourseCode(course.code);
    const name = normalize(course.name);
    const rank = code === compact ? 0 : compact && code.startsWith(compact) ? 1 : name.startsWith(query) ? 2 : name.includes(query) ? 3 : -1;
    return rank < 0 ? [] : [{ course, rank }];
  }).sort((a, b) => a.rank - b.rank || a.course.code.localeCompare(b.course.code))
    .map(({ course }) => course);
}

export function minorCourseListings(minors, code) {
  return minors.flatMap((minor) => {
    const groups = (minor.structured_requirements?.groups ?? []).filter((group) =>
      group.candidates?.some((candidate) => candidate.course_code === code));
    if (!groups.length) return [];
    return [{ name: minor.name, required: groups.some((group) => group.role === "fixed") }];
  });
}
