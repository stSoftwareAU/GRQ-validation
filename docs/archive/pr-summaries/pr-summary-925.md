## Summary

Bound `ci.yml`'s `deploy-pages` job to the existing `production` Environment so
its main-only deployment policy governs Pages publication. Added parsed-YAML
regression coverage and updated the deployment guide. Closes #925.

## Spec

### Intent and Rationale

- The job lacked an Environment binding, bypassing the existing deployment
  branch policy. A single job setting connects it to that policy.
- Keep the main/docs-change guard, dependencies, permissions, action pins,
  checkout protection, artifact cleanup and deployment retry intact.

### Essential Design Decisions

- Pages remains published from `main` when `check-changes` reports docs changes;
  this workflow has no tag publication or external cloud/registry authentication.
- `assertJobEnvironment` owns the binding assertion. It accepts scalar and
  mapping syntax and refuses missing, incorrect or dynamic Environment names.
- The issue has no acceptance-criteria heading; no reviewer agents were used.
  Post-deployment observations remain outside this code-only issue.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@1df7d8fb3bef — since 2026-12-21T06:30:10Z (issue opened) — 0 overlapping, 0 cited by an owner, 0 delivered by this issue
  Classification: **actionable**. No `INTENT.md` exists at the reviewed head.
- GitHub API reads confirmed `production` permits branch `main`, has no reviewer
  or wait-timer rule, and Pages uses the Actions workflow build type.
- The local quality gate ran `cargo update`; its generated lockfile changes were
  restored to the base version. The final issue diff does not carry that update.

## Evidence

- #925: Bind deployment jobs to the default-branch-only production Environment.
- stSoftwareAU/VibeCoder#6003: Verify and apply default-branch-only deployment
  Environments after #5860. It was closed when read; this run adds no deployment
  observations or manual approval requirement.
- The pinned [Pages action documentation](https://github.com/actions/deploy-pages/blob/368f82528645a54fb793d4d04e342629a3f51346/README.md#security-considerations)
  permits a custom Environment name. Its
  [entry point](https://github.com/actions/deploy-pages/blob/368f82528645a54fb793d4d04e342629a3f51346/src/index.js)
  requests an OIDC token and its
  [API client](https://github.com/actions/deploy-pages/blob/368f82528645a54fb793d4d04e342629a3f51346/src/internal/api-client.js)
  forwards it to GitHub Pages. No external trust prerequisite was identified.
- [GitHub's OIDC reference](https://docs.github.com/en/actions/reference/security/oidc#filtering-for-a-specific-environment)
  documents the Environment-based subject. No token or secret values were read.
- Workflow/documentation change; no visual surface changed or screenshot needed.

```mermaid
flowchart LR
    M[Push to main] --> C[check-changes]
    C -->|docs changed| P[production Environment: main only]
    P --> A[Clean stale artifacts and upload docs]
    A --> D[Pages deployment with existing retry]
```

## Test Plan

- `tests/ci_workflow_test.ts::deploy-pages binds to the production Environment`
  failed against the unchanged base workflow with
  `deploy-pages must bind to the production Environment`; passed after binding.
- Added `tests/ci_workflow_test.ts::deploy-pages retains the main push path with docs changes`
  to pin the main push trigger, absence of a tag trigger, dependency, docs guard
  and draft exclusion. This preservation test was green on the base workflow.
- Added three `assertJobEnvironment` tests in `tests/workflow_assertions_test.ts`:
  scalar/quoted/flow/multiline acceptance; absent, wrong, commented, nested,
  dynamic and invalid-value rejection; wrong-job rejection. Negative fixtures
  include accepted controls. No existing tests or assertions were removed.
- Binding-rule corpus: its complete input is `.github/workflows/ci.yml`.
  The base copy reported the missing binding; the head copy accepted production.
  False positives: 0; false negatives: 0. Markdown archives and test source are
  not inputs to this parsed-YAML rule. No second binding-rule copy was found.
- `deno test --allow-read tests/workflow_assertions_test.ts tests/ci_workflow_test.ts tests/pages_deploy_rerun_test.ts`
  passed: 65 tests, including existing permissions, checkout, artifact cleanup
  and retry regressions. Re-run after restoring the generated lockfile update.
- Targeted `deno fmt --check`, `deno lint`, `deno check` and
  `actionlint .github/workflows/ci.yml` passed.
- `timeout 600 ./quality.sh < /dev/null` passed, including Rust lint/type/tests,
  hermetic integration tests, coverage (78.82%), release build, Deno tests,
  formatting, lint and type checks.
- Markdownlint passed; `git diff --check` passed. The docs sweep updated the
  deployment guide's obsolete deployment-workflow description and pipeline.
- Security review: no new input boundary, credential scope, dependency, external
  endpoint or application authorisation path; existing job permissions remain.

## Deno regression avoided

Used the existing Deno YAML parser and test helpers; added no Node tooling.

## Merge verification

CI and routine code review are pending the worker's PR process.

Skipped/not checked: live deployment success/refusal observations belong to
stSoftwareAU/VibeCoder#6003. Remaining risk: GitHub runtime enforcement was not
exercised locally.
