## Summary

Version bumps now skip only a numerically greater branch version. Equal or
behind versions increment the base patch, so the reported dashboard and Cargo
examples become `1.1.155` and `0.1.76`. Updated comments, CLI help and the README
diagram to match. Closes #982.

## Spec

### Intent and Rationale

- Version inequality let behind branches skip the bump. Numeric component
  comparison distinguishes behind, equal and ahead without a new dependency.

### Essential Design Decisions

- `bumpVersionContents` owns the dashboard decision; `version_is_greater` shares
  the Cargo comparison between `--already-bumped` and `--run`.
- Compare numeric major, minor and patch components in order. Keep ahead
  versions unchanged, increment the base patch for equal/behind versions, and
  retain current-patch increments when no base is available.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@a4ec473ef813 — since 2026-12-30T19:19:51Z (issue opened) — 0 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. No conflicting commits were listed and the
  checkout contains no `INTENT.md`.

## Evidence

- #982: Version Bump treats a branch behind main as already bumped.
- Before the production fix, `tests/bump_version_test.ts` failed four behind
  cases, including `1.1.153` versus `1.1.154`. Cargo regressions failed because
  `--already-bumped` returned 0 and `--run` printed
  `skip: version already bumped on branch (base=0.1.75, branch=0.1.74)`.
  Both suites passed after the fix.
- CLI/core change: tests exercise the real dashboard functions and the real
  Cargo script against temporary manifests and git repositories.

```mermaid
flowchart TD
    A[Read branch and base versions] --> B{Base available?}
    B -- no --> C[Increment current patch]
    B -- yes --> D{Branch numerically greater?}
    D -- yes --> E[Keep branch unchanged]
    D -- equal or behind --> F[Increment base patch]
    F --> G[Re-run against same base skips]
```

## Test Plan

- [x] Added numeric ordering cases in `tests/bump_version_test.ts`: behind,
  equal, ahead, multi-digit components, major/minor precedence, aligned output
  files and repeated execution. Extended the no-base case to verify repeated
  current-patch increments.
- [x] Added `both_modes_order_branch_versions_against_the_base` and
  `run_raises_a_behind_version_above_main` in `tests/version_increment_test.rs`.
  Check exact exit codes, stdout, stderr, manifest contents and idempotency;
  complete manifest comparisons protect unrelated content. Extended
  `run_bumps_when_the_base_ref_is_unreachable` to cover `--already-bumped` too.
- [x] Existing assertions remain; no tests or supported behaviour assertions
  were removed. The changed rule is the issue's requirement: “only a branch
  version greater than the base counts as bumped”.
- [x] Targeted Deno run: **49 passed**, covering `tests/bump_version_test.ts`,
  `tests/version_bump_workflow_test.ts`, `tests/script_version_busting_test.ts`,
  `tests/sw_precache_list_test.ts` and `tests/trend_view_wiring_test.ts`.
- [x] `cargo test --locked --test version_increment_test --test rebuild_check_test --test version_bump_push_test`:
  **25 passed** across `tests/version_increment_test.rs`,
  `tests/rebuild_check_test.rs` and `tests/version_bump_push_test.rs`.
- [x] Targeted Deno formatting, lint and type checks, Cargo formatting,
  `bash -n`, ShellCheck and `git diff --check`: **passed**.
- [x] `timeout 1500 ./quality.sh < /dev/null`: **passed**, including Rust lint,
  type checks, tests, hermetic checks, coverage generation, release build and
  **1,712 Deno tests (79 steps)**, followed by formatting, lint and type checks.
- [x] Updated the active README sections and script comments describing the
  comparison rule. Both implementations retain their language-specific version
  comparison; the corresponding regression matrices cover the same numeric
  precedence cases.

## Merge verification

CI and code review have not been observed for these commits.

## Not checked and remaining risks

macOS/Bash 3.2 execution was not run locally; the shell change uses portable awk
and existing Bash syntax. No push was assigned or performed.
