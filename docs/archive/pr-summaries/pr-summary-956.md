## Summary

Deletes the 20 finished diagnostic scripts, the nine test files that covered
them, their fixtures and their six `deno.json` tasks. None was still in use, so
nothing was moved to another issue. The dashboard and the daily data behave
exactly as before.

Closes #956

### Deleted scripts (20)

- `scripts/diagnose_buy_price_denominator.ts`
- `scripts/diagnose_dividend_basis.ts`
- `scripts/diagnose_freshness_indicator.ts`
- `scripts/diagnose_horizon_split_parity.ts`
- `scripts/diagnose_price_basis.ts`
- `scripts/diagnose_residual_gap.ts`
- `scripts/diagnose_score_target_decoding.ts`
- `scripts/buy_price_denominator_diagnostic.ts`
- `scripts/dividend_basis_diagnostic.ts`
- `scripts/freshness_indicator_diagnostic.ts`
- `scripts/horizon_split_parity_diagnostic.ts`
- `scripts/price_basis_diagnostic.ts`
- `scripts/score_target_decoding_diagnostic.ts`
- `scripts/residual_gap_reconciliation.ts`
- `scripts/diagnostic_types.ts` (types only the scripts above used)
- `scripts/gen_issue_592_evidence.ts`
- `scripts/gen_issue_817_evidence.ts`
- `scripts/debug/check_syntax.ts`
- `scripts/debug/debug_schw_current_price.ts`
- `scripts/debug/test_page_load.ts`

### Deleted tests (nine files)

- `tests/buy_price_denominator_diagnostic_test.ts`
- `tests/diagnostic_types_test.ts`
- `tests/dividend_basis_diagnostic_test.ts`, with its six fixture files in
  `tests/fixtures/dividend_basis/`
- `tests/floating_promises_guard_test.ts` (only imported the `scripts/debug`
  files)
- `tests/freshness_indicator_diagnostic_test.ts`
- `tests/horizon_split_parity_diagnostic_test.ts` (its ten tests of code the
  dashboard still uses are now in `tests/horizon_split_basis_test.ts`)
- `tests/price_basis_diagnostic_test.ts`
- `tests/residual_gap_reconciliation_test.ts`
- `tests/score_target_decoding_diagnostic_test.ts`

### Also changed

- `docs/projection.js` loses seven helpers that only the deleted scripts and
  tests called: `lowPriceAtNinetyDayHorizon`, `priceBasisOffsetPercent`,
  `buyPriceCloseBasis`, `denominatorBasisOffsetPercent`,
  `horizonAsOfBasisOffsetPercent`, `trailingAnnualDividends` and
  `dividendBasisDifferencePercent`. No line is added or edited.
- The README, `SECURITY.md`, `tests/fixtures/README.md` and a few code comments
  no longer point at the deleted files.
- The changelog gains a "Removed" entry for this change. Its unreleased #805
  entry is deleted, because it only described the `diagnose-dividend-basis` task
  that is now gone. `pr-summary-805.md` keeps that history.
