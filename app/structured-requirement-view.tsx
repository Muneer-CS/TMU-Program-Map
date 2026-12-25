import React from "react";
/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  assignScopeCourse,
  minorPairContext,
  alternativeSelectable,
  predicateState,
  requirementProgress,
  scopeAssignmentAllowed,
  scopeEvidenceForGroup,
  selectableCandidates,
  selectionScopeProgress,
  switchAlternative,
  unattachedScopeEvidence,
} from "./structured-requirements.mjs";
import MinorPairRule from "./minor-pair-rule";
import { studentFacingReview } from "./student-facing-language.mjs";

type Props = {
  node: any;
  instanceId: string;
  owner: string;
  plannerState: any;
  setPlannerState: React.Dispatch<React.SetStateAction<any>>;
  adapterOptions: any;
  courseMap: Map<string, any>;
  completed: Set<string>;
  eligibility: boolean;
  prerequisiteStatuses: Pick<Map<string, string>, "get">;
  minorCodes: Set<string>;
  onOpenCourse: (code: string, id?: string) => void;
  onOpenChoice: (choice: any) => void;
  semesterKey?: string;
  hiddenCourseRenderIds?: Set<string>;
  occurrenceId?: string;
  courseFocus?: (code: string) => string | undefined;
};

function statusText(status: string) {
  if (status === "complete") return "Selection complete";
  if (status === "incomplete") return "Selection incomplete";
  if (status === "unresolved") return "Unresolved official requirement";
  if (status === "not_applicable") return "Check this requirement manually";
  return "Not selected";
}

function CourseButton({ code, id, courseMap, completed, eligibility, prerequisiteStatuses, minorCodes, onOpenCourse, hiddenCourseRenderIds, courseFocus, planningLabel = "Required course" }: any) {
  if (hiddenCourseRenderIds?.has(id)) return null;
  const course = courseMap.get(code);
  const prerequisite = completed.has(code) ? "completed" : prerequisiteStatuses.get(code) ?? "none";
  const prerequisiteText = prerequisite === "completed" ? "Completed" : prerequisite === "met" ? "Known prerequisites met" : prerequisite === "unmet" ? "Known prerequisites unmet" : prerequisite === "manual_check" ? "Manual prerequisite check required" : "No prerequisites listed";
  return <button type="button" className={`course-node course${minorCodes.has(code) ? " minor-match" : ""}${eligibility ? ` prerequisite-${prerequisite}` : ""}`} data-focus={courseFocus?.(code)} data-code={code} data-codes={code} aria-label={`${code} ${course?.name ?? "Catalogue details unavailable"}. ${planningLabel}. ${completed.has(code) ? "Completed" : "Not marked completed"}${eligibility ? `. ${prerequisiteText}` : ""}`} onClick={() => onOpenCourse(code, id)}>
    <strong>{code}</strong><span>{course?.name ?? "Official reference; catalogue details unavailable"}</span>
    <small>{planningLabel}</small>{completed.has(code) && <small>Completed</small>}{minorCodes.has(code) && <small>Counts toward selected minor</small>}{eligibility && <small className="prerequisite-state-text">{prerequisiteText}</small>}
  </button>;
}

