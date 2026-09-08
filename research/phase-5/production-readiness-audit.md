# Phase 5 independent production-readiness audit

## Verdict

**READY FOR PHASE 6**

No blocker remains after the two evidence-proven Phase 5 defects were repaired. The deployable GitHub Pages build passed the academic, state, browser, accessibility, robustness, security, and live-evidence checks described below. Known official uncertainty remains visible and fail-closed.

## Scope and repository gate

The audit started from a clean staging area and working tree with:

- origin: `https://github.com/Muneer-CS/TMU-Course-Atlas.git`
- branch: `fix/academic-rule-correctness`
- HEAD: `f8e5ec09945a1263a5b9a23d5631d0b656e49f98`
- baseline comparison: `9965c8a2411cd7c5131c2be16ce6f298c5c3a5de..f8e5ec09945a1263a5b9a23d5631d0b656e49f98`

The gate passed before editing: 85/85 tests, data validation, lint, and both the Pages build inside the test command and the application build. The baseline-to-HEAD review covered 14 commits and 54 changed files. Actual source modules, generated data, test assumptions, deployed UI behavior, and collected official evidence were reviewed; prior phase reports were used as inventories, not treated as proof.

The independent executable audit is `research/phase-5/independent-production-audit.mjs`. It reads the deployed data and runtime adapters and fails on a violated invariant. The live verifier is `research/phase-5/verify_live_sources.py`; it performs read-only semantic comparisons and does not update evidence.

## Findings and repairs

### High — minor assignments could exceed a subgroup or parent maximum

- Affected example: Physics minor, `physics-group-1`; the defect was generic to any `selection_scope` constraint with a maximum.
- Reproduction before repair: assign PCS 120 and PCS 130 to the official 2-of-4 group, then assign PCS 125. The reducer accepted all three and the UI displayed `3 / 2`.
- Root cause: `assignScopeCourse` in `app/structured-requirements.mjs` checked candidate membership and unique assignment, but did not evaluate the next assignment against `scope.constraints`. The UI in `app/structured-requirement-view.tsx` disabled only missing or already-assigned candidates.
- Why validation missed it: cardinality validation proved that the official constraint graph was feasible, and the state test proved cross-group uniqueness, but no test attempted a transition past a maximum.
- Repair: `scopeAssignmentAllowed` simulates the next assignment and rejects every exceeded finite maximum, including simultaneous subgroup and parent limits. `assignScopeCourse` enforces it, while removal and valid cross-group reassignment remain possible. The UI disables rejected candidates and exposes the text and accessible label `Maximum reached`.
- Regression coverage: the real Physics 2-of-4 group rejects a third selection, and a synthetic overall 2-course parent rejects a third selection. Browser reproduction after repair showed `2 / 2` and disabled PCS 125 as `Maximum reached`.

### Medium — a candidate-specific Physics condition lost its target in the UI

- Affected node: Physics evidence node `physics-group-4`, officially `*If not already taken as a required course.`
- Evidence: the generated attachment targets only `physics-group-3` and only the starred Group 3 candidates PCS 228 and PCS 300. No other minor evidence node has a group/candidate attachment.
- Reproduction before repair: candidate buttons displayed unstarred course codes and the condition appeared after all groups, making it look scope-wide.
- Root cause: the renderer used `candidate.course_code` instead of preserved `candidate.raw_text`, then rendered every `evidence_node` after the complete group list without consulting `condition_attachment`.
- Why validation missed it: generation tests verified target IDs, but did not verify their rendered location or the retained evidence marker.
- Repair: candidate labels preserve official `raw_text`. Generic helpers partition group-attached and unattached evidence; attached evidence renders inside only its target group. No policy inference or program-specific conditional was added.
- Regression coverage: tests verify the exact group attachment, exclusion from unattached evidence, and the two starred raw labels. Browser smoke showed both stars and the condition inside Group 3.

No unrelated defect or dataset reinterpretation was made.

## Independent academic and state evidence

The independent audit passed these actual-data assertions:

