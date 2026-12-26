## Summary

Removed the AppSec token binding from the explicit `semgrep ci --config
p/default` scan, preventing the incompatible token/config combination. Updated
the workflow header, consumed-secret documentation and historical delivery
notes. Closes #933.

## Spec

### Intent and Rationale

- Keep the existing explicit `p/default` scan and remove its token binding.
  The workflow has no token-specific environment gate or reusable-workflow
  secret declaration to remove.

### Essential Design Decisions

- The regression assertion uses the existing YAML parser, `workflowSteps` and
  `invokesTool` helpers. It requires the default scan and refuses token bindings
  at workflow, Semgrep job and that job's step scopes, including empty bindings.
- Historical summaries retain their delivery evidence with a note that the token
  behaviour has been superseded.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@bc10b4cbf9f3 — since 2026-12-25T08:47:40Z (issue opened) — 0 overlapping, 0 cited by an owner, 0 delivered by this issue
- Classification: **actionable**. No overlapping changes were listed; this
  checkout has no tracked `INTENT.md`.
- The full gate updates Cargo dependencies before checking them. Its generated
  `Cargo.lock` changes were discarded; the focused tests passed again afterwards.

## Evidence

- #933: 🟠 Semgrep passes SEMGREP_APP_TOKEN with `--config` (`.github/workflows/semgrep.yml`).
- CI configuration change; no visual surface changed.
- The new `tests/semgrep_workflow_test.ts` test, “Semgrep workflow runs the
  explicit default scan without a token”, failed against the unchanged workflow
  with `step 1 must not bind SEMGREP_APP_TOKEN for the explicit ruleset scan`.
  After removal it passes. This verifies configuration, not a hosted CLI run.

```mermaid
flowchart LR
    PR[Pull request] --> Checkout[Checkout repository]
    Checkout --> Scan[Explicit p/default scan without AppSec token]
    Scan --> Result[Semgrep check result]
```

## Test Plan

- [x] Added three tests in `tests/semgrep_workflow_test.ts`: the live-workflow
  regression; token-free and forbidden-scope cases for scalar, multiline and
  continued commands; and refusals for absent jobs or missing default scans.
  Negative cases assert specific errors and include accepted controls.
- [x] Existing assertions remain intact; `tests/codeowners_test.ts` changes only
  its consumed-secret comment. Shared helpers remain unchanged; no second copy
  of the new assertion was found.
- [x] Policed corpus: `.github/workflows/semgrep.yml`. Base run: one expected
  token-scope rejection at the binding removed by this fix. Head run: accepted.
  Manual comparison: zero false positives and zero false negatives. Markdown
  archives and TypeScript source are outside this YAML assertion's input set.
- [x] `deno test --allow-read tests/semgrep_workflow_test.ts tests/workflow_assertions_test.ts tests/codeowners_test.ts`: 58 passed, zero failed.
- [x] Targeted Deno format, lint and type checks passed; `actionlint .github/workflows/semgrep.yml` passed.
- [x] No budget restriction file was present before the full gate.
  `timeout 900 ./quality.sh < /dev/null` completed with exit 0, including Rust
  checks, tests, coverage, release build and Deno tests/format/lint/type checks.
- [x] Documentation sweep covered token, AppSec and Semgrep references, including
  removing the stale consumed-secret entry in `.github/CODEOWNERS`. Remaining
  token references are regression tests, issue evidence and explicitly historical
  delivery records.

## Merge verification

GitHub-hosted execution and routine PR review remain unverified. No push was
assigned to this pass. Remaining local checks skipped: none.
