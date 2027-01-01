## Summary

Restored coverage with locked tarpaulin 0.39.0 and the LLVM engine. Local quality
and CI share generation and validation of fresh HTML and Cobertura XML reports.
Updated the tool cache, executable regressions and coverage documentation.

Closes #970.

## Spec

### Intent and Rationale

- Tarpaulin 0.35.4 cannot parse this host's LLVM 23 profiles. Updating the tool
  succeeds with the existing Rust 1.99.1 compiler, avoiding a separate toolchain.
- Selected non-yanked 0.39.0, the newest release returned by crates.io, published
  2026-12-20T19:17:49Z and outside the 24-hour minimum-age window.

### Essential Design Decisions

- Select LLVM explicitly so coverage does not depend on architecture-specific
  defaults or ptrace access. Keep dependency resolution and installation locked.
- Preserve blocking local installation, non-blocking local generation warnings,
  CI's existing installation/generation failure policy and coverage isolation
  from release builds. Codecov authentication and upload inputs are unchanged.
- `scripts/generate_coverage.sh` owns report validation; both `quality.sh` and
  CI call it. Only the two generated report files are removed before a run;
  losing their previous contents is intentional. Other output files are retained.
  Success requires current HTML coverable-line statistics and XML line data.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@2a5391b15351 — since 2026-12-28T08:50:05Z (issue opened) — 1 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. Read commit `3d7a7d08cfa8` and PR #971: locking
  was delivered, while this parser failure was explicitly left unresolved.
  `INTENT.md` is absent locally and its GitHub contents API returned 404.
- The container's original Cargo home prioritised an unconfigured rustup
  `cargo-fmt` shim. The first full-gate attempt stopped there. The successful
  retry used a temporary Cargo home linked to the existing registry cache and
  the installed native Rust tools. Subsequently registered those installed tools
  with rustup; normal Cargo fmt/clippy version checks now resolve correctly.
  Repository configuration was unchanged.

## Evidence

CLI/workflow change; no visual surface changed. Issue provenance:
#970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.

- On Linux `aarch64`, Rust `1.99.1 (58cf8f9c3 2026-10-13)`, LLVM `23.1.1`,
  installed tarpaulin 0.35.4 with `--locked` in an isolated installation root.
  `cargo tarpaulin --locked --out Html --output-dir <isolated-directory>`
  exited **1** after tests, with the reported diagnostics:

  ```text
  consistency check for reading counts failed
  parser failure: Nom(Satisfy)
  Error: "parser failure: Nom(Satisfy)"
  ```

- Locked installation of 0.39.0 succeeded. On that same compiler and host,
  `cargo tarpaulin --locked --engine llvm --out Html Xml --output-dir <isolated-directory>`
  exited **0**. The shared generator and full gate also succeeded. Parsed final
  HTML contains 12 source files and 1,190 coverable lines; XML contains 1,190
  line records. Both report 938 covered lines (78.82%).
- [Release metadata](https://crates.io/api/v1/crates/cargo-tarpaulin/0.39.0)
  establishes eligibility. The upstream
  [changelog](https://github.com/xd009642/tarpaulin/blob/0.39.0/CHANGELOG.md)
  records LLVM 23 support. Boundary fixtures mirror the observed diagnostics,
  direct `--version` output and report data from the
  [HTML](https://github.com/xd009642/tarpaulin/blob/0.39.0/src/report/html.rs) and
  [Cobertura](https://github.com/xd009642/tarpaulin/blob/0.39.0/src/report/cobertura.rs)
  exporters; tests perform no compilation or downloads.

```mermaid
flowchart LR
    A[Remove previous HTML and XML] --> B[Locked LLVM coverage]
    B --> C[Validate fresh line data]
    C --> D[Announce both reports]
```

## Test Plan

- `tests/quality_cargo_lock_test.ts::coverage validates fresh HTML and XML locally and in CI`
  executes the real local gate and parsed CI generation command with the same
  boundary fixtures. Covers success, parser failure, missing HTML/XML, stale
  reports, zero-length reports and absent line data independently for each
  format, including HTML with valid previous-run data. Failures suppress success
  announcements; the local warning permits later checks to finish.
- `tests/quality_cargo_lock_test.ts::quality.sh replaces an incompatible preinstalled coverage tool`
  verifies replacement of 0.35.4. Existing tests retain locked dependency
  outcomes, installed/missing tools, blocking Cargo/install failures and stale
  lockfile protection. No existing behaviour assertion was removed.
- `tests/ci_workflow_test.ts` updates the compatibility pin and validates the
  shared generator route, including a continued shell command in a YAML block.
  The former direct-XML command expectation is replaced by that route plus the
  executable missing-XML/data checks above. Bypassing the generator now fails
  the earlier generation-after-installation assertion. Cache isolation, exact
  restores, locked installs, job isolation and failure-policy assertions remain.
- TDD: the revised tests against unchanged base scripts/workflow produced
  **29 passed, 7 failed**. After implementation,
  `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts tests/ci_workflow_test.ts`
  passed **36 tests**. The workflow validator's relevant corpus is `ci.yml`;
  supported layout variants and invalid configurations pass their expected
  acceptance/refusal assertions, with no observed false results. Markdown
  archives are outside this workflow validator's input scope.
- Targeted `deno fmt --check`, `deno lint`, `deno check`, `bash -n`, ShellCheck
  and `actionlint .github/workflows/ci.yml` passed. Shell additions use portable
  Bash/POSIX grep constructs; fixture paths stay inside owned temporary roots.
- Full `./quality.sh < /dev/null` passed after the container tooling correction:
  Rust checks/tests, hermetic tests, coverage, release build and Deno checks;
  Deno reported **1,678 passed (79 steps), 0 failed**. No gate was skipped.

## Merge verification

GitHub CI remains pending. Not checked: execution on GitHub's x86 runner or
Codecov uploads; authentication/upload changes are outside this issue. No
remaining local check failures.