- 72/72 programs have structured program roots and 69/69 minors have structured selection scopes; no displayed map needs the legacy flat fallback.
- 5,583 structured requirement occurrences have complete placements and valid definitions; there are zero unmapped, multiply mapped, orphaned, or missing placements.
- All 130 program tables have unique exact HTTPS source identities. All 1,566 structured table references resolve to at most their exact URL; similar and extended URLs resolve to nothing.
- All 594 liberal and 411 open-elective structured requirements are `choose_n` nodes backed by their exact shared source or an explicit published candidate list. Shared sources remain separate from program tables.
- All 23 reviewed linked-prose records and 64 source occurrences remain represented; all 18 compatibility omissions have executable structured handling or an explicit fail-closed warning.
- All 69 minor scopes retain an exact six-course total. The four explicit zero/no-minimum groups are Biology, Black Studies, Law, and Public Relations. Five additional maximum-only groups correctly have an effective zero minimum.
- The cardinality audit identifies 10 minors with cross-group overlapping candidates; a broader raw-scope scan finds 12 when repeated candidates involving all scope roles are included. Exclusive course-code assignment is enforced in both cases.
- Physics remains 2-of-4, 1-of-2, and 3-of-20. Finite subgroup and parent maxima are now enforced at transition time.
- Media Semester 7 and 8 are present as complete alternative bundles. The distinct 2021–2022 table remains unavailable. RTA 210 is selectable only for Fall 2026 or later, is unavailable before that cohort, is manual when unspecified, and invalid cohort changes remove it from planning.
- SOC 411 is usable; its unidentified equivalent remains a separate disabled alternative.
- The visible warning set is exactly 17 unique grouped warnings: 15 official course codes absent from the current catalogue, one unidentified equivalent, and one stale Media table.
- Program/minor restrictions retain 4,968 conservative assessments: 79 officially excluded, 4,857 eligible under the general policy, and 32 requiring plan-specific review.
- Prerequisite data retains 2,201 expressions: 1,918 fully parsed, 185 partially parsed, and 98 manual-only. Boolean truth-table and UI-adapter tests preserve `met`, `unmet`, and `manual_check`; no valid catalogue reference is lost.
- Planned selections, active alternatives, minor assignments, completion history, prerequisite state, and cohort remain separate. Browser tests confirmed assignment uniqueness, cohort cleanup, and a completion mark/unmark round trip without creating a planned selection.

## Live official-source verification

On 2026-09-08, the read-only verifier fetched and semantically compared these exact sources with canonical collected evidence:

- current Media Production Table I and Media program page;
- Computer Science program page and Core Elective Table I (including required-group wording on the program page);
- lower liberal Table A, upper liberal Table B, and Open Electives;
- Physics, Biology, and Curatorial Studies minors.

All ten current pages had identical semantic block multisets. Current Media Table I remained 241 blocks and 111 extracted references, including the Fall-2026 RTA 210 condition. The live 2026–2027 Media program still links the 2021–2022 table; that stale page remains at its distinct URL with 466 blocks and 116 references, so fail-closed handling is still required.

Two canonical extracted-code arrays omit `CACC 100` on the Computer Science program page and `CPS 40A/B` on its table even though their semantic blocks are unchanged. This is caused by applying the current broader evidence lexer to old, unchanged blocks; neither string is a selectable current catalogue course in those contexts, and no academic resolution changes were made.

## Production browser, accessibility, and robustness results

The repaired build was exercised in a real browser against both `pnpm build`/`pnpm start` and the deployable `pages-dist` output under `/TMU-Course-Atlas/`.

