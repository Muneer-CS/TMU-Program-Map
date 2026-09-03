# Phase 4B linked-prose requirement evidence report

Verified: 2026-09-03. Scope: evidence investigation and schema design only. No production data or UI behavior was changed.

Cardinality correction: the subsequent all-minor evidence pass is recorded in `minor-cardinality-report.md` and `minor-cardinality-audit.json`. It adds a parent `selection_scope` with simultaneous subgroup constraints to the design; it does not change any classification or evidence conclusion in this report.

## Method and reproduced inventory

The audit traverses every preserved program sequence and period block in `public/data/course-atlas.json`, selects links whose exact URL is a published academic-table source, and excludes blocks already represented by the current flat-slot heading grammar. Records are deduplicated by exact program name, curriculum period, raw text, and ordered link objects. This independently produced 64 repeated occurrences and 23 unique records across 13 programs. The two duplicated Media Production links to a 2021 table are intentionally recorded as an additional stale-evidence anomaly: that URL is not in the current published table registry, so including it in the primary current-table query would redefine the Phase 4 inventory.

| Program | Unique records |
|---|---:|
| Arts and Contemporary Studies | 2 |
| Business Technology Management | 1 |
| Computer Science | 1 |
| Criminology and History Double Major | 1 |
| Criminology and Politics and Governance Double Major | 2 |
| Criminology and Sociology Double Major | 2 |
| Economics and Finance | 1 |
| Graphic Communications Management | 1 |
| History and Sociology Double Major | 1 |
| Journalism | 2 |
| Media Production | 5 |
| Nutrition and Food | 1 |
| Politics and Governance and Sociology Double Major | 3 |
| **Total** | **23** |

The machine-readable inventory contains the complete program URL, path/cohort, period and term, heading, unabridged text, surrounding context, exact links and status, current normalized/published state, evidence, reasoning, planner behavior, visible disclosure, and prohibited inference for every record. The compact review index below does not replace those full fields.

## Record-by-record classification

| ID | Program and placement | Official meaning | Primary / nested classification | Confidence |
|---|---|---|---|---|
| `acs-1-2-concentration-note` | Arts and Contemporary Studies; five-year co-op, Fall 2026+; semesters 1–2 | Optional concentration choice timing and Table II explanation | `informational` / `table_reference` | proven |
| `acs-3-4-coop-ssh104` | Arts and Contemporary Studies; five-year co-op, Fall 2026+; semesters 3–4 | Co-op students should use SSH 104 for the stated elective slot | `conditional` / `course_reference`, `table_reference` | proven |
| `btm-5-6-concentration-note` | Business Technology Management; part-time, Fall 2026; semesters 5–6 | Optional concentration may start in semester 5 | `informational` / `table_reference` | proven |
| `cps-5-6-concentration-note` | Computer Science; part-time; semesters 5–6 | Optional concentration may start in semester 5 | `informational` / `table_reference` | proven |
| `crm-history-1-2-two-disciplines` | Criminology and History Double Major; semesters 1–2 | One Humanities and one Social Sciences course, both mandatory | `all_of` / two `choose_n` + exact grouped `table_reference` nodes | proven |
| `crm-pog-3-4-bundle-crm204` | Criminology/Politics and Governance; Fall 2025+; semesters 3–4 | CRM 204 paired with one Politics and Governance Table II course | `bundle` / `all_of`, `course_reference`, `table_reference` | proven |
| `crm-pog-3-4-bundle-pog230` | Criminology/Politics and Governance; Fall 2025+; semesters 3–4 | POG 230 paired with one Criminology Table II course | `bundle` / `all_of`, `course_reference`, `table_reference` | proven |
| `crm-soc-3-4-bundle-crm204` | Criminology/Sociology; semesters 3–4 | CRM 204 paired with one Sociology Table II course | `bundle` / `all_of`, `course_reference`, `table_reference` | proven |
| `crm-soc-3-4-bundle-soc411` | Criminology/Sociology; semesters 3–4 | SOC 411 or stated equivalent paired with one Criminology Table II course | `bundle` / `all_of`, `course_reference`, `table_reference`, nested `unresolved` equivalent | partially proven |
| `ecn-fin-5-6-coop-ssh104` | Economics and Finance; five-year co-op, Fall 2025+; semesters 5–6 | Co-op students should use SSH 104 for the stated elective slot | `conditional` / `course_reference`, `table_reference` | proven |
| `gcm-5-6-concentration-note` | Graphic Communications Management; semesters 5–6 | Optional concentration may start in semester 5 | `informational` / `table_reference` | proven |
| `history-soc-1-2-two-disciplines` | History and Sociology Double Major; semesters 1–2 | One Humanities and one Social Sciences course, both mandatory | `all_of` / two `choose_n` + exact grouped `table_reference` nodes | proven |
| `journalism-7-8-option-two-table-courses` | Journalism; semesters 7–8 | One complete option containing its fixed element plus two one-count-equivalent Table IV courses | `bundle` / `any_of`, `all_of`, `course_reference`, `choose_n`, `table_reference` | proven |
| `journalism-7-8-option-three-table-courses` | Journalism; semesters 7–8 | One complete option containing its fixed element plus three one-count-equivalent Table IV courses | `bundle` / `any_of`, `all_of`, `course_reference`, `choose_n`, `table_reference` | proven |
| `media-3-4-concentration-note` | Media Production; Fall 2025 and before; semesters 3–4 | Cohort notice and optional concentration beginning in semester 4 | `informational` / `conditional`, `table_reference` | proven |
| `media-7-8-plus-one-table` | Media Production; Fall 2026+; semester 7 | Fixed project course plus one current Table I course within its complete alternative | `bundle` / `any_of`, `all_of`, `course_reference`, `table_reference` | proven |
| `media-8-two-table-no-article` | Media Production; Fall 2026+; semester 8 | Two current Table I courses in each applicable complete option | `bundle` / `choose_n`, `table_reference` | proven |
| `media-8-option4-two-table` | Media Production; Fall 2026+; semester 8 | Option 4 is a complete two-course current Table I bundle | `bundle` / `choose_n`, `table_reference` | proven |
| `media-8-internship-plus-one` | Media Production; Fall 2026+; semester 8 | RTA 888 plus one current Table I course as one bundle | `bundle` / `all_of`, `course_reference`, `table_reference` | proven |
| `nutrition-5-6-concentration-note` | Nutrition and Food; semesters 5–6 | Optional concentration may start in semester 5 | `informational` / `table_reference` | proven |
| `pog-soc-1-2-two-humanities` | Politics and Governance/Sociology; semesters 1–2 | Exactly two distinct Humanities selections from exact Table I group | `choose_n` / `table_reference` | proven |
| `pog-soc-3-4-bundle-pog230` | Politics and Governance/Sociology; Fall 2025+; semesters 3–4 | POG 230 paired with one Sociology Table II course | `bundle` / `any_of`, `all_of`, `course_reference`, `table_reference` | proven |
| `pog-soc-3-4-bundle-soc411` | Politics and Governance/Sociology; Fall 2025+; semesters 3–4 | SOC 411 paired with one Politics and Governance Table II course | `bundle` / `any_of`, `all_of`, `course_reference`, `table_reference` | proven |

