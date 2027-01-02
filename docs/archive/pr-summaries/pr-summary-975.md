## Summary

Cargo quarantine changes now compare complete name/version/source identities
and carry the source into timestamp resolution. Only the recognised crates.io
source uses crates.io timestamps; unsupported sources block as `unknown` without
a crates.io request. Updated regression coverage and release-evidence docs.

Closes #975.

## Spec

### Intent and Rationale

- A crates.io release cannot establish the age of different git or registry
  code sharing its name and version. Source replacements must also count as
  changes when the version stays the same.
- `diffCargoLock` owns Cargo change detection and compares identity membership,
  avoiding the old name-map collisions between versions and sources.

### Essential Design Decisions

- Cargo `Bump` values require a source; Action values retain their existing
  shape. `resolvePublishTimes` recognises exactly
  `registry+https://github.com/rust-lang/crates.io-index`. Other Cargo sources
  resolve to null and reach the existing blocking evaluation path.
- Preserve workspace/path exclusions, Cargo name-exemption protections and
  immutable-release evidence and owner exemptions for Actions. The workflow
  already invokes the affected helper, so no workflow change is necessary.
- Remove the retired name/version map helper. Both lockfile snapshots use the
  same package parser and identity encoding; ordering does not affect membership.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@1eadd8f6865a — since 2026-12-30T13:32:48Z (issue opened) — 5 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `crates.io` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the five commit APIs and their PRs:
  `7ff524714470`/PR #984, `6090810cbaa4`/PR #977,
  `4391e9fc5a7a`/PR #976, `44af6fbf1a2d`/PR #980 and
  `58d91d57196c`/PR #974. The overlapping lock changes update the workspace
  version; the helper change removes Cargo name exemptions, which this fix
  preserves. None resolves or contradicts this issue.
- Completed the omitted `crates.io` path-history query: empty; the name denotes
  the registry service. `INTENT.md` is absent locally and its current-main
  contents API returns 404. Issue #958 remains open; the current workflow still
  executes the Deno helper rather than a Rust replacement.
- Graft tools were not exposed in this session, so inspection used direct reads.

## Evidence

Backend/CLI change; no visual surface changed.

- #975: Quarantine gate ages git-sourced Cargo crates by the crates.io release
  of the same name and version.
- #958: Move the quarantine gate and version bump to Rust.
- The four added tests in `tests/bump_quarantine_gate_test.ts` failed against
  unchanged base production code: registry-to-git replacement returned no bump,
  duplicate identities produced false changes, and a new git dependency received
  `ok` from the old matching crates.io timestamp. After the fix they pass.
- Security: the exact-source allowlist precedes crates.io lookup. No new
  credential access, dependency imports or privileged operations were added.
  Staged paths were inspected.

```mermaid
flowchart LR
    L[Cargo.lock snapshots] --> I[Compare name/version/source identities]
    I --> S{Recognised crates.io source?}
    S -- Yes --> T[Resolve crates.io timestamp]
    T --> E[Evaluate release age]
    S -- No --> U[Unknown age]
    U --> B[Blocking violation]
```

## Test Plan

- [x] Added `diffCargoLock detects source and git revision changes at the same version`
  and `diffCargoLock compares package identities regardless of names and ordering`
  in `tests/bump_quarantine_gate_test.ts`. Cover registry/git/alternate-registry
  replacements, local-to-registry changes, unchanged identities, multiple
  versions, repeated names and reordered or removed entries.
- [x] Added `Cargo pipeline blocks unsupported sources despite an old matching crates.io release`
  and `Cargo pipeline does not borrow crates.io age for a newly added git dependency`
  in the same file. Drive diff → resolution → evaluation → blocking violations,
  with old registry success controls and observable unknown-verdict,
  null-timestamp and blocking-violation assertions for unsupported sources,
  including `stsoftware-x` and look-alike source strings.
- [x] Replaced the retired map-parser test with
  `parseCargoLockPackages extracts name/version/source identities`. Its full
  array assertion retains all three name/version pairs and the package count,
  adding source checks. The existing sourced-name regression now also asserts
  the carried source; its fresh, boundary-age and unavailable-evidence checks
  remain. No supported behaviour assertion was dropped.
- [x] Red: `deno test --no-check --allow-env tests/bump_quarantine_gate_test.ts`
  against unchanged production code: **38 passed, 4 failed**. `--no-check`
  permitted runtime reproduction before the source field existed in `Bump`.
  The initial checked run rejected that new field; an initial runtime run
  without `--allow-env` also hit existing Action permission errors.
- [x] Green: `deno test --allow-read --allow-env tests/bump_quarantine_gate_test.ts tests/bump_quarantine_gate_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/security_md_quarantine_override_test.ts`:
  **57 passed, 0 failed**. Existing Action, name-exemption, workspace exclusion,
  workflow invocation and emergency-override coverage remains green.
- [x] Pre-PR verifier follow-up: removed both fetch invocation recorders and all
  four recorder assertions from the new pipeline tests. Retained the old-release
  HTTP fixtures and observable unsupported-source and supported-registry results.
  Reran the above 57-test command with stdin from `/dev/null`: **57 passed,
  0 failed**. Formatting, lint, type checking and summary Markdown lint passed.
- [x] `deno fmt --check`, `deno lint` and `deno check` on the changed helper and
  test file passed. `git diff --check` passed. `markdownlint-cli2 README.md
  SECURITY.md docs/archive/pr-summaries/pr-summary-975.md` passed with no issues.
- [x] Cargo.lock corpus: independently compared base and head output with Python
  `tomllib`: **55 sourced identities each; 0 false positives, 0 false negatives**.
  Base-to-head has no Cargo changes and reports none. Markdown archives and test
  source are not lockfile inputs. No second Cargo identity/source rule was found.
- [x] `timeout 900 ./quality.sh < /dev/null`: **passed**, including Rust tests,
  hermetic checks, generated LLVM coverage, release build and Deno checks.
- [x] Documentation sweep covered the gate section, source/publish-time wording,
  helper comments and historical summaries. Archived delivery descriptions remain
  historical records; README and SECURITY describe the current source policy.

## Deno regression avoided

Used the existing Deno helper, HTTP test seam and native Deno tooling.

## Merge verification

Hosted CI and routine review remain pending. Regression HTTP responses were
mocked; live registry lookups were not checked. Unsupported Cargo sources
intentionally remain blocking until their release age can be verified.
Push was not assigned to this executor and is left to the worker.
