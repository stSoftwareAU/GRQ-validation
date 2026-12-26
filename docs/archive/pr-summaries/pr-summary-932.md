## Summary

Disable credential persistence for the Deno Outdated job's checkout. The PR
creation step already supplies its own token. Add YAML-based regression checks
and document the setting in the README and test documentation. Closes #932.

## Spec

### Intent and Rationale

- Avoid leaving an unnecessary checkout credential available to later steps in
  the dependency-update job.

### Essential Design Decisions

- Require explicit boolean `false` on the `outdated` job's checkout; preserve
  the existing action pins, dependency quarantine and PR creation settings.
- Reuse `loadWorkflow` and `workflowSteps` from `tests/workflow_assertions.ts`.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@c175e98c1afc — since 2026-12-25T08:47:39Z (issue opened) — 0 overlapping, 0 cited by an owner, 0 delivered by this issue
  — classification: actionable. No local `INTENT.md` exists.
- The quality gate updated `Cargo.lock` as part of its existing `cargo update`
  stage. Those incidental updates were restored; targeted Deno checks passed
  again afterwards.

## Evidence

- #932: 🟠 A checkout step persists credentials (`.github/workflows/deno-outdated.yml`).
- `tests/deno_outdated_workflow_test.ts::Deno Outdated checkout disables credential persistence`
  failed against the unchanged base workflow (`undefined` versus `false`) and
  passed after the setting was added.
- Workflow configuration change; no visual surface changed. GitHub Actions was
  validated locally through parsed YAML tests and actionlint.

```mermaid
flowchart LR
    A[Checkout with persist-credentials false] --> B[Deno dependency update]
    B --> C[Create PR using its explicit token]
```

## Test Plan

- [x] Add the real-workflow regression and fixture checks in
  `tests/deno_outdated_workflow_test.ts`. Accept explicit `false`; reject omitted
  inputs, empty inputs and `true`. Check flow mappings, multi-line comments,
  named steps, unrelated actions and missing checkouts.
- [x] Observe the regression fail before changing the workflow. Corpus scope:
  `.github/workflows/deno-outdated.yml`, job `outdated`; base reported the missing
  setting, head accepted it. False positives: 0; false negatives: 0. Markdown
  archives and source files are outside this YAML check's input scope.
- [x] Preserve all existing test assertions; no obsolete behaviour or removed
  protection. No shared credential rule was changed.
- [x] `deno test --allow-read tests/deno_outdated_workflow_test.ts tests/workflow_assertions_test.ts`
  — passed, 50 tests (11 workflow and 39 shared-helper tests).
- [x] `deno fmt --check tests/deno_outdated_workflow_test.ts`,
  `deno lint tests/deno_outdated_workflow_test.ts` and
  `deno check tests/deno_outdated_workflow_test.ts` — passed.
- [x] `actionlint .github/workflows/deno-outdated.yml` — passed.
- [x] Read the run budget, then run `timeout 300 ./quality.sh < /dev/null` —
  passed, exit 0. The gate ran with its automatic Cargo updates before their
  restoration.

## Remaining Checks and Risk

Live GitHub Actions execution and PR creation were not performed in this
executor phase. The full gate was not repeated after restoring its incidental
Cargo updates; targeted Deno checks were repeated and passed. Pushing and PR
creation belong to the completion phase.
