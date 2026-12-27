## Summary

Removed the `Check types` step (`cargo check`) from the `test` job in
`.github/workflows/ci.yml`. The `Run linter` step before it runs `cargo clippy`
with the same flags and scope, and clippy performs the same type checks. The job
name, and so the required status check `Test and Quality Checks`, is unchanged.

Closes #936

## Spec

### Intent and Rationale

- The second step cost runner time and kept a second copy of the flags without
  catching anything clippy would miss.

### Essential Design Decisions

- Clippy is now the job's only separate type-check step, so
  `tests/ci_workflow_test.ts` requires it to stay blocking and unconditional,
  with `--locked --all-targets --all-features -- -D warnings`, and refuses a
  returning `cargo check`.
- `quality.sh` also runs `cargo check` after clippy. The issue names only
  `ci.yml`, so the local gate is unchanged.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@e56b8a55b1e4 — since 2026-12-25T08:50:27Z (issue opened) — 3 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. The `ci.yml` changes in e56b8a55b1e4 (#953),
  b296fcb7e9c6 (#952) and bc10b4cbf9f3 (#948) cover caching, an action version
  comment and a Codecov pin. None touches or relies on the removed step. The
  repository has no `INTENT.md`.

## Evidence

CI configuration only; no visual surface changed. No timing gain was measured.

- `#936: 🟢 Remove the redundant cargo check step (.github/workflows/ci.yml:138)`
- `actionlint .github/workflows/ci.yml`: passed.
- README's two descriptions of the CI cargo steps, and the comments listing the
  gate's commands, no longer mention `check`.

## Test Plan

- Added `CI test job type-checks once, through clippy` to
  `tests/ci_workflow_test.ts`. With `ci.yml` unchanged it failed with
  ``test job must not run `cargo check`; clippy already type-checks``; it passes
  with the step removed.
- Added `clippy-only validator rejects a second type check and a weakened clippy step`
  to the same file. It refuses seven spellings of the check (including a
  toolchain prefix, the `c` alias and a wrapped multi-line block), each missing
  clippy flag, a conditional step and a non-blocking step. It accepts
  `cargo fmt -- --check`, a shell comment naming `cargo check`, and the
  hermetic-test script.
- The matcher reads only the `test` job of `ci.yml`: one match on the base copy
  (the removed step), none at head.
- Edited `ci.yml test job builds/tests with --locked to honour Cargo.lock (Issue #124)`
  in `tests/cargo_supply_chain_quarantine_test.ts`. It required
  `cargo check … --locked`, which the issue removes ("Keep step 5 (`Run linter`)
  and delete step 6"). It now requires `--locked` on `cargo clippy`, the
  remaining lint and type-check command, and still requires it on `cargo test`.
- `deno test --allow-read tests/ci_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts`:
  33 passed, 0 failed.
- `./quality.sh`: passed. Its `cargo update` changed `Cargo.lock`; that change
  was discarded.

## Merge verification

- Pending: GitHub CI on the PR head and routine code review.
- Not done: no comparison of CI run times. Remaining risk: none known.