- The six archived investigations (#552 to #557) keep their text and gain a note
  naming a commit that still has the scripts.

## Spec

### Intent and Rationale

- The scripts answered questions about finished work (#552 to #557, #587, #592,
  #817). Deleting them means #954 has less to move off Deno.

### Essential Design Decisions

- The seven `docs/projection.js` helpers go too. Without the scripts, nothing
  but their own tests would call them.
- `SECURITY.md` told people to run `deno cache --reload` on
  `scripts/debug/check_syntax.ts`, which imported nothing and so refreshed
  nothing. It now names `helpers/*.ts tests/*.ts`, which do import the pinned
  packages. The new command was run with an empty cache and exits 0.
- Archived PR summaries are left as they were. Some still show the old commands,
  as a record of what was run at the time.

### Undiscoverable Facts

- Intent revalidation: unverified — reviewed main@5ecb9427e027 — since
  2026-12-27T02:35:27Z (issue opened). The worker's check could not finish, so
  the commits to `main` since then were listed by hand from their titles. They
  are daily data, CI and quarantine fixes, and none is about these scripts. The
  repository has no `INTENT.md`. Classification: **actionable**.
- A code search across the `stSoftwareAU` organisation for
  `lowPriceAtNinetyDayHorizon` and `diagnose-residual-gap` found only this
  repository. The other names were searched in this repository only.
- The version is raised by `version-bump.yml` on the pull request, not here.

## Evidence

### Nobody is told to run them

Each script name, and its task name where it has one, was searched on `main`:

```bash
git grep -l -E "\b(<script>|<task>)\b" origin/main -- \
  ':!scripts' ':!tests' ':!docs/archive' ':!docs/scores'
```

| Script | Found in |
| --- | --- |
| `diagnose_buy_price_denominator`, `diagnose_horizon_split_parity`, `diagnose_price_basis`, `diagnose_residual_gap`, `diagnose_score_target_decoding` | README file tree, own `deno.json` task |
| `diagnose_dividend_basis` | README file tree and a usage example, own `deno.json` task, changelog |
| `diagnose_freshness_indicator` | README file tree |
| `buy_price_denominator_diagnostic`, `dividend_basis_diagnostic`, `freshness_indicator_diagnostic`, `horizon_split_parity_diagnostic`, `price_basis_diagnostic`, `score_target_decoding_diagnostic`, `residual_gap_reconciliation` | README file tree |
| `check_syntax` | `SECURITY.md`, as a file to cache |
| `test_page_load` | a comment in `helpers/js_syntax.ts` |
| `diagnostic_types`, `gen_issue_592_evidence`, `gen_issue_817_evidence`, `debug_schw_current_price` | nothing |

- No workflow or shell script runs any of them.
- The one live instruction to run a script was the README example for
  `diagnose-dividend-basis`. It explained how to pass a data folder to a script
  whose question (#553) is answered, so it is removed.
- The archived investigations and PR summaries also show commands. They record
  finished work.

### The dashboard and daily data are unchanged

- Nothing under `docs/scores`, and no other data file, is in the diff.
- **Every prediction:** the base and head dashboard code were run over all 507
  score dates (20,568 stock rows) and all 24 trend views (four groupings, six
  star filters). Both give SHA-256 `fdb64316…e2820`.
- **In the browser:** headless Chromium drew `index.html` from base and head for
  seven dates, including ones with stock splits. Page text, stock table and the
  data given to both charts were identical, with no page errors. Chart.js and
  Bootstrap come from a CDN the container cannot reach, so stand-ins recorded
  the chart data. No screenshot was taken for that reason.
- **Trend page in the browser:** this could not be compared, because `main`
  gives a different chart from one load to the next. Chromium refuses some of
  its roughly 1,800 requests and the page hides that. It is an existing fault,
  filed as #979. The all-dates check above covers the trend figures.

## Acceptance Criteria

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **met** — The PR lists each deleted script and test. — evidence: `docs/archive/pr-summaries/pr-summary-956.md`, "Deleted scripts" and "Deleted tests" — reviewer: partial — reason: the reviewer saw the diff before this summary was written; it found the deletions complete, and the lists above match the ones it asked for
- **met** — The dashboard and the daily data are unchanged. — evidence: `docs/projection.js` only loses uncalled helpers; base and head give the same result for all 507 dates — reviewer: met
- **unrequested** — seven helpers removed from `docs/projection.js`, and the three assertions in `tests/dashboard_private_path_test.ts` that checked their comments — reviewer: unrequested — reason: the deleted scripts were their only callers, so they would have been dead code
- **unrequested** — a check in `tests/private_repo_reference_scripts_test.ts` that it finds some scripts — reviewer: unrequested — reason: the test deleted from that file was the only one that failed when no script was found
- **unrequested** — `tests/repo_root_layout_test.ts` now checks that the three debug scripts stay deleted — reviewer: unrequested — reason: it replaces a test that required those files to exist

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

- **clean** — no violations. This repository has no `CODING-STANDARDS.md`, so the reviewer used `CONTRIBUTING.md`, the README and the fleet standards. It checked Australian English, the changelog, documentation left stale by the change, test protection for shipped code, test-only code, secrets and hidden files, and dangling references. One optional point, a stale comment in `tests/horizon_split_basis_test.ts`, was fixed after the review.

## Test Plan

Results on the final code:

- `./quality.sh` passes: 1,675 Deno tests and every Rust test. Its optional
  coverage step failed and the script carried on, as it is written to do.
- `deno lint` and `deno fmt --check` pass.

Tests changed:

- `tests/horizon_split_basis_test.ts` (new file, existing tests): the ten tests
  of `horizonPointDate`, `postHorizonSplitFactor`, `horizonPriceCurrentBasis`
  and the #569 calculation, with unchanged assertions.
- `tests/repo_root_layout_test.ts`: "live under `scripts/debug/`" is untrue now
  that the issue deletes that folder. The three names join the list of files that
  must stay deleted, at the root and in `scripts/debug/`. The updated test fails
  against the scripts on `main` ("`scripts/debug/test_page_load.ts` must stay
  deleted") and passes here.
- `tests/diagnostic_private_path_test.ts` and
  `tests/private_repo_reference_scripts_test.ts`: each loses the test that
  required explanations inside the deleted scripts. The checks for private paths
  still cover every TypeScript file directly in `scripts/`.
- `tests/dashboard_private_path_test.ts`: loses three assertions about comments
  on the deleted helpers. Its `volume_recommend.js` assertions are unchanged.
- `tests/js_syntax_test.ts` and `tests/private_data_root_reference_test.ts`:
  comments only.

The other deleted tests covered the scripts or the seven deleted helpers. Shared
dashboard functions they also used keep their own tests, such as
`tests/ninety_day_price_test.ts`, `tests/projection_kernels_test.ts`,
`tests/trend_predictions_test.ts` and
`tests/dashboard_actual_horizon_basis_test.ts`.

### Not done or not checked

- The dashboard was not viewed with the real Chart.js and Bootstrap.
- `deno-quality.yml` has not run on this branch yet. Its lint, format, type,
  audit and test steps pass locally.
