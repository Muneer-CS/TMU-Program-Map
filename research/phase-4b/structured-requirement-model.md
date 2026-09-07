# Phase 4B structured academic-requirement model

Status: production structured-data model implemented; UI integration remains out of scope until Phase 4D.

## Definition and occurrence hierarchy

Program requirements separate reusable semantic definitions from official curriculum occurrences. `structured_requirements.definitions` holds each recursively renderable requirement definition. The program root contains `path` nodes, each path contains ordered `term` nodes, and each term contains `requirement_occurrence` leaves that reference definitions by exact `definition_id`.

Every occurrence preserves `program_id`, normalized `path_key` and `path_label`, academic year, published period, term, term kind, and order, plus one or more stable `source_occurrence_ids`. Multiple source IDs on one occurrence mean duplicate markup provenance, not extra academic requirements. Repeated academic requirements remain separate occurrence nodes. IDs derive from source content and normalized placement rather than timestamps or array positions.

`reviewed_evidence` indexes all 23 reviewed linked-prose records, their 64 source occurrences, and their enclosing semantic definition IDs. It is evidence metadata, never a detached executable requirement list. Conditions similarly carry a `condition_attachment` naming their definition, term, selection scope, group, or candidate target. A generic renderer therefore walks program → path → term → occurrence → definition and never reconstructs relationships from labels or adjacency.

## Evidence boundary

The model preserves official wording, order, exact links, stable provenance, and uncertainty. It never derives academic meaning from a similar name, URL shape, adjacency alone, or convenient arithmetic. Only evidence-validated nodes are selectable. Unknown references and ambiguous conditions remain visible and fail closed.

The model separates requirement completion, exact candidate membership, and course eligibility. Prerequisites do not decide structural completion, and structural completion never claims enrolment eligibility.

## Common envelope and stable identity

Every requirement, group, candidate source, and constraint has a deterministic kebab-case `id`. IDs derive from canonical owner, path/cohort, placement, owning scope, semantic position, and occurrence position—not display text or iteration order alone. IDs are unique within one requirement graph. Every object preserves `raw_text` and `provenance` (`source_url`, calendar year, stable evidence ID, verification date and evidence status).

`validation.status` is `proven`, `partially_proven`, or `unresolved`. Informational and unresolved objects never count toward completion. A mandatory subtree cannot report completion while any required evidence remains partial or unresolved.

## Structural node types

| Type | Meaning | Completion |
|---|---|---|
| `all_of` | Every child is required. | All required children complete. |
| `any_of` | Exactly one complete alternative is active. | The active alternative is complete. |
| `bundle` | A named collection kept intact as one alternative. | Every required child completes. |
| `choose_n` | A simple, local choice with no interacting subgroup rules. | Its positive local bounds are met. |
| `selection_scope` | One finite candidate universe governed by simultaneous parent/subgroup constraints. | One assignment satisfies every constraint. |
| `course_reference` | One exact catalogue course. | The required occurrence is selected/placed. |
| `table_reference` | Candidate provider resolved by exact canonical table URL and optional exact group label. | Never completes itself. |
| `conditional` | One subtree controlled by a proven predicate from the closed context registry. | An active predicate delegates to its child. |
| `informational` | Official non-obligation. | Not applicable. |
| `obsolete_or_replaced` | Officially superseded evidence with an evidence-backed replacement. | Old content is never selectable. |
| `unresolved` | Meaning or reference cannot be proved. | Never selectable or complete. |

`choose_n` remains appropriate for ordinary independent slots and the six reviewed Phase 4B fixtures. Its minimum is positive; an optional zero-minimum subgroup is represented inside `selection_scope`, never as an empty or silently optional `choose_n`.

## Selection scopes

