## Summary

The two npm tool installs in CI now hold back releases younger than one day,
transitive packages included. `a11y.yml` (`pa11y-ci`) and `markdown-lint.yml`
(`markdownlint-cli2`) pass `--min-release-age=1` to `npm install`, and a new
workflow test requires the flag on every npm install in `.github/workflows/`.
README, SECURITY and the changelog describe the gate.

Closes #944

## Spec

### Intent and Rationale

- Neither install has a lockfile, so npm picked the newest in-range transitive
  packages on each run, however recently they were published.
- `--min-release-age=1` is npm's own setting for this and matches `deno.json`'s
  `P1D`. A committed npm lockfile would add Node manifests to a Deno repository.

### Essential Design Decisions

- The issue suggests `--before="$(date …)"`. This uses `--min-release-age=1`
  instead: with an empty value, as a failed `date` would leave, npm only warns
  about `--before=` and installs with no cutoff.
- npm before 11.10 ignores the flag without failing, so the test also requires
  a preceding `setup-node` on Node 26 or later in the same job.
- The test refuses `npx` and `npm exec` in workflow `run:` steps, because they
  fetch at run time. No workflow uses either today.
- There is no override: an exact tool pin younger than a day fails the install.
  SECURITY.md records this.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@3d7a7d08cfa8 — since 2026-12-25T15:15:52Z (issue opened) — 3 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `a11y.yml` is named without a directory and is not a file at the root of main, so it was not checked; `markdown-lint.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Both files were checked by full path through
  the API; the only later commits are #965 (pin comments) and #968 (Deno cache),
  and neither changes the npm installs. #969 changes the Actions age check only.
- Bundled npm, read from the Node release tags: 26.15.1 has 11.21.3, 26.0.0 has
  11.12.1 and 22.24.0 has 10.9.9.

## Evidence

CI-only change; no dashboard file changes, so there is no screenshot.

Observed with npm 11.21.3, the version Node 26.15.1 bundles:

| Command | Result |
| --- | --- |
| Both new install commands | installed |
| `browserslist@4.24.0`, `--min-release-age=1` | transitive `caniuse-lite` 1.0.30001835 |
| same, `--min-release-age=30` | `caniuse-lite` 1.0.30001829 |
| same, `--min-release-age=90` | `caniuse-lite` 1.0.30001813 |

With npm 12.2.3, a top-level pin younger than the window failed with `ETARGET`,
and an empty `--before=` only warned and installed.
With npm 10.9.0, `--min-release-age=9999` was ignored and the install succeeded.

**Original trigger closed.** A malicious in-range transitive release is no
longer eligible when it is published: npm filters every package in the tree by
publish time, so CI cannot install it for its first day. There is no trivial
bypass: the publisher controls neither the flag nor the registry's publish time,
and removing or weakening the flag in a workflow fails the test below. A
malicious release still undetected after a day would be installed; that is the
same limit as the repository's other 24-hour quarantines.

Regression test:
`tests/npm_release_age_workflow_test.ts::the a11y and markdown-lint npm installs hold back releases younger than a day`

- #944: CI installs of pa11y-ci and markdownlint-cli2 resolve transitive npm
  packages with no lockfile or age gate (the only issue number the diff adds)

## Test Plan

- Added `tests/npm_release_age_workflow_test.ts` (7 tests). Against the
  unchanged workflows, 2 failed with `npm install must pass
  --min-release-age=<days> exactly once` and 5 passed; with the fix all 7 pass.
  - Real workflows: the two named installs, then every workflow file.
  - Accepted: short and global forms, flag after the package, quoted value,
    continued lines.
  - Refused by the flag rule: no flag, zero, empty, space-separated or duplicate
    values, an exclusion flag, a flag in a comment or after `--`, a second
    ungated install, `bash -c`, and a full path to npm.
  - Refused by their own rules: `npx`/`npm exec`; Node 22, no `setup-node`, or
    `setup-node` after the install.
  - Ignored: `npm --version`, `npm config`, comments, the installed `pa11y-ci`
    binary and `cargo install`.
- Corpus run over every workflow file: on the base copy the matcher reports the
  install the fix changes in each of the two workflows; at the head it reports
  none. No false positives.
- No existing test was edited.
- `./quality.sh`: passed after the final code change. Its optional tarpaulin
  coverage step failed in the container and the script continues past that.
- `markdownlint-cli2` 0.22.1 over the repository's Markdown: 0 errors.
- Not checked: the two workflows on a GitHub runner, which this pull request
  triggers, and `yarn`/`pnpm` installs, which the matcher does not cover and no
  workflow uses.
