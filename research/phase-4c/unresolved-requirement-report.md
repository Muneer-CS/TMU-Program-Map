# Phase 4C unresolved-requirement inventory

Generated from baseline commit `0de73caea088ae6107c73d3a2d31952ed0c3daf7` and the current generated dataset. The JSON companion contains every baseline placement and its provenance.

## Exact reconciliation

7,033 normalized source occurrences + 3 reviewed period-evidence identities - 1,023 coalesced provenance identities = 6,013 placements; 6,013 placements - 78 reused-definition references = 5,935 definitions.

The three extra identities are reviewed period evidence retained alongside normalized source blocks. Coalescing preserves every source identity in occurrence provenance while representing compound/duplicate markup once. Reused placements point to shared definitions instead of copying semantic definitions. Informational and attached-condition evidence remain mapped definitions or child evidence; they are not unmapped losses. Baseline cross-checks also reproduce 1,036 unresolved placements, 277 informational nodes, 187 condition nodes (185 attached evidence nodes plus 2 typed wrappers), 23 reviewed records across 64 occurrences, and 18 compatibility omissions.

## Before and after

- Baseline: 1015 unresolved definition IDs, 272 investigated signatures, 1036 placements.
- After: 25 owner-specific signatures across 26 nested appearances; zero top-level unresolved placements and zero wholly unavailable requirements.
- Known selectable structures preserved beside narrow uncertainty: 2.

| Classification | Signatures | Baseline placements |
| --- | ---: | ---: |
| genuinely unresolved academic meaning | 2 | 2 |
| manual conditional but structurally known | 16 | 27 |
| informational | 224 | 967 |
| partially resolved | 2 | 4 |
| parser normalizer generator defect | 28 | 36 |
| duplicate occurrence provenance only | 0 | 0 |

## Defects corrected and exact evidence recovered

- Structural headings were emitted as top-level unresolved requirements instead of non-executable context.
- Curriculum/cohort/schedule notes and known manual conditions were emitted as broad unresolved requirements.
- Complete contiguous choice lists, one-of headings, catalogue ranges, numbered options, and labeled stream/program branches lost their candidate hierarchy.
- Condition prose combined with an executable heading was not split, so the known child requirement could be hidden or the note could become executable.
- Five stable reviewed evidence identities required exact course/table structure that was absent from preserved normalized links.

The reviewed evidence map recovers exact course `SSH 104` and 4 exact academic-table URLs. No fuzzy, prefix, or inferred replacement relationship is used.

## Remaining narrow uncertainty

| Kind | Map | Evidence | Appearances | Reason |
| --- | --- | --- | ---: | --- |
| program | Biomedical Sciences | Archived Open Elective rules | 2 | Selection is unavailable because no authoritative list of courses has been verified for these archived rules. |
| program | Biomedical Sciences | Archived Open Elective rules | 1 | Selection is unavailable because no authoritative list of courses has been verified for these archived rules. |
| program | Criminology and Sociology Double Major | or equivalent | 1 | No equivalent course is identified by the official evidence. |
| program | History and Politics and Governance Double Major | HIS 238 | 1 | Official course reference HIS 238 is absent from the current catalogue. |
| program | History and Politics and Governance Double Major | HIS 248 | 1 | Official course reference HIS 248 is absent from the current catalogue. |
| program | History and Politics and Governance Double Major | HIS 279 | 1 | Official course reference HIS 279 is absent from the current catalogue. |
| program | History and Politics and Governance Double Major | HIS 338 | 1 | Official course reference HIS 338 is absent from the current catalogue. |
| program | History and Politics and Governance Double Major | HIS 377 | 1 | Official course reference HIS 377 is absent from the current catalogue. |
| program | History and Politics and Governance Double Major | HIS 379 | 1 | Official course reference HIS 379 is absent from the current catalogue. |
| program | Media Production | Two courses from Core Elective Table I. | 1 | Official 2026-2027 program page links to the non-equivalent 2021-2022 table; no authoritative replacement relationship is stated. |
| program | Media Production | NMA 968 Emerging New Media Practices | 1 | Official course reference NMA 968 is absent from the current catalogue. |
| program | Public Administration and Governance | POG 300 | 1 | Official course reference POG 300 is absent from the current catalogue. |
| program | Public Administration and Governance | POG 400 | 1 | Official course reference POG 400 is absent from the current catalogue. |
| minor | Ethics | PHL 334 | 1 | Official course reference PHL 334 is absent from the current catalogue. |
| minor | Ethics | PHL 444 | 1 | Official course reference PHL 444 is absent from the current catalogue. |
| minor | Ethics | PHL 530 | 1 | Official course reference PHL 530 is absent from the current catalogue. |
| minor | Ethics | PHL 602 | 1 | Official course reference PHL 602 is absent from the current catalogue. |
| minor | Family Supports and Community Practice | CYC 705 | 1 | Official course reference CYC 705 is absent from the current catalogue. |
| minor | Global Narratives | ENG 408 | 1 | Official course reference ENG 408 is absent from the current catalogue. |
| minor | Middle East and North Africa (MENA) Studies | FRS 606 | 1 | Official course reference FRS 606 is absent from the current catalogue. |
| minor | News Studies | FCD 204 | 1 | Official course reference FCD 204 is absent from the current catalogue. |
| minor | News Studies | FCD 842 | 1 | Official course reference FCD 842 is absent from the current catalogue. |
| minor | Social Innovation | CYC 601 | 1 | Official course reference CYC 601 is absent from the current catalogue. |
| minor | Tourism | HTT 150 | 1 | Official course reference HTT 150 is absent from the current catalogue. |
| minor | Visual Studies | NPF 604 | 1 | Official course reference NPF 604 is absent from the current catalogue. |

These leaves remain visible and fail closed. Unknown catalogue codes are not treated as selectable courses; the unidentified equivalent and stale Media table branch are not guessed.

## Simulated generic-renderer impact

- 128 of 141 maps have zero warnings; 13 have at least one.
- Median warnings per map: 0; maximum: 6.
- No map is unusable or substantially incomplete.
- Rendering baseline placements independently would have emitted 1036 warnings. Stable evidence grouping reduces this to 272 investigated baseline signatures while retaining placement provenance.

| Affected map | Grouped warnings |
| --- | ---: |
| program:History and Politics and Governance Double Major | 6 |
| minor:Ethics | 4 |
| minor:News Studies | 2 |
| program:Biomedical Sciences | 2 |
| program:Media Production | 2 |
| program:Public Administration and Governance | 2 |
| minor:Family Supports and Community Practice | 1 |
| minor:Global Narratives | 1 |
| minor:Middle East and North Africa (MENA) Studies | 1 |
| minor:Social Innovation | 1 |
| minor:Tourism | 1 |
| minor:Visual Studies | 1 |
| program:Criminology and Sociology Double Major | 1 |

## Presentation rule

A Phase 4D renderer should present one warning per owner, exact source URL, exact raw wording, and diagnostic within the relevant requirement. It may disclose all node IDs and occurrence provenance on demand. This prevents repeated markup or reused definitions from flooding the map without hiding where the evidence appeared.
