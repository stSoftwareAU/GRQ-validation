## Summary

Apply npm's `--min-release-age=1` to the existing `pa11y-ci` and
`markdownlint-cli2` CI installs, covering direct and transitive registry
releases. Preserve exact tool pins, disabled lifecycle scripts and execution of
the installed binaries. Add workflow validation, real-npm regression evidence
and documentation. Closes #944.

## Spec

### Intent and Rationale

- Neither npm install has a lockfile. The native relative-age flag applies the
  repository's 24-hour quarantine without date-command substitution or a tool
  runtime migration.

### Essential Design Decisions

- npm introduced the flag in 11.10. CI already pins Node 26.15.1, whose bundled
  npm is 11.21.3. The validator requires a preceding Node 26+ setup; existing
  Node-policy tests own exact runtime pins, without a new action-version rule.
- The validator permits a small install-flag allowlist and rejects age
  overrides/exclusions, ungated nested installs and runtime `npx`/`npm exec`
  fetches. Both original install commands are covered.
- The integration test uses inert registry fixtures, fresh caches and empty npm
  configuration. Its optional executable search path permits testing another
  npm installation without replacing host tools.
- This is a 24-hour delay: malicious releases still undetected after that window
  remain eligible. Fresh-only direct or transitive releases fail installation.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@5d3946ab2516 — since 2026-12-25T15:15:52Z (issue opened) — 3 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `a11y.yml` is named without a directory and is not a file at the root of main, so it was not checked; `markdown-lint.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read commits `c250402f9b54`, `74f2dfd0561c`
  and `385944fb021b` and PRs #968, #965 and #969. They change Deno caching,
  action annotations and Cargo/Actions quarantine respectively, without npm age
  gating. Full-path workflow queries found only the first two commits;
  `INTENT.md` returned 404 and its commit query was empty.
- Deepened the shallow checkout before using a three-dot diff. Its merge base
  is `e2cd5a58cc0a`; the branch diff contains the two workflow changes, docs,
  handover and two new test files, rather than the market-data differences
  shown by comparing diverged tips directly. Graft tools were absent.
- The integration test is **not automatic**: `quality.sh` and
  `.github/workflows/deno-quality.yml` run `tests/*.ts`, excluding its nested
  directory and loopback-network requirement. The top-level validator runs in
  both. README and CONTRIBUTING previously documented the suite as `tests/`,
  which would collect the nested test without network permission. Both now give
  the `tests/*.ts` command that `quality.sh` runs, including `--allow-env`, and
  list the integration command separately with its npm 11.10+ requirement.

## Evidence

Security regression identifier:
`tests/integration/npm_release_age_test.ts::workflow installs select old transitives and fail when only fresh releases exist`

Observed with real npm 11.21.3: substituting each base workflow separately made
this same test fail, installing one-hour-old transitive `1.1.0` instead of
`1.0.0`. The branch passes for both commands: it selects the 48-hour-old
transitive, rejects fresh-only transitives with `ENOVERSIONS`, and rejects
fresh-only direct tool pins with `ETARGET`. It also passes with the container's
npm 12.2.3. Both npm versions ran on the container's Node 24.24.0.

**The original trigger is closed with no trivial bypass in either install
path.** A fresh in-range registry release cannot pass the CLI age cutoff;
the package publisher controls neither the workflow flag nor the registry's
publication timestamp. The validator rejects removal or supported override
forms, and execution uses the installed binaries rather than a fresh fetch.

Verified the bundled npm version in
[Node's pinned source](https://github.com/nodejs/node/blob/v26.15.1/deps/npm/package.json)
and the flag's tree-wide filtering in
[npm's definition](https://github.com/npm/cli/blob/v11.21.3/workspaces/config/lib/definitions/definitions.js).
This is a CI/test change with no visual surface changes.

```mermaid
flowchart LR
    W[Workflow npm install] --> A{Release at least one day old?}
    A -- yes --> I[Install with scripts disabled]
    A -- no --> O{Older in-range release?}
    O -- yes --> I
    O -- no --> F[Install fails]
```

Issue provenance: #944 — CI installs of pa11y-ci and markdownlint-cli2 resolve
transitive npm packages with no lockfile or age gate; #970 — Pinned tarpaulin
0.35.4 fails to parse coverage from Rust 1.99.1.

## Test Plan

- [x] Added `tests/integration/npm_release_age_test.ts`: one test, six scenarios
  across the actual local/global workflow commands. Observed red separately
  with each base command, then green with branch commands under npm 11.21.3
  and 12.2.3. No public package downloads occur during this test.
- [x] Added `tests/npm_release_age_workflow_test.ts`: seven tests covering gated
  acceptance, missing/zero/empty/duplicate/commented flags, exclusions,
  overrides, wrapped/nested commands, look-alikes and setup ordering. Corpus:
  all 13 base workflows, each original ungated install isolated, and head.
  Each base install is reported; head is clean. Zero observed false negatives
  or false positives. Markdown archives and test source are not YAML inputs.
- [x] Targeted workflow run: **44 passed**, including existing
  `tests/a11y_workflow_test.ts`, `tests/markdown_lint_workflow_test.ts` and
  `tests/node_version_pin_workflow_test.ts`. Granted execution permission for
  the real Markdown linter, so that check ran. No existing base test or
  assertion was removed or weakened. No second npm-workflow age validator found.
- [x] Targeted Deno formatting, lint and type checks passed for both new test
  files. `timeout 1080 ./quality.sh < /dev/null` exited **0**, including
  **1,777 Deno tests**. The optional coverage stage failed with
  `consistency check for reading counts failed` / `parser failure: Nom(Satisfy)`;
  the gate explicitly continues. This separate pre-existing defect is tracked
  by [#970](https://github.com/stSoftwareAU/GRQ-validation/issues/970).
- [x] Documented commands: at the previous head, the old `tests/` command failed
  nine tests: this integration test for missing network access and eight in
  `tests/bump_quarantine_gate_test.ts` for missing `--allow-env`. The corrected
  suite command passes all **1,777** tests, and the separate integration command
  passes under npm 12.2.3.

Security check: no new dependency, secret access or privileged operation;
fixture subprocesses use empty configuration, isolated temporary directories
and positional shell arguments. Staged paths were inspected.

## Merge verification

Hosted CI and code review remain pending. No push was assigned. Exact Node
26.15.1 execution was not checked: its archive download returned HTTP 403;
the bundled npm was verified from source and exercised separately. Optional
coverage generation failed as recorded above. Remaining risk: releases older
than 24 hours can still be malicious. Other local checks skipped: none.
