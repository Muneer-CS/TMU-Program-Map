# TMU Program Map

TMU Program Map is an evidence-based undergraduate curriculum explorer for Toronto Metropolitan University students. It is designed to show complete program structures, permitted elective choices, prerequisite relationships, co-op sequencing and compatible minors using the official 2026-2027 TMU Undergraduate Calendar.

## Current data coverage

- 72 official undergraduate program entries
- 69 official minors
- 130 official program tables and subpages
- 3,971 official course catalogue records
- 4,968 program-to-minor compatibility assessments

Every academic record retains its official TMU source. Unresolved historical or table-only references are flagged rather than presented as ordinary current courses.

## Main features

- Complete published program sequences with clear required courses and requirement choices
- Nested alternatives, exact-number choices and exact-table requirement searches
- Course details with prerequisites, antirequisites and direct relationship lines
- Compatible minor overlays and minor-course planning
- Optional conservative prerequisite check based on explicitly marked completed courses
- Separate planning selections, explicit completion history and conservative prerequisite status
- Flexible semester placement for extra and moved courses without changing official requirements
- Source-linked warnings when official requirements need manual review
- Dedicated usage guide and official TMU source links

## Development

```bash
pnpm install
pnpm data:site
pnpm test
pnpm dev
```

The yearly update process is documented in `research/update-guide.md`. Curriculum normalization and publication safeguards are documented in `research/rule-normalization.md`.

## Status

The 2026-2027 research dataset and all-program interface are complete. Automated validation checks protect course-code search, source coverage, curriculum variants, requirement allowlists and the GitHub Pages production build.

## Copyright

Copyright (c) 2026 Muneer Mahmoud. All rights reserved. See [LICENSE](LICENSE) for details.
