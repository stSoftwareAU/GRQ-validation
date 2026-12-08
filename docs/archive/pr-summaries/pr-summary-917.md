# PR Summary — Issue #917

## Summary

Updated the locked `serde_json` from 1.0.154 to 1.0.157, which clears
RUSTSEC-2026-0649, RUSTSEC-2026-0650 and RUSTSEC-2026-0659. Also updated
`pin-project-lite` from the yanked 0.2.17 to 0.2.19. The update used native
`cargo update -p <crate> --precise <version>`, following the Cargo steps in
SECURITY.md's emergency dependency-bump procedure. Only those two `Cargo.lock`
entries change. `Cargo.toml` and its feature flags are untouched, and no other
package moves. There is also a `CHANGELOG.md` entry. Closes #917.

## Spec

### Intent and Rationale

- `cargo audit` fails on the base lockfile: serde_json 1.0.154 has three
  vulnerabilities and pin-project-lite 0.2.17 is yanked. Updating just those
  two packages with `--precise` fixes this with the smallest lockfile change.
- A dry run (`cargo update -p serde_json -p pin-project-lite --dry-run`)
  confirmed that these two packages are the whole change. No transitive
  package needs to move.

### Essential Design Decisions

- `Cargo.toml` keeps `serde_json = "1.0"`. Raising its minimum to 1.0.157 is
  not needed for the locked build and would go beyond the lockfile fix the
  issue asks for.
- `./quality.sh` runs a bare `cargo update` at its line 11. That pulled about
  40 unrelated upgrades into the working tree, so the drift was discarded and
  not committed (the issue says "no unrelated upgrades"). The committed
  lockfile was then checked separately with `--locked` builds and tests. The
  `cargo update` line in `quality.sh` was already there and is out of scope.
- The criterion "Merge the focused fix when green" is the worker's merge step,
  not code. It is recorded as merge verification only, and the summary uses
  `Closes #917` because merging this PR is what makes the default branch
  resolve the fixed versions.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@5bd1facf22c3 — since
  2026-12-08T20:06:21Z (issue opened) — 0 overlapping, 0 cited by an owner,
  0 delivered by this issue. Classification: **actionable**.
- crates.io as of 2026-12-08T20:56Z:
  - serde_json 1.0.157: not yanked, published 2026-12-07T03:08Z (about 42h
    old).
  - pin-project-lite 0.2.19: not yanked, published 2026-12-02T16:29Z.
  - pin-project-lite 0.2.17: `yanked: true`.
  - The new lockfile checksums match crates.io.
- Both crates are external (not `stSoftwareAU/*`), so the 24h quarantine
  applies, and both versions are past it. The repo's
  `helpers/bump_quarantine_gate.ts origin/main` passed locally: "All external
  bumps clear the 24h quarantine".
