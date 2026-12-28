## Summary

Moved tarpaulin caching, installation, coverage generation and Codecov upload
into an independent `coverage` job. Release builds wait for change detection and
the Rust quality job, without waiting for coverage. Closes #939.

## Spec

### Intent and Rationale

- Non-blocking coverage previously occupied the end of the required `test` job,
  delaying the release build through its dependency on that job.
- Running coverage alongside the quality job removes that dependency delay
  while preserving the required `Test and Quality Checks` status.

### Essential Design Decisions

- Coverage depends only on `check-changes`, uses the same eligibility condition
  as `test`, and has independent checkout/toolchain setup, read-only permissions
  and a 30-minute timeout. Build still needs only `check-changes` and `test`.
- The CPU-aware `cargo-coverage-v1` namespace isolates coverage compilation from
  the existing test/release caches. Tool cache keys, pinned installs and
  non-blocking installation, generation and upload policies are preserved.
- Separate compilation may increase runner minutes. Earlier release-build
  eligibility is established by the graph; runtime savings remain unmeasured.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@fac919bebb4a — since 2026-12-25T09:02:40Z (issue opened) — 5 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. Read all five commit patches and their merged
  PRs through `gh`: 74f2dfd0561c / #965 (version comments), 69d7cae438bd / #962
  (redundant check removal), e56b8a55b1e4 / #953 (caching), b296fcb7e9c6 / #952
  (security and action metadata), bc10b4cbf9f3 / #948 (Codecov pin). These do not
  implement or contradict the split; their changes are preserved. Current
  `INTENT.md` is absent (main contents API returned 404).
- Graft tools were unavailable. Reused checkout, cache and Codecov pins were
  resolved through `gh api` and matched. The moving Rust `stable` ref now points
  elsewhere; its existing pinned commit was preserved and verified through the
  commit API rather than silently upgraded.
- `quality.sh` passed with its own `cargo update` result. Discarded that
  unrelated lockfile change, then passed `cargo test --locked --all-targets`
  against the original committed dependency graph.

## Evidence

CI configuration and documentation only; no visual surface changed.
`tests/ci_workflow_test.ts::coverage runs independently of the release build`
checks the dependency graph deterministically, without a timing threshold.

```mermaid
flowchart LR
    changes[check-changes] --> test[Test and Quality Checks]
    changes --> coverage[Test Coverage]
    changes --> build[Build Release]
    test --> build
```

- #939: 🟢 Run coverage in its own job so it does not delay the release build
  (`.github/workflows/ci.yml:151`).
- `actionlint .github/workflows/ci.yml`: passed.
- `semgrep --config p/github-actions .github/workflows/ci.yml`: 0 findings from
  11 rules; reported approximately 96.1% parsed lines.
- Security check: new job uses `contents: read`, checkout does not persist
  credentials, actions remain SHA-pinned, and no secret scope was added.

## Test Plan

- Added two tests in `tests/ci_workflow_test.ts` for the independent graph,
  matching eligibility, setup, timeout, credentials, cache isolation, generated
  XML upload and failure policy. Positive YAML fixtures include block commands,
  renamed steps, comment blocks and list-form dependencies. Negative fixtures
  assert specific refusals for direct/transitive serialisation and unsafe setup.
- Retargeted existing tarpaulin cache tests to `coverage`, retaining cache-hit,
  pinned-version, locked-install and failure-policy assertions. Extended the
  existing build-cache table to coverage; test/release coverage remains intact.
- Retargeted the tarpaulin install lookup in
  `tests/cargo_supply_chain_quarantine_test.ts` from `test` to `coverage`:
  “Move the steps ... into a `coverage` job” makes the old location obsolete.
  The same version-pin and `--locked` checks still protect the moved install.
- Against the unchanged base workflow, the first targeted run had 28 passing
  and 7 failing tests, including `coverage job must exist` and missing coverage
  caches. After implementation, the final targeted run passed all 39 tests:
  `deno test --allow-read tests/ci_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/hermetic_test_gate_test.ts`.
- `deno fmt --check`, `deno lint` and `deno check` on both modified test files:
  passed. `timeout 900 ./quality.sh < /dev/null`: passed. After restoring its
  lockfile update, `cargo test --locked --all-targets`: passed.
- Validator corpus: the policed file is `.github/workflows/ci.yml`; base fails
  the new contract, head passes. No observed false positives or false negatives
  in the reviewed fixtures. Archive Markdown and test source are not validator
  inputs. No twinned rule requiring another implementation was found.

## Deno regression avoided

Used native Deno checks and existing YAML/assertion helpers.

## Merge verification

- Pending: GitHub CI and routine code review. Inspect `gh run view <run-id> --log`
  to confirm concurrent job execution, cold/warm coverage-cache behaviour and
  fresh Codecov output on GitHub runners.
- Not performed: push (assigned to a later phase), GitHub-runner execution or
  runtime measurement. Remaining risks: separate compilation can increase runner
  minutes; cache effectiveness and actual scheduling gains remain unmeasured.
