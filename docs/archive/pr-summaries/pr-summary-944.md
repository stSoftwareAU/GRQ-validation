## Summary

The CI installs of `pa11y-ci` and `markdownlint-cli2` now pass npm's
`--min-release-age=1`, so npm resolves each tool and every transitive package
only from releases at least one day old. A parsed-workflow validator keeps the
flag in place, an integration test proves the effect with real npm, and README,
SECURITY and CHANGELOG describe the control.

Closes #944

## Spec

### Intent and Rationale

- Both installs pinned the top-level package only, so npm picked the newest
  in-range transitive release on each run. The flag applies the one-day policy
  that `deno.json` `minimumDependencyAge` already sets for Deno dependencies.
- The issue suggested `--before="$(date …)"`. An empty `--before=` only warns
  and installs with no cutoff, so a failed `date` would fail open. The fixed
  flag has no such case.

### Essential Design Decisions

- npm before 11.10 ignores the flag without an error, so the validator also
  requires a preceding `setup-node` on Node 26 or later.
- The validator allows only a short list of install flags. It refuses
  `--before`, age exclusions, abbreviated overrides, `npx` and `npm exec`.
- A tool pin younger than a day fails the install. `SECURITY.md` says to wait,
  with no override, because these tools run only in read-only checks.
- The integration test needs loopback network access and npm 11.10 or later, so
  it is run by its own command (in the README), not by `quality.sh` or CI. The
  validator does run in both.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@e2cd5a58cc0a — since 2026-12-25T15:15:52Z (issue opened) — 3 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `a11y.yml` is named without a directory and is not a file at the root of main, so it was not checked; `markdown-lint.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. None of the three commits (#968, #965, #969)
  changes an npm install line. Querying both workflows by full path found only
  #968 and #965. The repository has no `INTENT.md`.
- CI's pinned Node 26.15.1 bundles npm 11.21.3; Node 26.0.0 bundles 11.12.1.

## Evidence

CI-only change: no UI file is touched, so there is no screenshot.

Regression tests, each run with `deno test --no-check -A --filter`. Both failed
with the base branch's workflows and passed at the head:

- `tests/npm_release_age_workflow_test.ts::"the a11y and markdown-lint npm installs hold back releases younger than a day"`
  — on base: `npm install must pass --min-release-age=<days> exactly once`.
- `tests/integration/npm_release_age_test.ts::"workflow installs select old transitives and fail when only fresh releases exist"`
  — on base: npm installed the one-hour-old transitive `1.1.0`, not `1.0.0`.
  At the head it passed with npm 12.2.3 and with npm 11.21.3, CI's version.

**The original trigger is closed.** A malicious in-range transitive release is
not eligible for either install during its first day. There is no trivial bypass:
a publisher controls neither the workflow flag nor the publish time the registry
records, and removing or overriding the flag in a workflow fails the validator.
A malicious release still undetected after a day would be installed, the same
limit as the repository's other 24-hour quarantines.

```mermaid
flowchart LR
    W[Workflow npm install] --> A{Release at least one day old?}
    A -- yes --> I[Install, scripts disabled]
    A -- no --> O{Older in-range release?}
    O -- yes --> I
    O -- no --> F[Install fails]
```

- #944: CI installs of pa11y-ci and markdownlint-cli2 resolve transitive npm
  packages with no lockfile or age gate (the only issue number the diff adds)

## Test Plan

- Added `tests/npm_release_age_workflow_test.ts` (7 tests). With the base
  workflows 2 fail and 5 pass; at the head all 7 pass.
  - Accepted: short, global, quoted, wrapped, `bash -c`, `env` and full-path
    forms that carry the flag.
  - Refused by the flag rule: missing, zero, empty, space-separated, duplicate
    or commented-out flags, `--before`, exclusions, and nested installs.
  - Refused by their own rules: `npx` and `npm exec`; Node 22, no `setup-node`,
    or `setup-node` after the install.
  - Ignored: `npm --version`, `npm config`, comments and printed text.
- Added `tests/integration/npm_release_age_test.ts` (1 test). It runs both
  workflow install commands against a local registry with inert packages. For
  each command: an older transitive is chosen, a fresh-only transitive fails
  with `ENOVERSIONS`, and a fresh-only tool fails with `ETARGET`.
- Corpus: over every workflow file, the validator reports the changed install in
  each of the two base workflows (0 false negatives) and nothing at the head
  (0 false positives).
- No existing test was edited.
- `./quality.sh` exited 0, with 1777 Deno tests passed and 0 failed. Its
  optional tarpaulin coverage step failed with `parser failure: Nom(Satisfy)`,
  and the script continues past that.
- Not checked: the two workflows on a GitHub runner, and `yarn` or `pnpm`
  installs, which the validator does not cover and no workflow uses.

## Merge verification

Pending until this pull request's CI and code review run.