```json
{
  "id": "biology-minor-selection-scope",
  "type": "selection_scope",
  "counting": {
    "unit": "unique_course",
    "identity": "course_code",
    "overlap_rule": "exclusive_group_assignment"
  },
  "groups": [
    {
      "id": "biology-fixed",
      "role": "fixed",
      "raw_text": "Published required courses",
      "candidates": [{ "id": "biology-fixed-blg143", "type": "course_reference", "course_code": "BLG 143" }]
    },
    {
      "id": "biology-group-two",
      "role": "selectable",
      "raw_text": "Group 2: A minimum of zero (0) and a maximum of two (2) of the following:",
      "candidates": [{ "id": "biology-two-bms150", "type": "course_reference", "course_code": "BMS 150" }]
    }
  ],
  "constraints": [
    {
      "id": "biology-group-two-zero-to-two",
      "type": "cardinality",
      "mode": "range",
      "min": 0,
      "max": 2,
      "optional": true,
      "target_group_ids": ["biology-group-two"],
      "raw_text": "Group 2: A minimum of zero (0) and a maximum of two (2) of the following:"
    }
  ]
}
```

A selection scope is one finite constraint system:

- `groups` are nonempty candidate sets. `role: fixed` means every fixed candidate is mandatory and must have an exact constraint equal to the group capacity. `role: selectable` means candidates are choices; fixed candidates are never offered as interchangeable choices.
- A candidate is an exact `course_reference` or `table_reference`. A table reference retains its canonical `table_url`; `group_key`, if present, is the exact published group label. Expansion never replaces the source URL and never uses prefix, substring, or fuzzy matching.
- `constraints` refer to stable `target_group_ids`. A parent constraint targets multiple groups. A subgroup constraint targets one or a proper subset. Cross-group constraints target any explicit set of group IDs, so the representation is not limited to a tree.
- Each cardinality has integer `min >= 0`; `max` is a nonnegative integer or `null` only for official minimum-only wording. `max >= min`. `mode: exact` requires equal non-null bounds; `range` records both official bounds; `minimum` uses `max: null`; `maximum` uses `min: 0` and `optional: true`.
- A zero minimum is valid only for a nonempty selectable group with explicit official zero/optional/maximum wording and provenance. It never converts missing, unresolved, or empty evidence into a valid requirement.
- A null official maximum is still finitely validated against the distinct expanded candidate capacity and any covering parent constraint. A scope with no finite candidate universe or undefined targets is invalid.
- Conditions attach applicability to a scope, group, candidate, or constraint. Only typed predicates from `program_path`, `concentration`, `option`, `stream`, `admission_cohort`, and `program_format` execute. Free text remains an informational or unresolved evidence object and does not change a count.

### Parent and subgroup interaction

All constraints apply simultaneously. Biology is not “choose 0–2 and stop”: it requires two fixed courses, exactly four courses across Groups 1 and 2, 2–4 from Group 1, 0–2 from Group 2, and exactly six across the parent scope. Black Studies similarly requires one fixed plus five electives, with Group 1 at 3–5 and Group 2 at 0–2. Law requires two fixed plus four electives, with Group 1 at 3–4 and Group 2 at 0–1.

Nested official headings may remain structural display groups, but mathematical constraints point to the leaf candidate groups they count. A parent wrapper has its own constraint over all descendant candidate group IDs. This separates display nesting from counting and supports constraints that cross branches.

### Unique counting and overlap

One course code represents one selected entity within the parent scope. If that code occurs in multiple candidate groups, `exclusive_group_assignment` assigns it to exactly one group for subgroup credit. It contributes once to every applicable parent union and never satisfies two disjoint subgroup minimums simultaneously. If official evidence explicitly permits another policy, that policy needs a separately named, reviewed rule; absent such evidence, validation fails closed.

Selection state is keyed by stable candidate occurrence ID, while uniqueness is checked by course code at the declared parent scope. This preserves provenance for duplicate listings without double-counting the selected course.

### Exact tables, restrictions, and eligibility

Table resolution is exact URL equality against the canonical registry. An optional `group_key` must equal exactly one group label. Expansion produces the exact group/table course set while retaining the source URL and group key. Unknown URLs, unknown groups, and unknown expanded course codes are unresolved—not empty sets or substitute tables.

Program restrictions filter candidates only after exact expansion. Filtering cannot change official bounds, fixed membership, or bundle structure. If filtering makes the constraint system impossible, it is reported impossible and fails closed. The conservative prerequisite evaluator runs only after a course is selected; `manual_check` remains visible and independent of structural completion.

## Feasibility and graph validation

