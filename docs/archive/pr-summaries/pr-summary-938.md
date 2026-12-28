## Summary

ShellCheck push runs now require a `milestone/**` branch and a changed `.sh`
file or `.github/workflows/shellcheck.yml`. PR path filtering remains absent,
with existing PR events, branch coverage, draft handling and concurrency retained.
The job explicitly declares its existing read-only contents permission.

Closes #938.

## Spec

### Intent and Rationale

- Avoid ShellCheck runs for data-only milestone pushes using native trigger
  filters, without introducing a change-detection job.

### Essential Design Decisions

- The issue proposes `branches: [main, master, "milestone/**"]`. This run's
  mandatory `workflow-triggers` standard prohibits test/lint/scan workflows on
  default-branch pushes. Retain milestone pushes and remove `main` and `master`
  from the push filter; PR checks provide the default-branch gate.
- `**.sh` includes root and nested paths. Extensionless scripts do not trigger
  push runs; PR scanning retains its existing scope.
- Keep the shared matcher in `tests/workflow_assertions.ts` unchanged and reuse
  its documented wildcard semantics. No twinned trigger-policy owner was found.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@74f2dfd0561c — since 2026-12-25T09:02:38Z (issue opened) — 0 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: actionable. The supplied record lists no overlapping commits;
  this checkout has no `INTENT.md`.
- The new regression failed against the unchanged workflow: data-only milestone
  pushes matched, and the branch-policy validator found `main` and `master`.

## Evidence

- #938: 🟡 Skip ShellCheck on pushes that change no shell script (`.github/workflows/shellcheck.yml`).
- Workflow-only change; no visual surface changed. Parsed workflow tests and
  Actionlint verify the configuration.
- Filter semantics checked against GitHub's
  [filter-pattern cheat sheet](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#filter-pattern-cheat-sheet):
  `**` includes `/`, while `*` does not. Branch and path filters must both match.

```mermaid
flowchart TD
    E[Event] --> PR[Existing pull_request events and branches]
    PR --> D{Non-draft?}
    D -->|yes| S[ShellCheck]
    D -->|no| K[Skip job]
    E --> P{Push to milestone branch?}
    P -->|no| N[No push run]
    P -->|yes| F{Changed .sh or shellcheck.yml?}
    F -->|yes| S
    F -->|no| N
```

## Test Plan

- Added three tests to `tests/shellcheck_workflow_test.ts`:
  `ShellCheck trigger policy validates the committed workflow`,
  `ShellCheck permitted pushes require a shell or workflow change`, and
  `ShellCheck trigger validator accepts YAML layouts and rejects policy regressions`.
  They cover root/nested scripts, workflow edits, mixed changes, data/docs-only
  changes, extensionless and suffix look-alikes, milestone/default branches,
  flow/block YAML and PR path-filter refusals.
- Existing assertions and test declarations remain. The read-only permission
  test additionally checks the job's explicit permission declaration.
- TDD: 8 passed, 2 failed before the YAML change; final targeted command
  `deno test --allow-read tests/shellcheck_workflow_test.ts tests/workflow_assertions_test.ts`
  passed: 49 tests, zero failures.
- Validator corpus is the single policed workflow, `shellcheck.yml`: base
  rejected as expected; head accepted. Zero observed false positives or false
  negatives. The YAML fixtures exercise accepted layouts and rejected policy
  variants; Markdown archives are outside this validator's scope.
- `deno fmt --check`, `deno lint` and `deno check` on the changed test passed;
  `actionlint .github/workflows/shellcheck.yml` and `git diff --check` passed.
- `timeout 600 ./quality.sh < /dev/null` passed, including Rust and Deno checks.
  The gate ran `cargo update`; its incidental `Cargo.lock` edits were restored
  before committing. Targeted Deno checks passed again afterwards.

## Merge verification

- Hosted GitHub Actions execution and independent PR review remain pending.

## Not checked and remaining risk

- No live push event or weekly savings measurement was performed. No push was
  made in this pass. Extensionless script edits do not trigger a push run.