- Ordinary Computer Science, multi-path Media Production, Criminology and Sociology, Physics, all four explicit zero-minimum minors, overlapping Curatorial Studies, and Ethics missing-code warnings were exercised.
- Media displayed complete Semester 7/8 bundles, a visibly unavailable stale option, and correct RTA 210 results in all cohort states.
- Physics displayed starred targeted candidates, the attached note in Group 3, and disabled over-limit choices.
- Curatorial Studies displayed HIS 510 in both official groups but allowed one active assignment only.
- SOC 411 remained selectable and `or equivalent` remained disabled.
- Missing course warnings included explicit diagnostics and official source links.
- Completion toggled on and off independently; prerequisite mode exposed a CPS 109 inspection link from CPS 209, and navigation succeeded.
- Dark mode and a control activation were exercised by keyboard. Controls retained text status, visible focus, and explanatory disabled labels rather than colour-only meaning.
- Desktop and 390×844 mobile checks found zero horizontal overflow and zero unlabeled interactive controls.
- Guide and About loaded at their exact Pages subpaths. The app JavaScript, stylesheet, and data loaded under `/TMU-Course-Atlas/`.
- Browser logs contained no application error or failed local request. GoatCounter emitted only its expected localhost `not counting` warning.

The non-deployed vinext development-style production server serves the application root but does not serve the standalone `guide.html` and `about.html` files at root; the actual GitHub Pages artifact does. This does not affect the configured static deployment target, but should not be mistaken for a supported alternate hosting layout.

## Security and robustness

- `pnpm audit --prod` reported no known production dependency vulnerabilities.
- Current files, generated output patterns, and Git history were scanned for common private-key, token, and credential signatures; none were found.
- No `dangerouslySetInnerHTML`, direct `innerHTML` assignment, or `eval` path was found in the application/static entry points. React renders official source text as text.
- External `_blank` links use a safe `rel`; the structured renderer uses `rel="noreferrer"` for official sources.
- All 277 collected source/table/program/minor URL values in the production atlas are HTTPS.
- Unsupported or malformed structured nodes remain visible warnings and fail closed. Exact table resolution never exposes the whole catalogue as a fallback.
- This is a static public planner; no server-side security controls are claimed.

## Final verification

All commands exited successfully, in the requested order after repair:

```text
node research/scripts/audit_linked_prose_requirements.mjs
  23 migrated records; 64 source occurrences; 69/69 exact minor totals
node research/scripts/audit_minor_cardinality.mjs
  69 minors; 69 exact totals; 4 explicit zero-minimum groups; 10 overlapping minors
node research/scripts/selection_scope_validation.mjs
  pass
node research/scripts/audit_structured_semantics.mjs
  5,583 placements; 0 unmapped/multiply mapped/orphan/missing; 220 conditions, 0 detached
node research/scripts/validate_structured_ui_readiness.mjs
  5,583 placement identities; pass
node research/scripts/audit_unresolved_requirements.mjs
  17 grouped warning signatures; no unusable map
python research/scripts/refresh_media_table.py --verify
  HTTP 200/no redirect; 241 blocks; 111 references; canonical semantics match
pnpm data:site
  wrote 72 programs and 69 minors
pnpm data:validate
  72 programs; 69 minors; 130 tables; 3,971 records; 157 clauses
pnpm test
  85/85 passed; 0 failed
pnpm lint
  pass
pnpm build
  pass (five vinext build stages)
git diff --check
  pass (line-ending conversion notices only)
node research/scripts/verify_structured_determinism.mjs
  2 runs; substantive SHA-256 4321b7a2aba27235b55ff7f0d6e36ea9c1d559022232c4b11ffd0b12951190e1
node research/phase-5/independent-production-audit.mjs
  pass
python research/phase-5/verify_live_sources.py
  all ten current semantic comparisons passed; stale Media source remained distinct
pnpm audit --prod
  no known vulnerabilities
```

Regeneration changed only the three documented volatile `generated_at` fields in `public/data/course-atlas.json`, `site-publication-report.json`, and `structured-requirement-generation-report.json`; those timestamp-only changes were restored after substantive determinism was verified.

## Remaining intentional limitations

- The 17 structured requirement warnings remain because official evidence is missing or conflicting; they are visible and fail closed.
- Restriction evidence still contains four unmatched association labels and two general informational clauses. They are not silently enforced.
- Prerequisites with student facts, manual official conditions, or 99 unique references absent from the catalogue remain `manual_check`; the UI does not overclaim eligibility.
- The tool is an independent planner, not an Academic Advisement Report, and course availability can change.

These limitations are evidence-preserving behavior, not release blockers.