- The issue names only 0649 and 0650. `cargo audit` on the base lockfile also
  lists RUSTSEC-2026-0659 ("Deserialization of `bool` in a map key can produce
  non-UTF-8 error message") against serde_json 1.0.154, and 1.0.157 fixes it.

## Evidence

Backend and dependency change only: no UI files are touched.

- `cargo audit -f <base Cargo.lock>` failed with `error: 3 vulnerabilities
  found!`: serde_json 1.0.154 has RUSTSEC-2026-0649, -0650 and -0659, and
  pin-project-lite 0.2.17 shows `Warning: yanked`.
- `cargo audit` on the head lockfile found no vulnerabilities and exited 0. It
  still reports two allowed warnings, which were already present and don't
  involve these crates: chrono RUSTSEC-2026-0543 (unmaintained) and rustix
  RUSTSEC-2026-0486 (unsound).

```mermaid
flowchart LR
    A["Cargo.lock on main<br/>serde_json 1.0.154<br/>pin-project-lite 0.2.17 (yanked)"] -->|"cargo update -p … --precise"| B["Cargo.lock on head<br/>serde_json 1.0.157<br/>pin-project-lite 0.2.19"]
    B --> C["cargo audit: 0 vulnerabilities"]
    B --> D["cargo test --locked: 188 passed"]
    B --> E["quarantine gate: pass"]
```

## Acceptance Criteria

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **met** — Use native Cargo resolution to update only the affected
  dependencies and required transitive changes; no unrelated upgrades or new
  mechanisms — evidence: `Cargo.lock` (two entries: serde_json and
  pin-project-lite, version and checksum only) — reviewer: met
- **met** — Verify actual resolved lockfile(s), registry status and release
  age. Preserve existing feature flags, especially numerical/JSON features
  where applicable — evidence: `Cargo.lock` is the only lockfile;
  `Cargo.toml` is unchanged; crates.io yank status and publish times are
  under Undiscoverable Facts; `helpers/bump_quarantine_gate.ts` passed —
  reviewer: partial — reason: the reviewer saw only the diff and quoted "the
  diff … contain[s] no evidence that either was checked"; the registry and age
  checks were run in this session and are recorded above
- **met** — Run existing pre-merge quality checks, cargo audit, locked
  builds/tests and relevant numerical/serialization regression tests. No new
  deployment gates or scanner bypasses — evidence: see Test Plan (`./quality.sh`,
  `cargo audit`, `cargo build --locked`, `cargo test --locked --all-targets
  --all-features`, clippy); no workflow, `audit.toml` or ignore list was added
  — reviewer: partial — reason: the reviewer could not see the command runs
  ("whether these passed has to come from local logs or PR CI"); they ran on
  the head and passed, and PR CI is listed under Merge verification
- **partial** — Merge the focused fix when green; close only when the default
  branch resolves eligible fixed versions — evidence: focused two-file diff —
  reviewer: missing — reason: CI not yet verified — remaining:
  merge-verification-only (the reviewer called this "a process step after
  review, so a diff can't satisfy it")
- **unrequested** — `CHANGELOG.md` entry under `[Unreleased]` → `### Fixed` —
  reviewer: unrequested — reason: CONTRIBUTING.md asks for notable changes to
  be recorded in `CHANGELOG.md` under `[Unreleased]`
- **unrequested** — the CHANGELOG and commit message cite RUSTSEC-2026-0659,
  which the issue does not name — reviewer: unrequested — reason: `cargo audit`
  on the base lockfile reports 0659 against serde_json 1.0.154, and the
  Standards reviewer confirmed in advisory-db that it is fixed from 1.0.156

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

This repository has no `CODING-STANDARDS.md`. The reviewer used its documented
standards instead: `CONTRIBUTING.md` and `SECURITY.md`.

- **clean** — Checked and compliant:
  - SECURITY.md's Cargo emergency-bump procedure (`--precise`, then audit and
    tests), at `Cargo.lock` lines 430–432 and 559–561.
  - The checksums match crates.io, and the advisory ranges are cleared.
  - serde_json 1.0.157's dependencies are satisfied by the packages already
    locked.
  - The 24h quarantine window needs no Code-Owner override.
  - The CODEOWNERS workflow rule is not triggered.
  - `CHANGELOG.md:194-198` follows the "Keep the changelog current" rule.
  - Australian English (enforced by review only) holds.
  - No existing test expectation changes.

## Merge verification

- PR CI (Cargo audit, Dependency Quarantine Gate and the other required checks)
  — pending until observed on the PR.
- Routine code review — pending.

## Test Plan

No tests were added or modified. This is a lockfile-only change with no
behaviour to pin, so the existing suites are the regression net. All of these
ran on the final head, `Cargo.lock` as committed:

- `cargo build --locked` — passed.
- `cargo test --locked --all-targets --all-features` — passed: 188 tests across
  25 suites, 0 failed. This includes the serde/JSON-backed index, sidecar and
  performance tests.
- `cargo clippy --locked --all-targets -- -D warnings` — passed, no warnings.
- `cargo audit` — 0 vulnerabilities; the two allowed warnings were already
  present.
- `deno run … helpers/bump_quarantine_gate.ts origin/main` — passed; both bumps
  clear the 24h window.
- `deno test --allow-read tests/contributing_changelog_test.ts` — 3 passed.
- `markdownlint-cli2 CHANGELOG.md` — 0 issues.
- `./quality.sh` — passed ("Quality checks completed successfully!"). The
  script's own `cargo update` left drift in `Cargo.lock`, which was discarded
  (see Essential Design Decisions). That is why the locked build and tests
  above were run again on the committed lockfile.

Not done or not checked: PR CI has not been observed yet. The `cargo update` in
`quality.sh` still causes lockfile drift whenever the gate runs; that was
already the case and is out of scope here. The rustix RUSTSEC-2026-0486 warning
is left alone because the issue limits the change to the two named crates.
