# Phase 4B structured academic-requirement model

Status: design only. This document does not authorize production publication or UI integration.

## Goals and evidence boundary

The model represents official curriculum semantics without deriving meaning from similar names, URL shape, adjacency alone, or planner convenience. Every node preserves raw wording and provenance. A parser may propose nodes, but only evidence-validated nodes become selectable. Unresolved evidence remains visible and unavailable.

The design separates three questions:

1. **Requirement completion:** Is the selected requirement structure complete?
2. **Candidate validity:** Is a selected course in the exact referenced table and permitted after applicable restrictions?
3. **Course eligibility:** Do completed courses appear to satisfy the selected course's parsed prerequisites?

Prerequisites never determine whether a bundle is structurally complete, and bundle completion never claims enrolment eligibility.

## Common node envelope

```json
{
  "schema_version": "1.0",
  "id": "stable-program-path-period-occurrence-id",
  "type": "all_of",
  "label": "Published requirement label",
  "raw_text": "Complete official wording",
  "placement": {
    "program_id": "media-production",
    "path_key": "fall-2026-after",
    "concentration_key": null,
    "cohort": { "admitted_fall": 2026, "direction": "after" },
    "period": "7th & 8th Semester",
    "term": 7,
    "order": 4
  },
  "provenance": {
    "source_url": "https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/",
    "calendar_year": "2026-2027",
    "evidence_id": "collected-page-sha:block-index",
    "verified_on": "2026-09-03",
    "evidence_status": "live_and_preserved_match"
  },
  "validation": {
    "status": "proven",
    "diagnostic": null
  },
  "children": []
}
```

`id` is stable across wording-only changes. It is derived from canonical program, path/cohort, placement, owning requirement, alternative position, and occurrence position—not from display text alone. Every sibling ID is unique. `order` preserves official display order. `raw_text` is never used as an identity or silently rewritten.

Validation status is one of `proven`, `partially_proven`, or `unresolved`. Only proven selectable nodes may accept selections. A partially proven ancestor may expose proven children for inspection but cannot report the ancestor complete while an unresolved mandatory child remains.

## Node types and semantics

| Type | Meaning | Allowed children | Completion |
|---|---|---|---|
| `all_of` | Every child is required. | Any requirement node except an unwrapped candidate-only table leaf. | All selectable children complete and no mandatory unresolved child. |
| `any_of` | Exactly one complete alternative becomes active. | Normally `bundle`; a simple leaf is migrated into a one-child bundle. | The active alternative is complete. |
| `bundle` | Named collection that remains intact when used as an alternative. | `all_of`, `choose_n`, `course_reference`, `conditional`, `informational`, `unresolved`. | Every required child is complete. |
| `choose_n` | Select a stated number of distinct expanded candidates. | One or more `course_reference` or `table_reference` candidate sources. | Selected count is within `[minimum, maximum]`; exact-N has equal bounds. |
| `course_reference` | One exact catalogue course. | None. | The required course is selected/placed; completion marking remains a separate student fact. |
| `table_reference` | Candidate provider identified by one exact canonical academic-table URL, optionally one exact table group. | None. | Never completes by itself; it supplies candidates to its owning `choose_n`. |
| `conditional` | Child requirement applies only when a defined tracked predicate is true. | One requirement subtree; informational siblings may be attached separately. | Inactive predicates are not applicable, not completed. Active predicates delegate to the child. |
| `informational` | Official explanation that creates no selectable obligation. | None; links are annotations. | Not applicable to completion. |
| `obsolete_or_replaced` | Official evidence proves supersession and records the replacement evidence. | At most one replacement subtree. | Old node is never selectable; only an evidence-proven replacement may activate. |
| `unresolved` | Meaning, reference, or association cannot be proven safely. | None. | Never selectable and never complete. |

### `choose_n`

```json
{
  "type": "choose_n",
  "selection": {
    "minimum": 2,
    "maximum": 2,
    "distinct": true,
    "reuse_scope": "requirement-root"
  },
  "children": [
    {
      "type": "table_reference",
      "table_url": "https://www.torontomu.ca/calendar/2026-2027/programs/.../table_i/",
      "group_key": "humanities"
    }
  ]
}
```

`minimum === maximum` means exactly N. A null `maximum` means at least N only when the official wording proves that meaning. Candidate sources expand before the count is evaluated. A table leaf counts selected courses, not the table node. Duplicate course selections are rejected within `reuse_scope` unless official evidence explicitly permits reuse.

### Conditions

Predicates use a closed registry of tracked contexts:

