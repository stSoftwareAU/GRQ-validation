## Summary

Restored coverage with pinned tarpaulin 0.39.0, a reviewed corrected dependency
lock and the LLVM engine. Local quality and CI share installation and validation
of fresh HTML and Cobertura XML reports. Updated the tool cache, coverage
regressions and documentation; retained supply-chain protection through the shared
installer rather than requiring an inline tarpaulin install in CI.

Closes #970.

## Spec

### Intent and Rationale

- Restore coverage on Rust 1.99.1 / LLVM 23 while preserving explicitly pinned,
  locked installation and the existing failure policies.
- The published tarpaulin lock selects yanked `pin-project-lite 0.2.18`.
  The committed tool lock changes only that leaf to eligible 0.2.19, allowing
  installation from the verified source archive without floating dependencies.

### Essential Design Decisions

- `scripts/install_coverage_tool.sh` verifies the archive SHA-256, overlays
  `scripts/coverage-tool/Cargo.lock` and installs with
  `--locked --version 0.39.0 --force`. Reuse requires both the expected version
  and matching lock receipt. CI caches the binary and receipt under a platform,
  version and installer/lock hash key.
- `scripts/generate_coverage.sh` owns LLVM generation and report validation for
  both callers. It removes only the two previous generated reports; losing their
  contents is intentional. Success requires fresh HTML coverable-line statistics
  and Cobertura line data. Other output files are retained.
- Preserve blocking local installation, non-blocking local coverage warnings,
  CI's existing installation/generation failure policy and coverage isolation
  from release builds. Codecov authentication and upload inputs are unchanged.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@b0bc97b84e96 — since 2026-12-28T08:50:05Z (issue opened) — 1 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. Re-read commit `3d7a7d08cfa8` and merged
  PR #971 through GitHub: dependency locking was delivered, while the coverage
  parser failure remained unresolved. Preserve those locking guarantees.
  `INTENT.md` is absent locally; its current-main contents API returns 404.
- Validation ran on Linux ARM64 with native Rust 1.99.1. Initially Cargo's
  formatter and Clippy resolved to unconfigured rustup shims. Builds used an
  isolated Cargo home linked to the existing registry cache; container-local
  tool links were then repaired to use installed native binaries. Default
  Cargo, rustfmt, Clippy, rustc and rustdoc version checks now pass. Repository
  toolchain configuration was unchanged.

## Evidence

CLI/workflow change; no visual surface changed. Issue provenance:

- #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.
- #124: 🟡 Cargo dependencies have no supply-chain quarantine in .github/workflows/ci.yml:99.
- The downloaded 0.39.0 archive matches the registry and installer's SHA-256:
  `7f366c2c8574aa152ebfc913185b9246761d0ecd4ff1def99873899c62ec90af`.
  Its registry record is non-yanked, published 2026-12-20T19:17:49Z.
  Comparison with the published lock confirms only `pin-project-lite`'s version
  and checksum changed. All 243 registry packages in the corrected graph were
  checked on 2027-01-01: matching checksums, non-yanked and older than 24 hours.
  The tool-lock README records the archive and corrected-lock checksums.
- A fresh `bash scripts/install_coverage_tool.sh < /dev/null` succeeded with
  the corrected graph. The installed binary's version and receipt matched;
  a second invocation reused it without installation.
- On Linux `aarch64`, Rust `1.99.1 (58cf8f9c3 2026-10-13)`, LLVM `23.1.1`,
  `bash scripts/generate_coverage.sh .coverage < /dev/null` and the same
  command with CI's `coverage` path both exited **0**. Independent JSON/XML
  parsing confirmed **12 HTML source files, 1,190 coverable lines, 1,190 XML
  line records and 938 covered lines (78.82%)** in each directory. HTML and
  XML counts agree. Generated reports are disposable build output.