Validation computes distinct expanded capacities and proves small systems by deterministic assignment enumeration (or an equivalent exact flow/SAT method). It checks the simultaneous parent, subgroup, fixed, cross-group, and overlap rules. A system is rejected if no assignment exists. If the implementation cannot cheaply prove a larger system, `validation.status` must be `unresolved` with a diagnostic; it cannot be assumed feasible.

Validators reject:

1. negative bounds, `max < min`, ambiguous exact counts, or bounds beyond distinct capacity;
2. empty zero-minimum groups, zero minimum without official optional evidence, undefined targets, or an unbounded candidate universe;
3. missing group/candidate IDs, duplicate/nondeterministic IDs, unknown node types, cycles, repeated object identities, or multiple structural parents;
4. ambiguous reuse/double-counting or a selected course outside its exact expanded candidate set;
5. fixed courses without an exact fixed-group constraint, or fixed courses treated as selectable alternatives;
6. unknown courses, noncanonical table URLs, non-exact table groups, or table expansion to unknown courses treated as resolved;
7. informational/unresolved content counted or marked complete, unproved executable conditions, or mandatory partial evidence marked complete;
8. impossible combinations of parent, subgroup, cross-group, fixed, and overlap constraints;
9. restriction filtering that changes official counts, or a bundle/alternative reported complete with a mandatory child incomplete.

Graph validation uses depth-first color states and rejects back edges. Feasibility operates on unique course identities and explicit group assignments, not duplicated source occurrences.

## Existing-data migration and compatibility

- Fixed block → fixed `course_reference` occurrence; interacting fixed sets become a `fixed` selection-scope group.
- Ordinary one-course table slot → positive `choose_n` with one exact `table_reference`.
- A published “from the following” heading plus its contiguous course rows → one positive `choose_n`; a row combining a fixed course and exact table remains one intact bundle option.
- Repeated independent slot → positive `choose_n` preserving distinct occurrences.
- A minor or other requirement with parent/subgroup interaction → one `selection_scope` with all relevant groups and simultaneous constraints.
- Informational evidence remains `informational`; unknown/stale links remain `unresolved`.
- No count is inferred solely because displayed group sizes add to an expected total.

The correction does not change the six original Phase 4B fixtures or the 23-record evidence classification: complete Media bundles remain intact; exact-table URLs remain exact; the stale 2021–2022 Media link remains unresolved and fail-closed; “SOC 411 or equivalent” remains partially proven with its equivalency unresolved; and existing `all_of`, `any_of`, `bundle`, conditional, and informational semantics remain unchanged.

### Narrow unresolved evidence

An `unresolved` node represents only the smallest unsupported subexpression. It must retain exact raw wording, source URL, provenance, a narrow diagnostic, `validation.status: unresolved`, and visible fail-closed behavior. A known course, exact table, complete choice list, structural heading, or attached condition cannot remain hidden solely inside broad unresolved text.

Known structure wraps narrow uncertainty. For example, a known course “or equivalent” is an `any_of` whose known course branch remains usable and whose unidentified equivalent is the unresolved leaf. A complete catalogue range is a `choose_n` with exact known candidates and only catalogue-absent boundary/reference leaves retained as unavailable evidence. Manual but structurally understood rules use `manual_condition` or `conditional`; non-obligatory headings and curriculum context use `informational`.

Repeated unresolved evidence is not copied into independent user warnings. A future generic renderer groups warnings by owner, exact source URL, exact wording, and diagnostic while preserving every node ID and source occurrence in provenance. The Phase 4C inventory and validator enforce this presentation identity without changing planner UI behavior.

Phase 4C publishes this schema beside the unchanged flat compatibility representation. Phase 4D UI work has not begun, so no planner/runtime behavior consumes the new hierarchy yet.

## Engineering decisions versus official facts

Official facts are published wording, order, links, courses, counts, alternatives, conditions, and cohort/path labels in preserved evidence. Selection-scope layout, stable-ID derivation, exclusive assignment machinery, feasibility algorithms, inactive-draft behavior, and UI state names are engineering decisions. The machine audit records normalized interpretations next to exact source wording so later review can distinguish the two.