- `program_path`
- `concentration`
- `option`
- `stream`
- `admission_cohort`
- `program_format`

Each has typed operators and values. Free-form conditions are not executable; they become an unresolved child or informational note. A label resembling a tracked context is insufficient evidence.

## Alternative activation and state transitions

An `any_of` stores one `active_child_id`. Activating an alternative:

1. validates that the child is a selectable, proven bundle;
2. deactivates the previous bundle;
3. retains previous selections only as inactive draft state, never as active completion credit;
4. prompts before discarding drafts if Phase 4C chooses destructive clearing;
5. recomputes candidate restrictions and completion for the new bundle.

Selections are keyed by stable leaf occurrence ID, not course code or repeated wording. This prevents identical Media Production phrases in different semesters/options from sharing state.

## Tables, restrictions, and prerequisites

Table resolution is exact URL equality against the canonical table registry. `group_key`, when present, must resolve to one exact group within that table. Candidate selection fails if the course is outside the resolved set.

Program restrictions filter the candidate set after exact table resolution. Filtering cannot alter the bundle tree, reduce the official required count, or silently turn an impossible requirement into a completed one. If filtering leaves fewer candidates than the minimum, validation reports an impossible requirement and the UI fails closed.

After a course is selected, the existing conservative prerequisite evaluator evaluates that course. `manual_check` remains visible. Eligibility state does not decide whether the structural slot is filled or whether its parent bundle is complete.

## Existing-data migration

- Fixed course block → `course_reference`.
- Ordinary single table slot → `choose_n` with `minimum: 1`, `maximum: 1`, and one exact `table_reference` child.
- Repeated ordinary slot → one `choose_n` with the published count, preserving distinct selections.
- Shared liberal/open requirement → `choose_n` whose candidate provider identifies the shared exact source and retains restriction records.
- Existing required group with a plain list → `choose_n` over explicit `course_reference` children when the wording says choose N; otherwise `all_of`.
- Minor groups use the same nodes in a separate `minor` ownership scope; no automatic double-counting is inferred.
- Informational evidence blocks remain `informational` and are never migrated to slots.
- Unknown or stale table links become `unresolved`; URL similarity never migrates them.

Phase 4C should introduce the schema beside the current flat representation, compare derived ordinary-slot output against the existing output, and switch consumers only after parity fixtures pass. The Phase 4B fixtures include an unaffected Computer Science fixed-course/table example for this purpose.

## Required validation invariants

Validators must reject:

1. unknown node types;
2. missing stable IDs or duplicate sibling IDs;
3. empty `all_of`, `any_of`, `bundle`, or `choose_n` nodes;
4. `choose_n` values below one, `maximum < minimum`, exact counts larger than the distinct expanded candidate set, or ambiguous missing bounds;
5. table references outside an owning `choose_n` candidate-source position;
6. unknown/non-canonical/non-exact table URLs or unknown group keys;
7. unknown course codes without unresolved provenance;
8. executable conditions outside the tracked context registry;
9. informational or unresolved nodes marked selectable or completed;
10. obsolete nodes without official supersession evidence;
11. cycles, repeated object identities, or a child with multiple structural parents;
12. selection reuse outside the declared reuse scope;
13. selected courses outside the exact expanded table/group set;
14. a bundle reported complete with an incomplete child;
15. an `any_of` reported complete with zero or multiple active alternatives;
16. a partial bundle represented as a completed alternative;
17. restriction filtering that changes required counts or bundle membership;
18. a partially proven or unresolved mandatory subtree reported complete.

Graph validation uses a depth-first color set (`unvisited`, `visiting`, `visited`) and rejects back edges. Selection validation operates on occurrence IDs so the same course code in separate official alternatives is not itself a graph cycle.

## Phase 4C UI states (not implemented here)

The UI will need distinct states for inactive alternative, active/incomplete bundle, active/complete bundle, candidate selection, condition not applicable, informational note, partially proven evidence, unresolved/disabled requirement, impossible-after-filtering, and stale-source warning.

Students must be able to see the complete official alternative before choosing it, the fixed and selectable children together, exact counts, cohort/path applicability, inactive saved drafts, official raw wording, and source diagnostics. The UI must never label an unresolved node selectable or imply that structural completion proves enrolment eligibility.

## Engineering decisions versus official facts

Official facts are the published group wording, order, exact links, courses, counts, alternatives, and cohort/path labels recorded in the evidence inventory. Stable IDs, inactive draft retention, the node envelope, validation algorithms, and UI state names are engineering decisions. They may change during review without changing academic meaning.
