## Summary

Both CI tool installs pass npm's native `--min-release-age=1`, covering the
tool and its registry-resolved transitive packages. Preserve the checkpointed
workflow fix and add a real npm selection regression plus validator bypass cases.
README, SECURITY and CHANGELOG document the control. Closes #944.

## Spec

### Intent and Rationale

- Exact top-level pins did not quarantine floating transitive npm releases.
  npm's native age control supplies the existing one-day policy without a new
  manifest, lockfile or custom dependency selector.
- Preserve the established Node execution path for pa11y and markdownlint;
  no migration to Deno or claim of pa11y compatibility under Deno is made.

### Essential Design Decisions

- Keep the existing Node 26.15.1 pins, action SHAs, Deno cache, read-only
  permissions, checkout credential isolation and `--ignore-scripts` settings.
- Require a preceding Node 26+ setup and one positive integer age flag. The
  workflow validator permits only its supported install flags, rejecting
  `--before` (which can override age), exclusions and abbreviated overrides.
- The behavioural test executes both YAML install commands using real npm,
  including global-install layout. A loopback registry serves inert fixture
  packages; every scenario has its own prefix, cache and configuration files.
- The integration test is explicitly invoked with loopback network permission;
  it is separate from `quality.sh`'s top-level TypeScript glob. The parsed
  workflow validator remains in the normal gate. No independent review was
  dispatched: the issue has no acceptance-criteria heading and delegation was
  prohibited for this executor.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@3d7a7d08cfa8 — since 2026-12-25T15:15:52Z (issue opened) — 3 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `a11y.yml` is named without a directory and is not a file at the root of main, so it was not checked; `markdown-lint.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the three commit patches and PRs through
  `gh`: c250402f9b54/#968 adds caching; 74f2dfd0561c/#965 changes pin comments;
  385944fb021b/#969 changes Actions publication evidence. None supplies npm age
  selection or contradicts it. Full-path commit queries for both omitted YAML
  paths returned only the first two commits. Current `INTENT.md` returned 404
  and its commit query returned no entries.
- Local runtimes: Deno 2.9.9, Node 24.24.0, npm 12.2.3. Node tag metadata confirms
  CI's 26.15.1 bundles npm 11.21.3, and 26.0.0 bundles 11.12.1. Native
  `min-release-age` support begins at npm 11.10; older npm can ignore it.
- Graft's query returned no matches; its literal search and freshness check
  reported no graph. Focused file reads were used instead.

## Evidence

Security regression test identifier:
`tests/integration/npm_release_age_test.ts::workflow installs select old transitives and fail when only fresh releases exist`

With `origin/main` production workflows restored and the new test unchanged,
this test failed: a11y selected transitive `1.1.0` (published one hour ago),
expected `1.0.0` (48 hours old). With the fixed workflows it passed. Each of the
local and global commands selects the older transitive; a fresh-only transitive
fails with `ENOVERSIONS` and `No versions available for age-probe`; a fresh-only
pinned tool fails with `ETARGET` naming that tool and version.

The original trigger is closed: both install paths apply npm's one-day
publication-age filter to registry dependency resolution before executing the
installed tools. A publisher's new in-range registry release cannot bypass the
window through its version number. There is no trivial flag bypass in these
commands: neither sets `--before` or an age exclusion, and the validator rejects
those changes. This is quarantine, not malware detection after the window.

The [npm configuration contract](https://docs.npmjs.com/cli/v11/using-npm/config/)
documents the age unit and `before` precedence. The integration uses the real
npm resolver rather than a reimplementation of that contract.

```mermaid
flowchart LR
    W[Workflow install command] --> N[npm one-day age filter]
    N --> O[Eligible tool and transitive releases]
    O --> I[Install with scripts disabled]
    N --> F[No eligible release: nonzero failure]
```

- #944: CI installs of pa11y-ci and markdownlint-cli2 resolve transitive npm
  packages with no lockfile or age gate.
- CI-only change; no visual surface changed. No secret, dependency, permission
  or authentication changes were added by this executor.

## Test Plan

- [x] Added the integration test above; observed base failure and head success
  with `deno test --allow-read --allow-write --allow-net=127.0.0.1 --allow-run=/bin/bash tests/integration/npm_release_age_test.ts`.
  Its six scenarios cover eligible selection, fresh-transitive failure and
  fresh-tool failure for each workflow command. Fixture archives are inert;
  temporary resources are removed in `finally`.
- [x] Extended `tests/npm_release_age_workflow_test.ts` with wrapped shell,
  environment wrapper, absolute executable and multiline comment positives;
  `--before`, abbreviated override and nested ungated install negatives;
  printed documentation look-alikes. Existing declarations and assertions
  remain. No test from main was removed or weakened.
- [x] Targeted workflow regressions: 40 passed across that file,
  `tests/a11y_workflow_test.ts` and `tests/markdown_lint_workflow_test.ts`.
  The targeted read-only invocation reported its optional repository Markdown
  lint as skipped; Markdown lint was subsequently run explicitly and passed.
- [x] Corpus: every workflow YAML is checked by the normal validator test.
  Base has the two expected ungated installs; head has two gated installs and
  no additional npm installers. No observed false positives or false negatives
  in the workflow corpus and listed variant fixtures. Archive Markdown and
  TypeScript source are not workflow YAML inputs.
- [x] Focused Deno format, lint and type checks passed; actionlint passed for
  both changed workflows. Markdownlint passed over repository Markdown.
- [x] `timeout 1080 ./quality.sh < /dev/null` exited 0, including Rust checks,
  tests and release build, and 1,777 Deno tests. Its optional tarpaulin coverage
  stage failed with `consistency check for reading counts failed` and
  `parser failure: Nom(Satisfy)`; the existing gate explicitly continues past
  that failure. The integration test was run separately again after formatting.
- [x] Documentation sweep checked pa11y, markdownlint, quarantine and age-control
  descriptions in README, SECURITY, CHANGELOG and workflow comments. The native
  Deno `minimumDependencyAge` and Cargo/Actions quarantine helpers remain
  separate owners of their existing policies; no twinned npm selector exists.

## Deno regression avoided

Used existing Deno YAML/assertion helpers and native Deno checks; added no Node
manifest, installed dependency tree or test-framework dependency to the repo.

## Merge verification

Not performed: push (not assigned), hosted workflow execution, exact CI-runtime
integration or pa11y-under-Deno migration testing. Coverage generation failed
as recorded above. Remaining risks: releases undetected after quarantine, and
local npm 12 versus CI's npm 11 integration compatibility. Hosted CI and routine
review remain pending; other local checks skipped: none.
