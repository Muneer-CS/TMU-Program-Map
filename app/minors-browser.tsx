import { useState } from "react";
import { minorCourseContext } from "./minor-browser-data.mjs";
import { minorPairContext, minorScopeForProgram, scopeEvidenceForGroup, unattachedScopeEvidence } from "./structured-requirements.mjs";
import MinorPairRule from "./minor-pair-rule";
import type { AtlasMinor, CourseRecord } from "./page";

type Props = {
  minors: AtlasMinor[];
  majorName?: string;
  program?: { id: string; source: string };
  overlap: { required: Set<string>; coreElectives: Set<string> };
  courseMap: Map<string, CourseRecord>;
  parsedPrerequisites: Parameters<typeof minorCourseContext>[1];
  displayName: (name: string) => string;
};

type Constraint = { id: string; raw_text: string; min: number; max: number | null; target_group_ids: string[] };
type Evidence = { id: string; type: string; raw_text: string };
type Candidate = { id: string; course_code?: string; raw_text: string };
type Group = { id: string; role: string; raw_text: string; candidates: Candidate[]; paired_alternatives?: Parameters<typeof MinorPairRule>[0]["rule"] };

function Limits({ constraint }: { constraint: Constraint }) {
  return <span>Minimum {constraint.min}{constraint.max == null ? " · No separate maximum stated" : ` · Maximum ${constraint.max}`}</span>;
}

function EvidenceNotes({ nodes }: { nodes: Evidence[] }) {
  return nodes.map((node) => <p className="minor-evidence" key={node.id}>
    {node.type === "unresolved" && <strong>Check with TMU: </strong>}{node.raw_text}
  </p>);
}

export default function MinorsBrowser({ minors, majorName, program, overlap, courseMap, parsedPrerequisites, displayName }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const normalize = (name: string) => name.toLocaleLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const matches = minors.filter((minor) => normalize(displayName(minor.name)).includes(normalize(query.trim())));
  const minor = minors.find((entry) => entry.name === selected);
  const scope = minorScopeForProgram(minor?.structured_requirements, program?.id);
  const groups: Group[] = scope?.groups ?? [];
  const constraints: Constraint[] = scope?.constraints ?? [];
  const context = scope ? minorCourseContext(scope, parsedPrerequisites) : null;

  return <section className="minor-browser" aria-labelledby="minors-heading">
    <h1 id="minors-heading">Minors</h1>
    <form className="minor-picker" onSubmit={(event) => {
      event.preventDefault();
      if (matches.length === 1) {
        setSelected(matches[0].name);
        setQuery("");
      }
    }}>
      <label>Search minors<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label>Choose a minor<select value={matches.some((entry) => entry.name === selected) ? selected : ""} disabled={!matches.length} onChange={(event) => {
        setSelected(event.target.value);
        setQuery("");
      }}>
        <option value="">Select a minor</option>
        {matches.map((entry) => <option key={entry.name} value={entry.name}>{displayName(entry.name)}</option>)}
      </select></label>
      <p role="status">{matches.length ? `${matches.length} ${matches.length === 1 ? "minor" : "minors"} available` : minors.length ? "No minors match your search." : "Loading minors…"}</p>
    </form>
    {minor && <article className="minor-curriculum" aria-labelledby="minor-name">
      <h2 id="minor-name">{displayName(minor.name)}</h2>
      <p>{minor.required_course_count == null ? scope?.raw_text : <strong>{minor.required_course_count} courses required</strong>}</p>
      <a href={minor.source} target="_blank" rel="noreferrer">Official TMU minor requirements · {scope?.provenance?.calendar_year ?? minor.source.match(/\d{4}-\d{4}/)?.[0] ?? "Calendar"}</a>
      {majorName && <p>Major overlap is shown for {majorName} on your selected path. Check TMU rules before applying a course to both credentials.</p>}
      {scope ? <>
        <p>A course listed in multiple groups can count once toward this minor. Check the official calendar for permitted combinations and any program-specific conditions. Prerequisite references may be alternatives or part of a larger requirement.</p>
        {constraints.filter((rule) => rule.target_group_ids.length > 1 && rule.raw_text !== scope.raw_text).map((rule) =>
          <p key={rule.id}><strong>{rule.raw_text}</strong> <Limits constraint={rule} /></p>)}
        {groups.map((group) => {
          const candidates = [...new Map(group.candidates.map((candidate) => [candidate.course_code ?? candidate.id, candidate])).values()];
          const candidateNotes = [...new Set(group.candidates.map((candidate) => candidate.raw_text).filter((wording) =>
            /[*†‡]/.test(wording) || (wording.match(/\b[A-Z]{2,4}\s+\d{3}\b/g)?.length ?? 0) > 1
          ))];
          candidates.sort((a, b) => Number(context!.dependents.has(b.course_code ?? "")) - Number(context!.dependents.has(a.course_code ?? "")));
          return <section className="minor-browser-group" key={group.id}>
            <h3>{group.raw_text}</h3>
            {group.paired_alternatives && <MinorPairRule rule={group.paired_alternatives} context={minorPairContext(program)} />}
            {group.role === "fixed" && <p>All listed courses are required.</p>}
            {constraints.filter((rule) => rule.target_group_ids.length === 1 && rule.target_group_ids[0] === group.id).map((rule) =>
              <p key={rule.id}><Limits constraint={rule} /></p>)}
            <ul>{candidates.map((candidate) => {
              const code = candidate.course_code ?? "";
              const course = courseMap.get(code);
              const dependents = context!.dependents.get(code);
              return <li key={candidate.id}>
                <div><strong>{code || "Official reference"}</strong> {course?.name ?? candidate.raw_text}</div>
                {!course && <small>Check this course with TMU.</small>}
                {overlap.required.has(code) && <small>Required by your major</small>}
                {overlap.coreElectives.has(code) && <small>Listed as a core elective</small>}
                {(context!.groupsByCode.get(code)?.size ?? 0) > 1 && <small>Listed in multiple groups · counts once</small>}
                {dependents && <small>Listed as a prerequisite by {Array.from(dependents).join(", ")}</small>}
              </li>;
            })}</ul>
            {candidateNotes.length > 0 && <details><summary>Official wording for alternatives and notes</summary><ul>
              {candidateNotes.map((wording) => <li key={wording}>{wording}</li>)}
            </ul></details>}
            <EvidenceNotes nodes={scopeEvidenceForGroup(scope, group.id)} />
          </section>;
        })}
        <EvidenceNotes nodes={unattachedScopeEvidence(scope)} />
      </> : <p role="status">Check the official calendar for this minor’s requirements.</p>}
      {minor.exclusions.length > 0 && <section><h3>Exclusions</h3><ul>{minor.exclusions.map((exclusion) => <li key={exclusion}>{exclusion}</li>)}</ul></section>}
      {minor.notes.length > 0 && <section><h3>Official notes</h3>{[...new Set(minor.notes)].filter((note) =>
        note !== scope?.raw_text && !groups.some((group) => group.raw_text === note) &&
        !constraints.some((rule) => rule.raw_text === note) && !scope?.evidence_nodes?.some((node: Evidence) => node.raw_text === note)
      ).map((note) => <p key={note}>{note}</p>)}</section>}
    </article>}
  </section>;
}
