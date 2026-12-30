## Summary

Removed Cargo's name-prefix quarantine exemption from the CI gate and
Dependabot. Added regression coverage and corrected the README, diagram and
historical exemption descriptions. Closes #945.

## Spec

### Intent and Rationale

- A crates.io name prefix proves no organisation ownership. Sourced Cargo
  releases must satisfy the existing age check regardless of their names.
- `isInternal` owns the exemption rule. Its existing production consumers,
  `resolvePublishTimes` and `evaluateBump`, both inherit the correction without
  duplicated logic or caller changes.

### Essential Design Decisions

- Preserve the case-insensitive `stSoftwareAU/` Action exemption and the
  immutable-release evidence requirements for external Actions. Workspace-local
  Cargo packages remain excluded by `diffCargoLock` when `source` is absent.
- Introduce no Cargo allowlist. Dependabot's separate configuration now has no
  Cargo exclusions, while retaining its one-day cooldown and Action exclusions.
- Archived summaries explicitly identify the superseded Cargo exemption while
  preserving their historical delivery evidence.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@5d3946ab2516 — since 2026-12-25T15:15:54Z (issue opened) — 13 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `crates.io` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the 13 listed commits and associated
  PRs through `gh`. The overlapping Cargo manifest/lock changes only increment
  this workspace's version. Commit `385944fb021b` / PR #969 changes Action
  evidence and explicitly leaves Cargo handling unchanged; it does not require
  retaining the prefix exemption.
- Completed API history queries for the helper, Dependabot, Cargo manifest,
  lockfile and `INTENT.md`. Current main was `c88529663d7c`; its additional
  PR #972 concerns npm installs and does not change this scope. The root-tree
  API confirms no `INTENT.md` or `crates.io` file; `crates.io` is the registry
  hostname, not an unchecked repository path.

## Evidence

Security regression identifier:
`tests/bump_quarantine_gate_test.ts::sourced stsoftware-x Cargo releases require verifiable quarantine age`

Observed red against unchanged base `5d3946ab2516` production code: the sourced
`stsoftware-x@1.0.0` fixture retained `publishedAt: null` instead of resolving
`2026-06-17T23:30:00Z`. The same test passes after the fix: a 30-minute-old
release is quarantined, exactly 24 hours passes, and unavailable timestamp
evidence yields the blocking `unknown` verdict. It exercises `diffCargoLock`,
`resolvePublishTimes`, `evaluateBumps` and `violations` with deterministic HTTP
responses using the existing crates.io `version.created_at` response shape.

The original trigger is closed with no trivial name-prefix bypass:
`isInternal` returns false for Cargo regardless of its name, so neither
timestamp resolution nor evaluation can skip the age check through a prefix.
Dependabot also has no Cargo cooldown exclusions. This closes the reported
exemption; the quarantine remains a release-age delay rather than a guarantee
that an older release is safe.

```mermaid
flowchart LR
    L[Sourced Cargo bump] --> T[Resolve crates.io timestamp]
    T --> A{Verifiable age at least 24h?}
    A -- yes --> P[Pass]
    A -- fresh or unknown --> B[Blocking violation]
```

Backend/CI configuration change; no visual surface changed. Security check:
no new dependency, external-input boundary, privileged operation, credential
scope or path operation was introduced. The only staged hidden path is the
allowlisted `.github/dependabot.yml`.

Issue provenance: #945 — Any crate named stsoftware* bypasses the Cargo
quarantine; #970 — Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1.

## Test Plan

- [x] Added the named regression above before changing production code: the
  filtered test failed on base, then passed after the fix. No existing HTTP
  test double was changed to create the failure.
- [x] Updated `tests/bump_quarantine_gate_test.ts` per the issue's instruction
  “Remove the Cargo exemption from `isInternal`”. The obsolete positive Cargo
  classification assertions now reject exemptions for both original prefix
  spellings. The bypass test now protects internal Actions. `violations
  collects only the blocking evaluations` retains ordinary Cargo success,
  fresh and unknown cases, adds a preserved internal Action control, and now
  includes fresh `stsoftware-x` among violations. `resolvePublishTimes
  preserves Cargo timestamps and internal Action exemptions` retains ordinary
  Cargo timestamp coverage, checks prefix-crate timestamps and preserves the
  Action exemption. No supported behaviour assertion was removed.
- [x] Extended `tests/dependabot_config_test.ts` to assert parsed Cargo
  exclusions are empty, keeping its cooldown assertion. Before the config fix,
  it failed with actual `["stsoftware*"]`, expected `[]`; afterwards it passed.
  The existing Action exclusion test still passes.
- [x] `deno test --allow-read --allow-env --allow-write --allow-run=/bin/bash tests/bump_quarantine_gate_test.ts tests/dependabot_config_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/bump_quarantine_gate_workflow_test.ts tests/quality_cargo_lock_test.ts tests/security_md_quarantine_override_test.ts`:
  **62 passed, 0 failed**. This includes workspace-local package exclusions,
  immutable Action evidence, Cargo locked-build regressions and workflow wiring.
- [x] Targeted `deno fmt`, `deno lint` and `deno check` passed for the helper and
  two changed test files. `git diff --check` passed. Named test paths were
  verified with `git ls-files`.
- [x] `timeout 900 ./quality.sh < /dev/null`: **exit 0**, including Rust
  formatting, clippy, type checks, tests, release build and **1,771 passing Deno
  tests**, followed by formatting, lint and type checks. Its existing optional
  coverage stage reported `Error: "parser failure: Nom(Satisfy)"` and
  `Coverage generation failed, continuing...`; coverage was not verified.
  This matches the already-open [#970](https://github.com/stSoftwareAU/GRQ-validation/issues/970).
- [x] Documentation sweep covered exemption/prefix/cooldown wording and the
  automated-dependency-updates manual section. The separate Dependabot rule was
  updated alongside the shared helper; no second code implementation was found.

## Deno regression avoided

Used native Deno tests and checks with the existing YAML parser and HTTP fixture
helper.

## Merge verification

Pending: hosted CI and routine code review.

Not performed: push (not assigned), hosted CI or live registry calls. Remaining
limitation: optional coverage generation failed as tracked in #970; deterministic
HTTP tests establish the quarantine behaviour without external network access.
