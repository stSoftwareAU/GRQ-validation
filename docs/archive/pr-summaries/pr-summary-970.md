## Summary

Restored coverage with pinned tarpaulin 0.39.0, a reviewed corrected dependency
lock and the LLVM engine. Local quality and CI share installation plus generation
and validation of fresh HTML and Cobertura XML reports. Updated the tool cache,
executable regressions and coverage documentation.

Closes #970.

## Spec

### Intent and Rationale

- Replace the incompatible parser while retaining Rust 1.99.1 and locked,
  explicitly pinned installation. The selected tarpaulin 0.39.0 supports LLVM 23.
- Registry metadata checked in this run records 0.39.0 as non-yanked, published
  2026-12-20T19:17:49Z, outside the 24-hour minimum-age window. Its published
  lock selects yanked `pin-project-lite 0.2.18`; the committed tool lock changes
  only that leaf's version/checksum to eligible 0.2.19. All 243 registry packages
  in the corrected graph have matching checksums, are non-yanked and meet the
  24-hour minimum age, checked against their sparse-index records on 2027-01-01.

### Essential Design Decisions

- Select LLVM explicitly so coverage does not depend on architecture-specific
  defaults or ptrace access. Keep dependency resolution and installation locked.
- `scripts/install_coverage_tool.sh` verifies the pinned source archive's
  registry SHA-256, overlays `scripts/coverage-tool/Cargo.lock`, then installs
  with `--locked --version 0.39.0 --force`. A matching version and installed
  lock receipt permit reuse; a stock 0.39.0 binary without the corrected receipt
  is replaced. CI caches the binary and receipt with the platform, version and
  hash of the installer/lockfile in the key. The tool-lock README records the
  archive and corrected-lock checksums and dependency review provenance.
- Preserve blocking local installation, non-blocking local generation warnings,
  CI's existing installation/generation failure policy and coverage isolation
  from release builds. Codecov authentication and upload inputs are unchanged.
- `scripts/generate_coverage.sh` owns report validation; both `quality.sh` and
  CI call it. Only the two generated report files are removed before a run;
  losing their previous contents is intentional. Other output files are retained.
  Success requires current HTML coverable-line statistics and XML line data.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@b0bc97b84e96 — since 2026-12-28T08:50:05Z (issue opened) — 1 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. Re-read commit `3d7a7d08cfa8` and merged PR
  #971 through GitHub: locking was delivered, while this parser failure was
  explicitly left unresolved. Current main's quality.sh history still returns
  that single overlapping commit. Preserve its locking guarantees. `INTENT.md`
  is absent locally and its current-main contents API returned 404.
- Cargo's formatter and Clippy resolved to unconfigured rustup shims in the
  original Cargo home. Validation used a temporary Cargo home linked to the
  existing registry cache, with the installed native tools on PATH. Native
  formatter/Clippy version checks passed before the single full-gate run;
  repository and rustup configuration were unchanged.

## Evidence

CLI/workflow change; no visual surface changed. Issue provenance:
Issue #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.

- Required item 1 reproduced: the checksum-verified published 0.39.0 archive
  selects `pin-project-lite 0.2.18`, whose registry record is yanked. Available
  0.38.0/0.38.1 archives select the same yanked version. The corrected lock was
  generated with `cargo update -p pin-project-lite --precise 0.2.19`; comparison
  with the published lock confirms no other package changed. The registry marks
  0.2.19 non-yanked, published 2026-12-02T16:29:14Z.
- `bash scripts/install_coverage_tool.sh < /dev/null` succeeded in an isolated
  Cargo home using the corrected graph, with no yanked-dependency warning. The
  installed binary reports `tarpaulin 0.39.0`, its receipt matches the committed
  lock byte-for-byte, and a second invocation reuses it without installation.
- On Linux `aarch64`, Rust `1.99.1 (58cf8f9c3 2026-10-13)`, LLVM `23.1.1`,
  both `bash scripts/generate_coverage.sh .coverage < /dev/null` and the same
  command with CI's `coverage` output path exited **0** using the corrected
  graph, generating fresh HTML and XML. Separate JSON/XML parsing confirmed
  12 HTML source files, 1,190 coverable lines and 1,190 XML line records; both report 938 covered
  lines (78.82%) in each output directory.
