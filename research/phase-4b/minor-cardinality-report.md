# Phase 4B minor cardinality evidence report

Verified against all 69 normalized 2026–2027 minors and every matching preserved official minor page. Phase 4C now consumes this audit as production structured-requirement evidence; the audit remains independently reproducible.

The machine-readable companion, `minor-cardinality-audit.json`, records every one of the 201 normalized groups with its exact minor, official wording, source URL, normalized option/course counts, classified pattern, and mathematical constraint. It also records every minor’s parent total, count-affecting conditions, and pairwise course-code overlaps.

## Results across all minors

All 69 minors state an overall exact requirement of six courses. The audit found these normalized group patterns:

| Pattern | Records | Affected minors |
|---|---:|---|
| Exact group count | 98 | 59 minors |
| Fixed requirements | 35 | 35 minors |
| Bounded minimum/maximum range | 16 | Biology, Black Studies, Economics, Environmental Health, Global Politics and Development, Law, Middle East and North Africa Studies, Occupational Health and Safety, Politics, Retail and Services Management |
| Informational overlay | 9 | Communication Design, Computer Science, Information Technology Management, Marketing |
| Minimum only | 10 | Disability Studies, Environmental and Urban Sustainability, Environmental Health, Food, Culture and Society, Music and Culture, News Studies, Occupational Health and Safety, Public Relations, Real Estate Management |
| Parent exact-total wrapper | 8 | Biology, Black Studies, Computer Science, Innovation and Zone Learning, Law, Music and Culture, Public Relations, Real Estate Management |
| Maximum-only optional group | 5 | Disability Studies, Environmental and Urban Sustainability, Food, Culture and Society, News Studies, Real Estate Management |
| Explicit zero-minimum optional group | 4 | Biology, Black Studies, Law, Public Relations |
| Cross-group total plus subgroup minimum | 1 | Innovation and Zone Learning |
| Exact total plus subset minimum | 1 | Corporate Strategy and Communications |
| Global subset cap | 1 | Politics |
| Overall candidate pool | 1 | Chemistry |
| Structural heading | 1 | Communication Design |

Eleven additional normalized records preserve conditions or exceptions rather than independent counts. They occur in Curatorial Studies, Cyber Studies, Global Narratives, History, LGBTQ2S+ Studies, Physics, Professional Communication, and Public Relations. They must attach to the affected candidate/constraint or remain unresolved; they cannot be counted as groups. Music and Culture has a twelfth condition embedded in a cardinality-bearing candidate group, so that record is represented both as a minimum-two group and as condition evidence.

Representative exact evidence for every pattern is present beside all occurrences in the machine audit. Examples include “A total of three (3) courses ... at least one (1) course from each category” (Innovation and Zone Learning), “Plus two (2) ... At least one (1) must be a CMN course” (Corporate Strategy and Communications), and “A maximum of two (2) courses marked with an asterisk” (Politics). These require cross-group or subset constraints rather than a pure tree.

## Required zero-minimum cases

| Minor | Parent/fixed relationship | Subgroup evidence | Mathematical result |
|---|---|---|---|
| Biology | 2 fixed + exactly 4 across Groups 1–2 = 6 overall | “Group 2: A minimum of zero (0) and a maximum of two (2) ...” | Group 1 `[2,4]`; Group 2 `[0,2]`; elective union exactly 4 |
| Black Studies | 1 fixed + exactly 5 across Groups 1–2 = 6 overall | “Group 2: Minimum of zero (0) to a maximum of two (2) ...” | Group 1 `[3,5]`; Group 2 `[0,2]`; elective union exactly 5 |
| Law | 2 fixed + exactly 4 across Groups 1–2 = 6 overall | “Group 2: A minimum of zero (0) and a maximum of one (1) ...” | Group 1 `[3,4]`; Group 2 `[0,1]`; elective union exactly 4 |
| Public Relations | Two earlier requirements + exactly 4 electives = 6 overall | “Group 2 Electives (no minimum)” | Group 1 minimum 2; Group 2 minimum 0; their union exactly 4, which supplies the effective upper bound |

The first three are represented as valid executable fixtures. Public Relations is retained in the exhaustive evidence audit because its additional program exclusion and CMN 279 substitution conditions require their own proven condition/exception modeling before production migration.

## Overlap and cross-group findings

Ten minors contain course codes in more than one actual candidate group: Curatorial Studies, Ethics, French, Geography, LGBTQ2S+ Studies, Music and Culture, Photography Media Arts, Physics, Real Estate Management, and Spanish. The audit records every repeated code and group pair. Curatorial Studies is the executable fixture: a duplicated code remains two evidence occurrences but, when selected, is one unique course assigned to one subgroup and counted once by the parent.

Cross-group cases therefore exist. In addition to overlap, Innovation and Zone Learning requires exactly three across two categories and at least one from each; Corporate Strategy and Communications requires exactly two from a pool with at least one CMN-coded course; Politics imposes a maximum across marked candidates; and eight minors use an exact parent wrapper over following subgroups.

## Normalization correction and unresolved evidence

The prior Physics candidate-normalization gap is resolved in Phase 4C. The official Physics page uniquely represents its 26 candidates as exact linked course-code text nodes alternating with titles rather than as list items. The normalizer now recognizes only exact course-code text with an official `/courses/` link while a group is active. Across all 69 preserved minor pages, only Physics matches this source shape. Its three counted groups contain 4, 2, and 20 options and require exactly 2, 1, and 3 selections respectively; there is no separate fixed-course group. The `*If not already taken as a required course` note qualifies the starred `PCS 228` and `PCS 300` candidates in the third group and is attached there as deferred condition evidence. Communication Design’s empty `REQUIRED COURSES:` record remains a structural heading, not a selectable empty group.

Program-specific caps, substitutions, “if not already taken,” discipline-prefix limits, and the Cyber Studies warning that prerequisites may cause more than six courses remain conditions/exceptions. The corrected schema can preserve them, but this audit does not assert executable meaning where the official relationship has not yet been fully normalized.

## Fixture verdict

Four evidence-backed selection-scope fixtures pass: Biology, Black Studies, Law, and Curatorial Studies overlap. Three synthetic fixtures fail as required: an impossible parent/subgroup system, a zero-minimum empty group, and a missing group target. The audit command also synthesizes and rejects negative bounds, `max < min`, duplicate stable IDs, an unknown course, and an unknown exact table URL.

The correction leaves the six original Phase 4B fixtures and all 23 ambiguous linked-prose records unchanged and representable. In particular, 22 records remain proven, “SOC 411 or equivalent” remains the sole partially proven record, and the stale 2021–2022 Media table remains unresolved and fail-closed.