- The [upstream changelog](https://github.com/xd009642/tarpaulin/blob/0.39.0/CHANGELOG.md)
  records LLVM 23 support. The diagnostic fixture uses the issue's exact
  `consistency check for reading counts failed` and `parser failure: Nom(Satisfy)`
  messages. This simulated parser failure tests failure handling; the original
  0.35.4 binary failure was not rerun. Successful report generation above uses
  the real installed 0.39.0 tool.
- Security self-check: pinned HTTPS source and checksum verification, reviewed
  locked dependencies, closed-environment regression subprocesses, no new
  application endpoint or credential scope. Staged paths were inspected.

```mermaid
flowchart LR
    A[Verify pinned archive] --> B[Install with reviewed lock]
    B --> C[Remove previous HTML and XML]
    C --> D[Locked LLVM coverage]
    D --> E[Validate fresh line data]
    E --> F[Announce both reports]
```

## Test Plan

- `tests/quality_cargo_lock_test.ts::coverage validates fresh HTML and XML locally and in CI`
  executes the local gate and parsed CI generation command. Covers success,
  parser failure, missing reports, stale reports, zero-length reports and absent
  line data for each format. Failed generation suppresses success announcements;
  the local warning permits later checks to finish.
- `tests/quality_cargo_lock_test.ts::quality.sh replaces an incompatible preinstalled coverage tool`
  covers replacement of 0.35.4. `coverage installer replaces published and superseded 0.39.0 graphs`
  covers missing/stale receipts, corrected-graph reuse and receipt invalidation
  on installation failure. `local and CI install commands reject unverified or failed builds`
  covers successful installation, download/checksum/install failures and temporary
  directory cleanup, using real archive extraction and checksum checking.
  Existing tests retain blocking Cargo failures and stale-lockfile protection.
- `tests/ci_workflow_test.ts` validates the shared generator and installer routes,
  cache version/platform/hash isolation, exact restores and receipt inclusion,
  generation after hits/misses and existing failure policies. Accepted YAML
  layouts include continued block commands. Missing receipts, direct-install
  bypasses and bypassing the generator are rejected. The relevant live corpus
  is `ci.yml`; fixtures report no observed false positives or false negatives.
  Markdown archives are outside this workflow validator's input scope.
- `tests/cargo_supply_chain_quarantine_test.ts` retains the inline CycloneDX
  pin/lock checks and the other existing supply-chain assertions. Removed the
  obsolete requirement that tarpaulin installation appear inline in CI:
  `tests/ci_workflow_test.ts` protects the shared-installer wiring, while
  `tests/quality_cargo_lock_test.ts::quality.sh honours Cargo.lock with installed and missing coverage tools`
  asserts the installed version and locked dependency outcome through that
  installer. The first full gate exposed the obsolete assertion with
  `AssertionError: ci.yml must install cargo-tarpaulin`; the focused fix passed.
- Initial implementation validation, before the review portability fix:
  `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts tests/ci_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts < /dev/null`
  passed **44 tests, zero failures**. Deno formatting, lint and type checks on
  these three files passed. Bash syntax and ShellCheck on the three affected
  scripts, `actionlint .github/workflows/ci.yml` and `git diff --check` passed.
- Initial implementation gate, after the corrected dependency lock and supply-chain test fix, with no budget
  restriction file present, `timeout 900 ./quality.sh < /dev/null` passed:
  **exit 0**, including Rust checks/tests, hermetic tests, actual coverage,
  release build and Deno formatting/lint/types. Deno reported **1,680 passed
  (79 steps), zero failures**. Coverage emitted the generated-report success
  marker without `Coverage generation failed, continuing...`.
  The gate's Markdown lint subprocess skipped because its Deno run permission
  excludes markdownlint.
- Review portability fix: the closed-PATH fixture links `cp` from `/bin`
  alongside the existing basic tools. The fixture search found no other copies
  requiring this correction. All existing assertions remain. On Linux,
  `deno test --allow-read --allow-write --allow-run=/bin/bash tests/quality_cargo_lock_test.ts < /dev/null`
  passed **8 tests, zero failures**; formatting, lint and type checks on that
  file passed. Read CONTRIBUTING.md's quality-gate and coverage instructions;
  the fixture correction requires no manual wording change. macOS execution
  was not available in this Linux run, so no failing macOS run is claimed.
- After the review portability fix, `timeout 1080 ./quality.sh < /dev/null`
  passed with **exit 0**, including actual coverage report generation and
  **1,680 Deno tests (79 steps), zero failures**. Its Markdown lint subprocess
  again skipped because Deno's run permission excludes markdownlint.
  Standalone Markdown lint found eight issues in worker-generated `.git/graft`
  and `.git/worktrees` content; no repository configuration was changed.
  `markdownlint-cli2 --no-globs docs/archive/pr-summaries/pr-summary-970.md`
  passed for the edited summary.
- Initial implementation standalone `markdownlint-cli2 README.md CONTRIBUTING.md scripts/coverage-tool/README.md docs/archive/pr-summaries/pr-summary-970.md`
  passed under the repository configuration: **355 files, zero issues**.
- The old-pin and report-announcement documentation sweep found historical
  archive records and deliberate negative fixtures beyond the updated README
  and contributing instructions. Application `Cargo.lock` and `deno.lock`
  stayed unchanged during validation.

## Deno regression avoided

Used native Deno tests, formatting, lint and type checks without Node tooling.

## Merge verification

GitHub CI remains pending. Not performed: pushing or PR creation (completion
phase), execution on GitHub's x86 runner, Codecov uploads, macOS runtime
validation or rerunning the original 0.35.4 binary failure. Remaining risk:
hosted-runner and upload behaviour remain unverified here; corrected-graph
installation and actual local report generation passed.
