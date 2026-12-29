## Summary

Removed automatic Cargo upgrades from the local quality gate, locked its
dependency-resolving commands and nested hermetic tests, and pinned missing-tool
installation to tarpaulin 0.35.4. Added executable regression coverage, the Deno
permissions needed to run it locally and in CI, and matching documentation.

Closes #943.

## Spec

### Intent and Rationale

- Validation must use reviewed Cargo.lock pins. Dependency upgrades remain
  separate reviewed changes rather than part of running the gate.

### Essential Design Decisions

- Match CI's `cargo install cargo-tarpaulin --locked --version 0.35.4`.
  Preinstalled tools remain trusted. Tool installation is blocking; coverage
  generation retains its existing non-blocking warning.
- Lock `scripts/check_hermetic_tests.sh` too, closing the nested resolution path.
- Execute the real scripts with a closed PATH and cleared environment, replacing
  Cargo, Deno and git with deterministic stubs. Temporary files stay within a
  fixture-owned directory and are removed in finally. The fixture performs no
  compilation or downloads and uses portable Unix shell constructs.
- Grant Deno temporary-file write and `/bin/bash` execution permissions. Reuse
  the existing workflow parser and command helpers; preserve existing assertions.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@e2bb5467bb46 — since 2026-12-25T15:15:50Z (issue opened) — 12 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `build.rs` is named without a directory and is not a file at the root of main, so it was not checked; `ci.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Reviewed commit patches and associated PRs:
  ee1530e95423/#967, 74f2dfd0561c/#965, 69d7cae438bd/#962,
  e56b8a55b1e4/#953, b296fcb7e9c6/#952, bc10b4cbf9f3/#948,
  fac919bebb4a/#966, 04e9e4432ec0/#964, 385944fb021b/#969,
  c250402f9b54/#968, 7b6a0a1f3bd6/#951, 5b1ee54e10f2/#949.
  Their CI/cache/security/documentation changes neither implement nor contradict
  the local fix; CI's redundant-check removal explicitly leaves quality.sh alone.
- Completed the incomplete checks using main's recursive tree and path-history
  APIs: no repository-owned build.rs or INTENT.md exists (contents API: 404).
  The actual `.github/workflows/ci.yml` history contains the six listed CI
  commits and still pins tarpaulin 0.35.4. No subsequent quality.sh or INTENT.md
  commit was returned. Deepened the checkout, established its merge base, and
  merged main: the apparent score deletions were newer main additions, not this
  branch's changes. Graft tools were not exposed. No delegation was used.
- The full gate reproduced the separate Rust 1.99.1/tarpaulin compatibility
  failure tracked by open #970. Coverage failed; the other gate stages completed.

## Evidence

CLI/build validation only; no visual surface changed.

Security finding: `SEC-176e982c33b6` (CWE-829). Exact regression identifier:

`tests/quality_cargo_lock_test.ts::quality.sh honours Cargo.lock with installed and missing coverage tools`

Observed red against `origin/main@e2bb5467bb46` production scripts in a disposable
fixture: an unexpected `update` call failed the assertion. The identical test
and stubs passed at head, for installed and missing coverage tools.

The original trigger is closed with no trivial equivalent bypass in the quality
gate: cargo update is removed; Clippy/check/test/build/coverage use --locked;
the nested hermetic tests use --locked; and missing-tool installation pins both
tarpaulin's version and its dependency graph. This protects validation's
resolution path assuming the committed lockfile and preinstalled tools are trusted.

```mermaid
flowchart LR
    L[Reviewed Cargo.lock] --> V[Locked Rust validation]
    V --> T[Install missing pinned coverage tool]
    T --> D[Deno regression and quality checks]
```

- #943: 🟡 quality.sh floats every crate with cargo update and runs the result,
  with no quarantine (quality.sh:11).
- #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.
- Security self-check: no new dependency or production input boundary; no host
  environment is copied into the regression subprocess. Staged paths inspected.

## Test Plan

- Added `tests/quality_cargo_lock_test.ts`: the exact regression above verifies
  no update, locked commands including nested tests, and pinned installation.
  `quality.sh propagates blocking Cargo failures` checks clean, fmt, both Clippy
  calls, check, main/helper tests, install and build: specific cause text,
  non-zero exit and no subsequent Deno work. `quality.sh preserves non-blocking
  coverage generation failure` checks the warning and continued release build.
- Extended `tests/deno_quality_workflow_test.ts`: the real-workflow permission
  regression failed on main's workflow and passed at head. Fixtures accept
  reordered flags, block commands, continuations, comments and renamed steps;
  reject omitted permissions, narrowed test selection, comment/echo lookalikes.
  Existing assertions were retained; none removed. No shared matcher changed.
- Validator corpus: the policed quality job in `.github/workflows/deno-quality.yml`
  fails on base and passes at head. Reviewed fixtures: zero observed false
  positives or false negatives. Markdown archives and test source are outside
  this YAML validator's input scope.
- `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/deno_quality_workflow_test.ts tests/hermetic_test_gate_test.ts`
  passed: 27 tests, zero failures.
- Deno fmt --check, lint and check on both changed test files passed. Bash syntax,
  actionlint on the changed workflow and git diff --check passed.
- With no budget restriction file present, ran
  `timeout 1200 ./quality.sh < /dev/null`: exit 0. Rust checks/tests, hermetic
  tests, release build and Deno format/lint/check completed; Deno reported
  1,769 passed, 79 steps, zero failures. Coverage failed with
  `consistency check for reading counts failed` and `parser failure: Nom(Satisfy)`;
  this is not recorded as passing coverage. The Markdown lint subprocess
  reported its existing permission-based skip.
- Standalone `markdownlint-cli2 CONTRIBUTING.md README.md SECURITY.md docs/archive/pr-summaries/pr-summary-943.md` passed: 347 files, zero issues
  under the repository configuration, covering the gate subprocess skip.
- Cargo.lock and deno.lock stayed unchanged. Documentation sweep covered the
  quality gate, Cargo update, tarpaulin and Deno test commands; separate upgrade
  instructions remain applicable.

## Deno regression avoided

Used native Deno tests, formatting, lint and type checks without Node tooling.

## Merge verification

Pending: GitHub CI and routine PR review.

Not performed: push/PR creation (completion phase), hosted CI, macOS runtime
validation. The gate's Markdown lint subprocess skipped for permissions; the
standalone configured Markdown check passed as recorded above.
Remaining risk: optional coverage generation fails in the observed Rust/tool
combination (#970); preinstalled tools remain trusted.