Primary totals are 12 `bundle`, 6 `informational`, 2 `conditional`, 2 `all_of`, and 1 `choose_n`. Confidence totals are 22 proven and 1 partially proven record. The unspecified “or equivalent” in the partially proven Criminology/Sociology alternative remains an explicit unresolved child. The separate stale Media anomaly is unresolved.

## Live primary-source verification

All 29 exact URLs were fetched on 2026-09-03. Every request returned HTTP 200 at the same URL with no redirect. Page titles are shown below. “Equal” means the relevant ordered semantic blocks matched the repository snapshot; it does not claim byte-identical HTML. The program/table evidence is sufficient to model the 23 primary records except for the explicitly unresolved nested phrases described here.

| Exact checked URL | Official title/identifier | Snapshot comparison |
|---|---|---|
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/arts_contemporary/` | Arts and Contemporary Studies | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/arts_contemporary/table_ii/` | Arts and Contemporary Studies – Table II | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/arts_contemporary/required_group_1_table_i/` | Arts and Contemporary Studies Required Group 1 – Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/trsm/business_tech/` | Business Technology Management | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/trsm/business_tech/table_i/` | Business Technology Management Core Elective Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/science/computer_sci/` | Computer Science | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/science/computer_sci/table_i/` | Computer Science Core Elective Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_history/` | Criminology and History Double Major | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_history/table_i/` | Criminology and History Required Group I Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_politics_governance/` | Criminology and Politics and Governance Double Major | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_politics_governance/table_ii/` | Criminology and Politics and Governance Core Elective Table II | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_sociology/` | Criminology and Sociology Double Major | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/criminology_sociology/table_ii/` | Criminology and Sociology Core Elective Table II | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/economics/` | Economics and Finance | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/economics/table_i/` | Economics and Finance Required Group 1 – Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/gcm/` | Graphic Communications Management | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/gcm/table_i/` | Graphic Communications Management Core Elective Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/history_sociology/` | History and Sociology Double Major | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/history_sociology/table_i/` | History and Sociology Double Major Required Group 1 – Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/journalism/` | Journalism | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/journalism/table_iv/` | Journalism Core Elective Table IV | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/` | Media Production | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/fcad/media/table_i/` | Media Production Core Elective Table I | **drift:** RTA 210 added for Fall 2026+, cohort notes split; snapshot 238 blocks, live 241 |
| `https://www.torontomu.ca/calendar/2026-2027/programs/community/nutrition/` | Nutrition and Food | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/community/nutrition/table_i_ii_open/` | Nutrition and Food Core Elective Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/politics_gov_sociology/` | Politics and Governance and Sociology Double Major | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/politics_gov_sociology/table_i/` | Politics and Governance and Sociology Double Major Required Group 1 – Table I | equal |
| `https://www.torontomu.ca/calendar/2026-2027/programs/arts/politics_gov_sociology/table_ii/` | Politics and Governance and Sociology Double Major Core Elective Table II | equal |
| `https://www.torontomu.ca/calendar/2021-2022/programs/fcad/media/table_i/` | Media Production Core Elective Table I | live but non-canonical and academically non-equivalent to current table |