- The registry's Cargo sparse-index record establishes release eligibility;
  the crates.io HTTP metadata endpoint returned 403 in this run. The upstream
  [changelog](https://github.com/xd009642/tarpaulin/blob/0.39.0/CHANGELOG.md)
  records LLVM 23 support. Boundary fixtures mirror the observed diagnostics,
  direct `--version` output and report data from the
  [HTML](https://github.com/xd009642/tarpaulin/blob/0.39.0/src/report/html.rs) and
  [Cobertura](https://github.com/xd009642/tarpaulin/blob/0.39.0/src/report/cobertura.rs)
  exporters, read through GitHub in this run; tests perform no compilation or
  downloads. The parser-failure fixture uses the issue's exact
  `consistency check for reading counts failed` and `parser failure: Nom(Satisfy)`
  diagnostics; the original 0.35.4 binary failure was not rerun here.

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
- `coverage installer replaces published and superseded 0.39.0 graphs` checks
  replacement of same-version binaries with missing/stale receipts, reuse of
  the matching corrected graph, and receipt invalidation on install failure.
  `local and CI install commands reject unverified or failed builds` executes
  the local gate and the parsed CI install command with a synthetic source
  archive, real SHA-256 checking and extraction, and a Cargo boundary that
  verifies the overlaid lock. It covers successful installation and
  download/checksum/install failures, including temporary-directory cleanup and
  no receipt on failure. CI installation is tested separately from generation,
  preserving the workflow's non-blocking installation policy.
- `tests/ci_workflow_test.ts` updates the compatibility pin and validates the
  shared generator route, including a continued shell command in a YAML block.
  The former direct-XML command expectation is replaced by that route plus the
  executable missing-XML/data checks above. Bypassing the generator now fails
  the earlier generation-after-installation assertion. The tool-cache validator
  now requires the shared installer, corrected-graph cache hash and lock receipt;
  it rejects a missing receipt and bypasses using direct registry installation.
  Cache isolation, exact restores, locked installs, job isolation and
  failure-policy assertions remain.
- Before this dependency correction, regression evidence against main's production
  scripts/workflow, keeping the then-head tests and fixtures: **29 passed, 7 failed**.
  The failures expose the old pin, missing report generation and unreplaced
  incompatible installation; this fixture run does not reproduce the real LLVM
  parser internally. With the corrected installer and graph,
  `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts tests/ci_workflow_test.ts`
  passed **38 tests**, with stdin from `/dev/null`. The workflow validator's
  relevant corpus is `ci.yml`;
  supported layout variants and invalid configurations pass their expected
  acceptance/refusal assertions, with no observed false results. Markdown
  archives are outside this workflow validator's input scope.
- Targeted `deno fmt --check`, `deno lint` and `deno check` on both affected
  test files passed, as did `bash -n` and ShellCheck on all three affected scripts,
  `actionlint .github/workflows/ci.yml` and `git diff --check`. Shell additions
  use portable Bash/POSIX grep constructs; fixture paths stay inside owned
  temporary roots. The old-pin documentation sweep found only historical
  archive records beyond the updated README and contributing instructions.
- Before this dependency correction, with no run-budget restriction file present,
  `timeout 900 ./quality.sh < /dev/null` ran once using the isolated Cargo home
  and native-tool PATH: **exit 0**. Rust checks/tests, hermetic tests, actual
  coverage, release build and Deno checks passed; Deno reported **1,678 passed
  (79 steps), 0 failed**. The log contains the generated-report success marker
  and no `Coverage generation failed, continuing...` warning. The gate's
  Markdown-lint subprocess skipped because its Deno run permission excludes
  markdownlint; standalone configured Markdown validation is recorded below.
- Standalone `markdownlint-cli2 README.md CONTRIBUTING.md scripts/coverage-tool/README.md docs/archive/pr-summaries/pr-summary-970.md`
  passed under the repository configuration: **355 files, zero issues**. Its
  first run identified the summary's bare issue-number line as MD018; changing
  it to `Issue #970:` resolved the finding.

## Merge verification

GitHub CI remains pending. Not performed: pushing or PR creation (completion
phase), execution on GitHub's x86 runner, Codecov uploads, macOS runtime
validation or rerunning the original 0.35.4 binary failure. Coverage generation
passed locally with the corrected graph; hosted-runner and upload behaviour
remain unverified here. The worker will rerun the full quality gate and verifier
after this correction; the earlier full-gate result above predates it.
