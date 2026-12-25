import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement>(null);
  const resultsPosition = useRef(0);
  const restoreResults = useRef(false);
  const panelOpen = Boolean(details);
  useMobileCourseSheet(active && panelOpen, panelRef, openerRef);
  const results: CourseRecord[] = useMemo(() => searchCatalogue(courses, query), [courses, query]);

  const inspectResult = (code: string, opener: HTMLElement) => {
    resultsPosition.current = window.scrollY;
    openerRef.current = opener;
    inspect(code);
  };
  const backToResults = useCallback(() => {
    restoreResults.current = true;
    inspect("");
  }, [inspect]);
  useLayoutEffect(() => {
    if (panelOpen || !restoreResults.current) return;
    restoreResults.current = false;
    (openerRef.current?.isConnected ? openerRef.current : inputRef.current)?.focus({ preventScroll: true });
    window.scrollTo({ top: resultsPosition.current, behavior: "instant" });
  }, [panelOpen]);
  useEffect(() => {
    if (!active || !panelOpen) return;
    panelRef.current?.scrollTo(0, 0);
    panelRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      backToResults();
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [active, backToResults, panelOpen, selectedCode]);

  return <section className={`minor-browser catalogue-browser${details ? " has-panel" : ""}`} aria-labelledby="catalogue-heading">
    <h1 id="catalogue-heading">Search</h1>
    <div className="catalogue-workspace">
      <div>
        <form className="catalogue-picker" onSubmit={(event) => {
          event.preventDefault();
          if (results.length && inputRef.current) inspectResult(results[0].code, inputRef.current);
        }}>
          <label>Search the course catalogue<input ref={inputRef} type="search" placeholder="Course code or title" value={query} onChange={(event) => {
            setQuery(event.target.value);
            inspect("");
          }} /></label>
        </form>
        {query.trim() ? <p role="status">{results.length ? `${results.length} ${results.length === 1 ? "course" : "courses"} found` : "No courses match your search. Try a course code or part of its title."}</p> : <p>Enter a course code or title to find courses across the TMU catalogue.</p>}
        {results.length > 0 && <ul className="catalogue-results">{results.map((course) => <li key={course.code}>
          <button type="button" aria-current={selectedCode === course.code ? "true" : undefined} onClick={(event) => inspectResult(course.code, event.currentTarget)}>
            <strong>{course.code}</strong> <span>{course.name}</span>
          </button>
        </li>)}</ul>}
      </div>
      {details && <aside ref={panelRef} className="detail-panel" aria-label="Search course details" aria-live="polite">
        <button className="panel-close" type="button" onClick={backToResults}>Back to results</button>
        {details}
      </aside>}
    </div>
  </section>;
}
