import { useMemo, useRef, useState, type ReactNode } from "react";
import { searchCatalogue } from "./catalogue-search.mjs";
import { useMobileCourseSheet } from "./mobile-course-sheet";
import type { CourseRecord } from "./page";

export default function CatalogueBrowser({ active, courses, selectedCode, inspect, details }: {
  active: boolean;
  courses: CourseRecord[];
  selectedCode: string;
  inspect: (code: string) => void;
  details: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  useMobileCourseSheet(active && Boolean(details), panelRef);
  const results: CourseRecord[] = useMemo(() => searchCatalogue(courses, query), [courses, query]);
  return <section className={`minor-browser catalogue-browser${details ? " has-panel" : ""}`} aria-labelledby="catalogue-heading">
    <h1 id="catalogue-heading">Search</h1>
    <div className="catalogue-workspace">
      <div>
        <form className="catalogue-picker" onSubmit={(event) => {
          event.preventDefault();
          if (results.length) inspect(results[0].code);
        }}>
          <label>Search the course catalogue<input type="search" placeholder="Course code or title" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        </form>
        {query.trim() && <p role="status">{results.length ? `${results.length} ${results.length === 1 ? "course" : "courses"} found` : courses.length ? "No courses match your search." : "Course catalogue unavailable or loading."}</p>}
        {results.length > 0 && <ul className="catalogue-results">{results.map((course) => <li key={course.code}>
          <button type="button" aria-current={selectedCode === course.code ? "true" : undefined} onClick={() => inspect(course.code)}>
            <strong>{course.code}</strong> <span>{course.name}</span>
          </button>
        </li>)}</ul>}
      </div>
      {details && <aside ref={panelRef} className="detail-panel" aria-label="Search course details" aria-live="polite">{details}</aside>}
    </div>
  </section>;
}
