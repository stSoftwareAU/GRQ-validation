## Summary

Added `--allow-env` to both incident-verification commands in SECURITY.md,
matching Deno Quality and preventing quarantine tests from failing on missing
environment permission. Closes #973.

## Spec

### Intent and Rationale

- Responders must be able to run the documented verification command after an
  emergency dependency pin. The existing quarantine tests reproduce the fault;
  this documentation correction needs no new source-text assertion.

### Essential Design Decisions

- Keep the existing test glob and permissions, adding only the environment
  permission already used by `.github/workflows/deno-quality.yml` and
  `quality.sh`. Preserve the incident procedures and quarantine controls.
- Equivalent current suite commands in README.md and CONTRIBUTING.md already
  include the flag. Historical archive commands and test fixtures are retained.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@7685be154ba5 — since 2026-12-30T13:14:55Z (issue opened) — 9 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `Deno.env.get` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the nine listed commits through the API
  and their PRs below. None delivers or contradicts the two command corrections.
- Resolved the incomplete check with an API history query for
  `helpers/bump_quarantine_gate.ts`: it returned `d338f311c3b8` and
  `58d91d57196c`, both reviewed. The current `resolvePublishTimes` still reaches
  `fetchActionPublishedAt`, whose environment read is at line 317.
- Issue #954 remains open; `deno.json`, Deno Quality and the local gate still
  use Deno. The current-main root-tree API and tracked-file check show no
  INTENT.md; its since-opened commit query returned no entries. Graft tools
  were not exposed, so inspection used targeted reads and searches.

## Evidence

Documentation only; no visual surface changed. Issue provenance:

- #973 — SECURITY.md incident procedures give a Deno test command that lacks --allow-env.
- #954 — Move GRQ-validation off Deno.

| Reviewed commit | Merged PR | Relevant change preserved |
| --- | --- | --- |
| `7ff524714470` | #984 | Coverage tooling documentation |
| `c88529663d7c` | #972 | npm age policy; README/CONTRIBUTING test commands |
| `7685be154ba5` | #989 | Version-bump documentation |
| `a4ec473ef813` | #988 | Trend loading documentation |
| `d49d3a8a60ab` | #987 | Codecov repository targeting |
| `d338f311c3b8` | #985 | Cargo source identity and release evidence |
| `6090810cbaa4` | #977 | Rust Codecov upload documentation |
| `44af6fbf1a2d` | #980 | Diagnostic removal and cache command correction |
| `58d91d57196c` | #974 | Removal of Cargo name exemptions |

## Test Plan

- [x] Before editing, ran the old documented permissions narrowed to
  `tests/bump_quarantine_gate_test.ts`: **34 passed, 8 failed**, exit 1.
  The cause was `NotCapable: Requires env access to "GITHUB_TOKEN", run again
  with the --allow-env flag`, from the real helper with existing HTTP fixtures.
  Adding only `--allow-env` made the same **42 tests pass**.
- [x] After the correction,
  `deno test --allow-read --allow-env --allow-write --allow-run=/bin/bash tests/bump_quarantine_gate_test.ts tests/bump_quarantine_gate_workflow_test.ts tests/security_md_quarantine_override_test.ts < /dev/null`
  passed **51 tests**. The same permissions with `tests/security_md_test.ts`
  passed **1 test**. No tests or assertions were added, removed or changed.
- [x] With no run-budget restriction file present,
  `timeout 900 ./quality.sh < /dev/null` exited **0**: Rust checks/tests,
  hermetic integration tests, coverage generation, release build, **1,712 Deno
  tests (79 steps)**, formatting, lint and type checks passed. This executes
  the corrected full-suite command.
- [x] `markdownlint-cli2 --no-globs SECURITY.md docs/archive/pr-summaries/pr-summary-973.md < /dev/null`
  passed. `git diff --check` passed. Named test paths were verified with
  `git ls-files`; the final documentation sweep found no remaining equivalent
  full-suite command missing the flag outside historical archives and fixtures.

## Merge verification

Hosted CI and routine review remain pending. Not performed: push or PR creation
(assigned to completion), hosted CI, or macOS execution. Remaining risk: none
identified for this documentation correction.