export default function StructuredRequirementView(props: Props) {
  const { node, instanceId, owner, plannerState, setPlannerState, adapterOptions, courseMap, completed, eligibility, prerequisiteStatuses, minorCodes, onOpenCourse, onOpenChoice, semesterKey, hiddenCourseRenderIds, occurrenceId, courseFocus } = props;
  if (!node) return <article className="requirement-warning" role="alert"><strong>Unresolved official information</strong><p>This official requirement cannot currently be displayed safely. Check the official source before planning it.</p></article>;
  const childProps = (child: any, suffix = child.id) => ({ ...props, node: child, instanceId: `${instanceId}/${suffix}` });

  if (node.type === "course_reference") {
    if (!courseMap.has(node.course_code)) return <article className="requirement-warning" role="status"><strong>{node.course_code}</strong><p>Official course reference unavailable in the current catalogue. Manual verification required.</p><a href={node.provenance?.source_url} target="_blank" rel="noreferrer">Official source</a></article>;
    return <CourseButton code={node.course_code} id={instanceId} {...{ courseMap, completed, eligibility, prerequisiteStatuses, minorCodes, onOpenCourse, hiddenCourseRenderIds, courseFocus }} />;
  }

  if (node.type === "choose_n") {
    const candidates = selectableCandidates(node, { ...adapterOptions, courseMap });
    const allowedCodes = candidates.filter((candidate: any) => candidate.selectable && candidate.code).map((candidate: any) => candidate.code);
    const unresolved = node.children?.find((child: any) =>
      (child.type === "unresolved" || child.informational_purpose === "archived_selection_rules") && child.diagnostic);
    if (!allowedCodes.length && unresolved) return <article className="structured-choice" data-requirement-id={node.id}>
      <div className="structured-choice-heading"><strong>{node.raw_text}</strong><button type="button" disabled>Choose {node.selection.minimum}</button></div>
      <p>{unresolved.diagnostic}</p>
      <a className="structured-source" href={unresolved.provenance.source_url} target="_blank" rel="noreferrer">Official selection rules</a>
      {unresolved.additional_sources?.map((source: string) => <a key={source} className="structured-source" href={source} target="_blank" rel="noreferrer">Additional official table</a>)}
    </article>;
    const unavailable = candidates.filter((candidate: any) => !candidate.selectable);
    const allowed = new Set(allowedCodes);
    const maximum = node.selection?.maximum ?? node.selection?.minimum ?? 1;
    const selectedCodes = [...new Set<string>((plannerState.selections?.[instanceId] ?? []).filter((code: string) => allowed.has(code)))].slice(0, maximum);
    const progress = requirementProgress(node, instanceId, { ...plannerState, selections: { [instanceId]: selectedCodes } });
    const openElective = candidates.some((candidate: any) => candidate.openElective);
    return <article className="structured-choice" data-requirement-id={node.id}>
      <div className="structured-choice-heading"><div><strong>{node.raw_text}</strong><small>{progress.text}</small></div><button type="button" disabled={!allowedCodes.length && !openElective} aria-label={`Choose courses for ${node.raw_text}`} onClick={() => onOpenChoice({
        id: instanceId, structuredInstanceId: instanceId, originOccurrenceId: occurrenceId, officialSemesterKey: semesterKey,
        definitionId: node.id, requirementNode: node, code: node.raw_text, name: "Search exact official candidates", type: "slot", allowedCodes, maximum,
        source: candidates.find((candidate: any) => candidate.source)?.source ?? node.provenance?.source_url,
        evidence: node.raw_text, unavailableCandidates: unavailable, openElective,
      })}>{selectedCodes.length ? "Change selection" : !allowedCodes.length && openElective ? "Review courses" : semesterKey ? `Choose ${node.selection?.minimum ?? 1}` : "Choose courses"}</button></div>
      <p className={`planning-status status-${progress.status}`} aria-live="polite">{statusText(progress.status)} · {selectedCodes.length} of {node.selection?.minimum ?? 1} selected</p>
      {selectedCodes.length > 0 && <div className="selected-requirement-courses">{selectedCodes.map((code: string) => <CourseButton key={code} code={code} id={`${instanceId}-${code}`} planningLabel="Elective choice · Planned course" {...{ courseMap, completed, eligibility, prerequisiteStatuses, minorCodes, onOpenCourse, hiddenCourseRenderIds, courseFocus }} />)}</div>}
      {!openElective && unavailable.length > 0 && <details className="unavailable-candidates"><summary>{unavailable.length} unavailable or conditional official course{unavailable.length === 1 ? "" : "s"}</summary>{unavailable.map((candidate: any, index: number) => <p key={`${candidate.code}-${index}`}><strong>{candidate.code ?? "Official table"}</strong> — {studentFacingReview(candidate.reason, "TMU lists this course, but the planner cannot currently confirm that it applies here. Check the official source.")}</p>)}</details>}
      {candidates.some((candidate: any) => candidate.source) && <a className="structured-source" href={candidates.find((candidate: any) => candidate.source)?.source} target="_blank" rel="noreferrer">Official table source</a>}
    </article>;
  }

  if (node.type === "any_of") {
    const activeId = plannerState.activeAlternatives?.[instanceId];
    const active = (node.children ?? []).find((child: any) => child.id === activeId);
    const progress = requirementProgress(node, instanceId, plannerState, adapterOptions);
    return <fieldset className="structured-group any-of"><legend>{node.raw_text}</legend><p className={`planning-status status-${progress.status}`} aria-live="polite">{progress.text}</p><div className="alternative-controls">{(node.children ?? []).map((child: any, index: number) => { const disabled = !alternativeSelectable(child); return <label key={child.id}><input type="radio" name={instanceId} checked={activeId === child.id} disabled={disabled} onChange={() => setPlannerState((current: any) => switchAlternative(current, instanceId, node, child.id, { ...adapterOptions, courseMap }))} />Alternative {index + 1}: {child.label ?? child.raw_text}{disabled ? " — unavailable" : ""}</label>; })}</div>{active && <div className="active-alternative"><StructuredRequirementView {...childProps(active, active.id)} /></div>}</fieldset>;
  }

  if (node.type === "bundle" || node.type === "all_of") {
    const progress = requirementProgress(node, instanceId, plannerState, adapterOptions);
    return <section className={`structured-group ${node.type}`} aria-label={node.raw_text}><div className="structured-group-title"><strong>{node.type === "bundle" ? node.label ?? node.raw_text : node.raw_text}</strong><small>{node.type === "bundle" ? `Complete this option · ${statusText(progress.status)}` : `Every item is required · ${statusText(progress.status)}`}</small></div><div className="structured-children">{(node.children ?? []).map((child: any) => <StructuredRequirementView key={child.id} {...childProps(child)} />)}</div></section>;
  }

  if (node.type === "conditional") {
    const state = predicateState(node.predicate, { activePath: adapterOptions.activeContext?.[0], admissionCohort: adapterOptions.admissionCohort });
    if (state === "met") return <section className="structured-group conditional"><strong>Condition applies</strong><p>{node.raw_text}</p>{(node.children ?? []).map((child: any) => <StructuredRequirementView key={child.id} {...childProps(child)} />)}</section>;
    return <article className="requirement-condition" role="status"><strong>{state === "unmet" ? "Condition does not apply to this path" : "Check this requirement manually"}</strong><p>{node.raw_text}</p></article>;
  }

  if (node.informational_purpose === "archived_required_course") return <article className="requirement-information">
    <strong>{node.raw_text}</strong><p>Required in this archived curriculum. Current catalogue details are unavailable.</p>
    <a href={node.provenance.source_url} target="_blank" rel="noreferrer">Official archived requirements</a>
  </article>;
  if (node.type === "informational") return node.informational_purpose === "structural_heading" ? <p className="requirement-heading">{node.raw_text}</p> : <aside className="requirement-information"><strong>Official information</strong><p>{node.raw_text}</p>{node.provenance?.source_url && <a href={node.provenance.source_url} target="_blank" rel="noreferrer">Official source</a>}</aside>;
  if (node.type === "manual_condition") return <aside className="requirement-condition" role="status"><strong>Check this requirement manually</strong><p>{node.raw_text}</p>{node.diagnostic && <small>{studentFacingReview(node.diagnostic)}</small>}</aside>;
  if (node.type === "unresolved") return <article className="requirement-warning" role="status" data-warning-owner={owner}><strong>Unresolved official information</strong><p>{node.raw_text}</p><small>{studentFacingReview(node.diagnostic ?? node.validation?.diagnostic)}</small>{(node.provenance?.source_url ?? node.source_url) && <a href={node.provenance?.source_url ?? node.source_url} target="_blank" rel="noreferrer">Official source</a>}</article>;
  if (node.type === "table_reference") {
    const candidates = selectableCandidates({ children: [node] }, { ...adapterOptions, courseMap });
    return <article className="structured-choice"><strong>{node.raw_text}</strong><p>{candidates.some((candidate: any) => candidate.selectable) ? "Use the course picker above to choose from this official table." : "This official requirement cannot currently be displayed safely."}</p><a href={node.table_url} target="_blank" rel="noreferrer">Official table source</a></article>;
  }
  if (node.type === "selection_scope") {
    const pairContext = minorPairContext(adapterOptions.program);
    const progress = selectionScopeProgress(node, plannerState, pairContext);
    const assignments = plannerState.scopeAssignments?.[node.id] ?? {};
    return <section className="selection-scope"><div className="structured-group-title"><strong>{node.raw_text}</strong><small>{progress.complete ? "Selection complete" : progress.pairApplicabilityUnverified ? `${progress.selected} unique courses selected · Pair applicability needs confirmation` : `${progress.selected} unique courses selected · Selection incomplete`}</small></div><div className="scope-constraints">{progress.constraints.map((constraint: any) => <p key={constraint.id} className={constraint.met ? "met" : "unmet"}>{constraint.raw_text} — {constraint.count}{constraint.max == null ? ` / minimum ${constraint.min}` : ` / ${constraint.min === constraint.max ? constraint.min : `${constraint.min}–${constraint.max}`}`}</p>)}</div>{(node.groups ?? []).map((group: any) => <fieldset key={group.id} className="scope-group"><legend>{group.raw_text}</legend>{group.paired_alternatives && <MinorPairRule rule={group.paired_alternatives} context={pairContext} />}<p>{group.role === "fixed" ? "Every listed course is required." : "Assign each selected course to this group. A course can count once in this minor."}</p><div className="scope-candidates">{(group.candidates ?? []).map((candidate: any) => { const code = candidate.course_code; const label = candidate.raw_text ?? code; const missing = !code || !courseMap.has(code); const assigned = assignments[code] === group.id; const assignedElsewhere = assignments[code] && !assigned; const maximumReached = !assigned && !assignedElsewhere && !missing && !scopeAssignmentAllowed(plannerState, node, group.id, code, pairContext); const action = assigned ? "Remove" : assignedElsewhere ? "Assigned to another group" : missing ? "Unavailable" : maximumReached ? (group.paired_alternatives ? "Unavailable with this pair or program" : "Maximum reached") : "Assign"; return <button key={candidate.id} type="button" disabled={missing || assignedElsewhere || maximumReached} aria-pressed={assigned} aria-label={`${action} ${label} ${group.raw_text}`} className={assigned ? "picked" : ""} onClick={() => setPlannerState((current: any) => assignScopeCourse(current, node, group.id, code, pairContext))}>{assigned ? "Selected" : assignedElsewhere ? "Assigned to another group" : missing ? "Unavailable" : maximumReached ? (group.paired_alternatives ? "Unavailable" : "Maximum reached") : "Select"} {label}</button>; })}</div>{scopeEvidenceForGroup(node, group.id).map((child: any) => <StructuredRequirementView key={child.id} {...childProps(child)} />)}</fieldset>)}{unattachedScopeEvidence(node).map((child: any) => <StructuredRequirementView key={child.id} {...childProps(child)} />)}{node.provenance?.source_url && <a className="structured-source" href={node.provenance.source_url} target="_blank" rel="noreferrer">Official minor source</a>}</section>;
  }
  return <article className="requirement-warning" role="status"><strong>Unresolved official information</strong><p>This official requirement cannot currently be displayed safely. Check the official source before planning it.</p></article>;
}
