# Phase 4C structured compatibility boundary

The current deployed UI still reads the legacy flat curriculum fields. Phase 4C therefore continues to publish them for unaffected requirements, but the structured hierarchy is authoritative for relationships that a flat slot cannot represent. The branch UI is intentionally incomplete until Phase 4D teaches a generic recursive renderer to consume the hierarchy.

The generated `structured_compatibility_omissions` array is the machine-readable inventory. It contains 18 entries: one conditional table candidate and 17 reviewed linked-prose definitions. `RTA 210` is omitted from the flat Media Table I candidate list because its Fall 2026 admission-cohort condition cannot be enforced by the unchanged UI. The following reviewed IDs are omitted because flattening would destroy a condition, bundle, cross-table requirement, or alternative relationship:

- `acs-3-4-coop-ssh104`
- `crm-history-1-2-two-disciplines`
- `crm-pog-3-4-bundle-crm204`
- `crm-pog-3-4-bundle-pog230`
- `crm-soc-3-4-bundle-crm204`
- `crm-soc-3-4-bundle-soc411`
- `ecn-fin-5-6-coop-ssh104`
- `history-soc-1-2-two-disciplines`
- `journalism-7-8-option-two-table-courses`
- `journalism-7-8-option-three-table-courses`
- `media-7-8-plus-one-table`
- `media-8-two-table-no-article`
- `media-8-option4-two-table`
- `media-8-internship-plus-one`
- `pog-soc-1-2-two-humanities`
- `pog-soc-3-4-bundle-pog230`
- `pog-soc-3-4-bundle-soc411`

Their replacements are the exact definitions named by each matching `reviewed_evidence.semantic_definition_ids` entry, reached through program → path → term → requirement occurrence. Media Semester 7 and Semester 8 use explicit reviewed hierarchy definitions; Criminology/Politics, Criminology/Sociology, Politics/Sociology, and Journalism use enclosing `any_of` definitions. No omission is treated as an empty or satisfied requirement.
