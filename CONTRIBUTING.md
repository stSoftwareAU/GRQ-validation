# Contributing to GRQ Validation

Thanks for your interest in improving GRQ Validation. This project is a hybrid
codebase — a Rust library and binary that process daily stock scores, paired
with a static dashboard and a Deno (TypeScript) test suite. The notes below
cover how to build, test, and submit changes.

## Prerequisites

- **Rust** (latest stable) — the library and CLI.
- **Deno** — the dashboard and TypeScript tests.
- **Git**.

## Getting started

```bash
git clone https://github.com/stSoftwareAU/GRQ-validation.git
cd GRQ-validation
cargo build --release
```

Build profiles follow the fleet policy (Issue #827): `cargo build` favours
compile speed (`debug = "line-tables-only"`); `cargo build --release` favours
the artefact (`opt-level = 3`, fat LTO, one codegen unit, plus
`-C target-cpu=native` from `.cargo/config.toml` for same-host binaries).

## Configuring the data roots

The processor reads share prices and dividend history from two directories
**you** supply. This repository ships no such data and names no upstream source
for it, so before running anything point both roots at your own tree:

```bash
export GRQ_MARKET_DATA_PATH=/path/to/market-data
export GRQ_DIVIDEND_DATA_PATH=/path/to/dividend-history
```

Each root can also be given as a flag — `--market-data-path` and
`--dividend-data-path` — and the flag wins over the variable. There is no
default: an absent, blank, or non-directory root fails at start-up with one
message listing every unusable root, before any CSV is written.

Both trees use the same layout, one JSON file per symbol under the upper-case
first letter of that symbol:

```text
<root>/data/<UPPERCASE-FIRST-LETTER>/<SYMBOL>.json
```

The JSON shapes are `MarketData` and `DividendData` in `src/models.rs`; the
README's _Required data roots_ section shows a worked example of each, so you
can construct or substitute your own tree and reproduce a run.

## Building and running

```bash
# Fast local rebuilds during development
cargo build

# Fully optimised release binary (what run.sh / CI use)
cargo build --release

# Process recent score files (within 180 days)
./run.sh

# Process every score file, including older ones
./run.sh --process-all

# Process a specific date
./target/release/grq-validation --docs-path docs \
    --market-data-path "$GRQ_MARKET_DATA_PATH" \
    --dividend-data-path "$GRQ_DIVIDEND_DATA_PATH" \
    --date 2025-01-15
```

Processing a date also writes its pick-details sidecar
(`docs/scores/<YYYY>/<Month>/<DD>-picks.csv`), so `--process-all` is what
backfills the sidecar across history. Both data roots must be set for it: the
sidecar's 52-week range, prior close and dollar ADV come from the market-data
tree. See the README's _Backfilling the pick-details sidecar_ section.

## Testing

```bash
# Run all Rust tests
cargo test

# Run a single Rust test
cargo test test_name

# Run the Deno test suite (dashboard / workflow tests)
deno test --allow-read --allow-env --allow-write --allow-run=/bin/bash tests/*.ts

# Run the npm release-age integration test (needs npm 11.10 or later)
deno test --allow-read --allow-write --allow-net=127.0.0.1 --allow-run=/bin/bash tests/integration/npm_release_age_test.ts

# Verify the market-data/dividend tests stayed hermetic (also run by CI)
./scripts/check_hermetic_tests.sh
```

The Rust tests are **hermetic**: they never read the data roots you configured
above. Every market-data and dividend fixture is synthetic, hand-written in
`tests/common/mod.rs`, and built inside the test's own `tempfile::tempdir()`, so
`cargo test` behaves identically on CI and on a maintainer's machine and leaves
`git status` clean. Keep it that way — a new test must not skip when a data root
is absent, and must not write outside its temp directory (Issue #804).

## Formatting and linting

```bash
# Format Rust code
cargo fmt --all

# Lint Rust code (warnings are treated as errors)
cargo clippy --all-targets --all-features -- -D warnings

# Format and lint the Deno side
deno fmt docs/*.js docs/*.html docs/*.css tests/*.ts
deno lint tests/*.ts
deno check tests/*.ts
```

## The local quality gate

Before opening a pull request, run the full quality gate. It mirrors CI by
running formatting checks, Clippy, the Rust tests with coverage, a release
build, and the Deno format/lint/check/test steps:

```bash
./quality.sh
```

The quality gate honours the committed `Cargo.lock`: dependency-resolving Cargo
commands use `--locked`. Local quality and CI run
`bash scripts/install_coverage_tool.sh` to install pinned tarpaulin 0.39.0 from
its checksum-verified source archive using `scripts/coverage-tool/Cargo.lock`.
That reviewed lock replaces the published archive's yanked `pin-project-lite`
0.2.18 with non-yanked 0.2.19; installation retains `--locked --version 0.39.0`.
The installer needs `curl`, `tar` and `shasum`, available on the supported
Linux/macOS hosts. It reuses a binary only when both its version and installed
lock receipt match; CI caches both under a key hashing the lock and installer.
Dependency upgrades happen separately through reviewed dependency-update pull
requests.
Coverage generation failures produce a warning and remain non-blocking; tool
installation and the other Cargo checks must succeed.

Local and CI coverage use `scripts/generate_coverage.sh` with the LLVM engine,
compatible with Rust 1.99.1 / LLVM 23. The script removes the two previous
reports before running locked coverage, then checks that fresh HTML and
Cobertura XML contain coverable-line data before announcing success. Local
reports are `.coverage/tarpaulin-report.html` and `.coverage/cobertura.xml`;
CI writes the same filenames under `coverage/`.

Keep running `./quality.sh` until it passes cleanly. On unattended machines,
redirect stdin to avoid hangs: `./quality.sh < /dev/null`.

## Submitting changes — the pull-request workflow

1. **Fork** the repository (external contributors) or create a branch.
2. **Create a feature branch** off `main`.
3. **Make your changes** following Test-Driven Development: add a failing test
   that defines the expected behaviour, then implement the code to make it pass.
4. **Run `./quality.sh`** and ensure it passes cleanly.
5. **Update documentation** (`README.md`, `CHANGELOG.md`, and any relevant docs)
   when your change affects usage, behaviour, or the public surface.
6. **Open a pull request** with a clear description of what changed and why,
   referencing any related issue.

### Which PR checks run

Issue #885 made some PR gates run only when a pull request touches the files
they check. No workflow-level PR `paths:` filter is used for these gates,
because a filtered-out workflow never reports and leaves a required check
pending. Instead each gated workflow has a `changes` job that diffs the PR against its base, a gated job
that runs only when `changes` reports a match, and an always-run `*-result` job.
The `*-result` job passes when the gated job succeeded or was skipped and fails
on any other outcome.

```mermaid
flowchart LR
  PR[pull_request] --> C[changes: git diff base...head]
  C -->|changed=true| J[gated job runs]
  C -->|changed=false| S[gated job skipped]
  J --> R[*-result: always runs]
  S --> R
  R -->|success or skipped| OK[check passes]
  R -->|failure or cancelled| FAIL[check fails]
```

| Workflow            | Runs when the PR touches                                   |
| ------------------- | ---------------------------------------------------------- |
| `actionlint`        | `.github/workflows/`                                       |
| `cargo-audit`       | `Cargo.toml`, `Cargo.lock` or its own workflow             |
| `dependency-review` | Cargo, Deno or npm manifests/lockfiles, or any workflow    |
| `markdown-lint`     | any `*.md`, `.markdownlint-cli2.jsonc` or its own workflow |

Scheduled and manually dispatched runs have no diff base, so they always run in
full. `gitleaks`, `semgrep` and `deno-quality` deliberately run on every PR.
Secret and SAST scanners must see every change. The Deno suite reads most of the
tree (`docs/`, `src/`, the workflows and the top-level docs), so a path scope
would silently skip tests that guard those files.

ShellCheck also keeps its PR trigger unfiltered by path. Its push trigger
runs on `milestone/**` only when a changed path matches `**.sh` or
`.github/workflows/shellcheck.yml`, avoiding data-only push runs. Pushes to
`main` and `master` do not run ShellCheck; extensionless script changes rely
on PR scanning.

### Actions lockfile

`.github/workflows/actions.lock` records the commit of every action the locked
workflows use, including actions those actions call. The `actionlint` job
verifies it.

After changing a `uses:` line in a locked workflow, or adding a workflow, update
the lockfile and commit it with the workflow:

```bash
gh extension install github/gh-actions-lock # once
gh actions-lock .github/workflows/<file>.yml
```

Never edit the lockfile by hand, and keep the SHA pins in the workflows.
Dependabot updates the entries of locked workflows in its own pull requests.

`cargo-audit.yml`, `ci.yml` and `version-bump.yml` are exempt (`LOCK_EXEMPT` in
`actionlint.yml`): they pin a `dtolnay/rust-toolchain` commit that no upstream
branch or tag contains, which cannot be locked. Once the pin moves to a commit
on that action's `master` branch, lock them and remove them from `LOCK_EXEMPT`.
The action's README says other commits are eventually garbage-collected, and a
`master` pin also needs an explicit `toolchain: stable` input.

## Branch protection, review, and commit signing

The repository's governance posture for the default branch (`main`) is recorded
as machine-readable static evidence in
[`.github/branch-protection.json`](.github/branch-protection.json), so security
scans can confirm the intended controls — and the deliberately relaxed ones —
rather than treating them as an undocumented gap. GitHub does **not** apply that
file automatically; a repository administrator enforces the controls via
Settings → Branches or a repository ruleset. The intended controls are:

- **Require a pull request before merging** with at least one approving review.
- **Require review from Code Owners** so the committed
  [`.github/CODEOWNERS`](.github/CODEOWNERS) rules are enforced rather than
  advisory.
- **Block force-pushes and deletions** on `main`.
- **Require linear history** (the rebase/squash workflow above).
- **Require signed commits.**

### Controls intentionally relaxed for automation

Two controls are deliberately relaxed for the autonomous committer identities,
and this is a recorded operational choice — not an oversight:

- **Direct pushes for daily data.** The automated `scorer 3` identity pushes
  daily score files and auto-committed models under `docs/` straight to `main`.
  These commits touch generated data only — never source, workflows, or actions
  (which CODEOWNERS guards) — and a human-reviewed pull request per day is
  operationally infeasible. A ruleset bypass actor scoped to this identity is
  the recommended way to encode the exception.
- **Unsigned automation commits.** Per-identity GPG/SSH signing keys for the
  automated committers (`scorer 3`, `Vibe Coder`, `service @ ST`) are not yet
  provisioned, so commits from these identities are currently unsigned. This is
  an accepted, documented posture and tracked as future work; once keys are
  issued and `commit.gpgsign` is configured per identity, `main` will show the
  **Verified** badge.

See [SECURITY.md](SECURITY.md) for the rationale linking these controls to the
supply-chain attack shape they defend against.

## Incident reviews

A significant failure should leave the project stronger, not only repaired. Some
failures therefore get a short written review as well as a fix.

- **When:** wrong scores, prices, dividends or performance figures were
  published on the dashboard, or the same failure keeps coming back. An isolated
  bug whose fix and test say it all needs no review.
- **Contain first.** Correct or withdraw the wrong output, then write the
  review. A review never holds back a merge or a deployment.
- **What to write:** what failed and what it reached, a dated timeline, the
  commits and data dates involved, confirmed causes kept apart from suspected
  ones, which check missed it, and what worked. Write "unknown" rather than
  guess.
- **Blameless.** Describe the check, default or signal that was missing, never a
  person or an automated agent.
- **Follow up:** each preventative action gets its own issue and a test that
  fails without the fix, checked by someone other than its author.
- **Where:** a comment on the issue for the failure, so it stays easy to find.
- **Keep it public-safe.** This repository is public. Leave out credentials,
  host names, account details and anything from a private system. Report a
  security vulnerability through [`SECURITY.md`](SECURITY.md), not in an issue.

## Conventions

- **Australian English** — use Australian spelling in code, comments, and
  documentation (e.g. colour, behaviour, organisation, favour, centre).
- **Keep the changelog current** — record notable changes in `CHANGELOG.md`
  under the `[Unreleased]` heading, and move them under a versioned heading when
  the `Cargo.toml` version is bumped.
- **Security** — see [SECURITY.md](SECURITY.md) for disclosure and the emergency
  dependency-bump procedure.

## Licence

By contributing, you agree that your contributions are licensed under the Apache
License, Version 2.0. See [LICENSE](LICENSE) for the full text.
