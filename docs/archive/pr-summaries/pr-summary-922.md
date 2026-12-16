# PR Summary — PR #922: pin Deno 2.9.9 from `.deno-version`

## Summary

- Every `denoland/setup-deno` step asked for `deno-version: v2.x`, so CI ran
  whatever the newest Deno 2.x was on the day.
- CI now installs exactly Deno 2.9.9, read from `.deno-version` at the repo
  root. Hosts read the same file, so moving to a new Deno is a one-line
  change. This is phase 0 ("freeze") of the Deno migration.
- Five workflows change one input each: `a11y.yml`,
  `bump-quarantine-gate.yml`, `deno-outdated.yml`, `deno-quality.yml` and
  `version-bump.yml`. The setup-deno SHA pins and their comments are
  unchanged.

## Spec

### Intent and Rationale

- One exact Deno for CI and hosts, pinned in one file, before the migration
  off Deno starts moving code.

### Essential Design Decisions

- `.gitignore` ignores dotfiles (`.*`), so it gains a `!.deno-version`
  exception; without it the pin would never be committed and every
  setup-deno step would fail.
- `deno-version-file` is read from the workspace. Every job that sets up Deno
  already checks out the repo first, and a test now guards that ordering.
- The assertions live in the shared `tests/workflow_assertions.ts` helper so
  any future workflow is covered by one sweep test rather than per-file
  copies.

### Undiscoverable Facts

- Both setup-deno SHAs used across the fleet (`22d081ff…`, v2.0.5, used here,
  and `667a34cd…`) support the `deno-version-file` input.

## Evidence

CI configuration and tests only; no UI behaviour changes. The app and Cargo
version bumps are the routine per-PR bumps.

## Test Plan

- Written first and seen failing: `tests/deno_version_pin_workflow_test.ts`
  (`.deno-version` holds one exact 2.9.x; every setup-deno step sets
  `deno-version-file: .deno-version` and none sets `deno-version`; checkout
  comes before setup-deno) and the helper unit tests in
  `tests/workflow_assertions_test.ts`.
- After the change, with Deno 2.9.9: `deno fmt --check`, `deno lint`,
  `deno check helpers/*.ts tests/*.ts` and
  `deno test --allow-read --allow-env tests/*.ts` (1712 passed, 0 failed).
- No existing test asserted `deno-version: v2.x`; no test was removed.
