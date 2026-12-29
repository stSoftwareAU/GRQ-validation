## Summary

Removed automatic Cargo upgrades from validation, locked the dependency-resolving
Cargo commands (including the hermetic-test helper), and pinned missing-tool
installation to tarpaulin 0.35.4. Added an executable regression, Deno subprocess permissions
and workflow validator coverage, and updated the contributor/test commands. Closes #943.

## Spec

### Intent and Rationale

- Validation must use the reviewed Cargo.lock rather than select new releases.
  Dependency upgrades remain separate, reviewed changes.

### Essential Design Decisions

- Match CI's existing `cargo install cargo-tarpaulin --locked --version 0.35.4`.
  Existing installed tools remain trusted; the install branch runs only when the
  tool is absent. Coverage generation retains its existing non-blocking policy.
- Lock the Cargo test invocation inside `scripts/check_hermetic_tests.sh` too:
  leaving this production caller unlocked would retain a resolution path.
- The regression executes the real scripts with a closed PATH and cleared
  environment, substituting Cargo, Deno and git. Temporary files and tool logs
  stay inside its own temporary root and are removed in finally. No downloads
  or real compilation occur in this fixture.
- Deno test invocations gain temporary-file write and /bin/bash execution
  permissions. The fixture uses portable shell constructs and explicit Unix
  utility paths; no OS-specific branch overrides its stub Cargo.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@b80d1ed6e0fc — since 2026-12-25T15:15:50Z (issue opened) — 12 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `build.rs` is named without a directory and is not a file at the root of main, so it was not checked; `ci.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the listed commits and associated PRs:
  ee1530e95423/#967, 74f2dfd0561c/#965, 69d7cae438bd/#962,
  e56b8a55b1e4/#953, b296fcb7e9c6/#952, bc10b4cbf9f3/#948,
  fac919bebb4a/#966, 04e9e4432ec0/#964, 385944fb021b/#969,
  c250402f9b54/#968, 7b6a0a1f3bd6/#951, 5b1ee54e10f2/#949.
  Their CI/cache/security/doc changes neither deliver nor contradict this fix.
- Completed the incomplete path checks through the main tree and commits APIs:
  no repository build.rs or INTENT.md exists; INTENT.md contents returned 404.
  The actual .github/workflows/ci.yml history contains the six listed CI
  commits, and its current tarpaulin install pins 0.35.4. The current main tree
  and path-history APIs were checked again in this run: no intervening commit
  touches quality.sh or INTENT.md. Checkpointed implementation is preserved.
  Graft tools were not exposed. No delegation or independent-review verdict
  is claimed; the issue has no acceptance-criteria heading.
- This run's full gate reached tarpaulin but coverage parsing failed
  with Rust 1.99.1: `consistency check for reading counts failed`, followed by
  `parser failure: Nom(Satisfy)`. This separate compatibility fault is tracked
  in #970; the gate continued under its existing optional-coverage policy.

## Evidence

CLI/build validation change; no visual surface changed.

Security finding: `SEC-176e982c33b6` (CWE-829). Security regression identifier:

`tests/quality_cargo_lock_test.ts::quality.sh honours Cargo.lock with installed and missing coverage tools`
failed in a disposable fixture against `origin/main@b80d1ed6e0fc` production
scripts, recording an unexpected `update` invocation. The same test passed on
the branch head. Both runs used the branch's identical test and stubs; real
Cargo was never invoked by this regression.

The original trigger is closed with no trivial equivalent bypass in the quality
gate: it no longer invokes cargo update, its build/check/test/Clippy/coverage
commands use --locked, the nested hermetic-test call is locked, and missing-tool
installation pins both tarpaulin's version and its dependency graph. This
protects validation's resolution path, assuming the committed lockfile and
preinstalled tools are trusted.

```mermaid
flowchart LR
    L[Reviewed Cargo.lock] --> V[Locked Rust validation]
    V --> T[Install missing tarpaulin with version and lock pins]
    T --> D[Deno regression and quality checks]
```

- #943: 🟡 quality.sh floats every crate with cargo update and runs the result,
  with no quarantine (quality.sh:11).
- #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.
- Security check: this fix adds no dependencies, credentials, network calls or
  production input boundaries. The test subprocess receives only fixture
  variables; no host environment is copied into it.

## Test Plan

- [x] Added the executable regression named above for installed and missing
  coverage tools, no update, locked resolution and the exact 0.35.4 install.
- [x] `tests/quality_cargo_lock_test.ts::quality.sh propagates blocking Cargo failures`
  checks clean, format, both Clippy calls, check, main/helper tests, install and
  build failures, including the cause text and absence of later Deno work.
  `tests/quality_cargo_lock_test.ts::quality.sh preserves non-blocking coverage generation failure`
  verifies the existing warning and continued release build.
- [x] Extended `tests/deno_quality_workflow_test.ts` with the real-workflow
  permission regression and positive/negative command fixtures: reordered flags,
  YAML block commands, continuation lines, comment blocks, renamed steps,
  missing permissions, narrower test selection, comments and echo lookalikes.
  Existing assertions and supply-chain tests were preserved.
- [x] Workflow-validator corpus: .github/workflows/deno-quality.yml on current main fails
  the executed permission regression with the specific missing-permissions
  assertion; head passes. Reviewed fixtures show 0 false
  positives and 0 false negatives. Archive Markdown and test source are not
  inputs to this YAML-job validator. No shared matcher was changed.
- [x] `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/deno_quality_workflow_test.ts tests/hermetic_test_gate_test.ts`
  passed: 27 tests.
- [x] Deno fmt --check, lint and check on both changed test files passed.
  Bash syntax, actionlint on the changed workflow and git diff --check passed.
- [x] Read the run budget (no restriction file), then ran
  `timeout 1200 ./quality.sh < /dev/null`: exit 0 in this run, including Rust checks/tests,
  release compilation and Deno tests/format/lint/check (1,769 tests passed,
  79 steps, zero failures). Coverage parsing failed
  as recorded above; the existing Markdown lint subprocess check also reported
  its permission-based skip. Neither is claimed as a passing check here.
- [x] Cargo.lock and deno.lock remained unchanged during this run. Documentation sweep covered
  quality.sh, Cargo update wording, tarpaulin and Deno test commands; separate
  security-upgrade instructions and historical delivery records remain valid.

## Deno regression avoided

Used native Deno tests, formatting, lint and type checks without Node tooling.

## Remaining Checks and Risk

Not performed: push/PR creation (assigned to the completion phase), GitHub CI
execution, macOS runtime validation or the permission-skipped repository Markdown
lint subprocess. Other local checks skipped: none. Coverage generation remains unavailable
in this observed Rust/tool combination (#970); installed tools remain trusted.
Pending merge verification: GitHub CI and routine PR review.