The live Media table’s exact added semantic block is `RTA 210 ** Media History`, accompanied by a new note limiting it to students admitted Fall 2026 and after. The earlier RTA 330/RTA 802/RTA 803 GPA/course-count note and Fall 2024 eligibility note are now separate blocks rather than one combined block. Phase 4B did not recrawl or alter canonical production evidence, so the current generated table remains unchanged and does not include RTA 210.

## Media Production conclusion

The live and preserved current program page agree on the alternative structure. In semester 7 Required Group 1, the student chooses one whole option: (1) RTA 701, a two-count/two-weight thesis; (2) RTA 702 plus one current Table I course; (3) RTA 703 plus one current Table I course; or (4) two courses from the linked table. Fixed courses and table choices inside an option are inseparable bundle children. Semester 8 Required Group 1 likewise has four complete alternatives: two current Table I courses; RTA 704 plus one; RTA 705 plus one; or two current Table I courses. Semester 8 Required Group 2 offers either two current Table I courses or RTA 888 plus one.

The semester 7 Option 4 link appears twice in the official program markup and points exactly to the 2021–2022 Table I URL. That old URL still returns 200, does not redirect, and has the same title family, but it is not equivalent: 116 course references were extracted from the old page and 111 from the current page, with 61 shared, 55 old-only, and 50 current-only references (105 in the symmetric difference). No official redirect or replacement statement proves that the current URL should be substituted. Therefore this alternative must be represented as an unresolved, unavailable bundle with the original wording and URL visible. Similar names are insufficient.

## Current representation and why it is unsafe

The normalized evidence retains these sentences as curriculum-section content. Published output retains them as evidence blocks, but the flat slot model recognizes only conventional heading forms. It cannot safely express parent alternatives, keep fixed and selectable children together, distinguish exact-N grouped-table selection, scope path/cohort conditions, or mark a linked phrase informational. Flattening would allow partial bundles to appear complete, create phantom slots from notes, or attach a table choice to the wrong alternative.

## Proposed model and migration boundary

The companion design uses a common provenance-bearing envelope and these node types: `all_of`, `any_of`, `bundle`, `choose_n`, `course_reference`, `table_reference`, `conditional`, `informational`, `obsolete_or_replaced`, and `unresolved`. Exact table URLs and optional exact group keys provide candidates; URL similarity is never resolution evidence. Stable occurrence IDs preserve state independently of repeated wording. An `any_of` activates exactly one complete bundle. Switching alternatives deactivates prior selections; retained drafts never count. Restrictions filter candidates but cannot change the official count or bundle. Prerequisite results apply only after selecting a course and cannot determine structural completion. Unresolved nodes are visible, unselectable, and incomplete.

Migration is additive first: map fixed courses and ordinary exact table slots into equivalent nodes, compare their derived output against existing behavior, and switch consumers only after parity checks. The fixtures cover Media alternatives, a path condition, exact `choose_n`, an informational note, the stale Media link, and an unaffected ordinary Computer Science fixed/table case. Phase 4C must implement validation before publishing the new structure.

## Proven facts, engineering decisions, and uncertainty

Officially proven facts are the exact wording, ordering, links, course/count combinations, path/cohort labels, and complete alternative boundaries described above. Of the 23 primary records, 22 are fully proven and one is partially proven because its bundle is clear but its “or equivalent” course set is not. No primary record is wholly unresolved. The additional stale Media evidence record is unresolved.

Engineering decisions are the JSON node envelope, stable-ID derivation, candidate-provider shape, inactive draft retention, validation algorithm, migration staging, and names of UI states. These are reviewable without changing academic meaning.

Remaining uncertainty is deliberately preserved:

- The semester 7 Media Option 4 table target has no proven current replacement and must fail closed.
- “Or equivalent” in the Criminology/Sociology pair does not name a machine-verifiable course set.
- The live Media Table I has changed since collection. RTA 210 and its Fall 2026+ note require a separately reviewed canonical evidence refresh before production publication.

## Readiness verdict

The evidence inventory and general model are ready for Phase 4C implementation **only if** Phase 4C preserves the unresolved nodes, validates exact sources, and starts with additive parity for unaffected requirements. The evidence is not ready for a blanket “all requirements resolved” publication: Media semester 7 Option 4 must remain unavailable, the unspecified equivalent must remain manual/unresolved, and current Media Table I drift must go through the normal evidence-refresh review rather than being folded into schema integration.
