## Summary

Fixed Rust Codecov uploads to use the supported report input and upload token.
Upload errors now fail the coverage job, with a Dependabot exception. Coverage
remains independent of the release build. Hosted upload verification is pending.

Part of #950

## Spec

### Intent and Rationale

- The unsupported `file` input, absent token and unconditional error tolerance
  prevented reliable uploads while leaving CI green. Use the pinned action's
  supported inputs and surface ordinary-run upload failures.

### Essential Design Decisions

- Pass `secrets.CODECOV_TOKEN` directly to the upload action, without exposing it
  to shell steps or job-wide environment variables.
- Set `fail_ci_if_error: true` and tolerate upload errors only when
  `github.actor == 'dependabot[bot]'`. Other secret-less runs receive no new
  exception.
- Preserve PR #967's separate coverage job and release dependencies on
  `check-changes` and `test`. Tool installation and report generation retain
  their existing non-blocking policy.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@58d91d57196c — since 2026-12-26T15:51:49Z (issue opened) — 8 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `coverage/cobertura.xml` is not a file at that path on main and no commit since the issue was opened touched it, so it was not checked; `deno-quality.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read the eight commit patches and their PRs:
  ee1530e95423/#967 (coverage split), 74f2dfd0561c/#965 (comments),
  69d7cae438bd/#962 (redundant check), e56b8a55b1e4/#953 (caches),
  b296fcb7e9c6/#952 (token isolation), bc10b4cbf9f3/#948 (Codecov pin),
  3d7a7d08cfa8/#971 (locked quality gate), c250402f9b54/#968 (Deno cache).
  None delivers this upload fix; the independent job architecture is preserved.
- Completed the omitted API history queries for `.github/workflows/deno-quality.yml`
  and `coverage/cobertura.xml`. The latter is generated, not committed.
  `INTENT.md` is absent locally and returned API 404; its history query was empty.
- Graft tools were unavailable. No hosted run exists for this branch; push and
  PR creation belong to the completion phase, so this pass cannot inspect the
  resulting upload log.

## Evidence

Workflow configuration only; no visual surface changed.

- #950: Rust coverage upload to Codecov fails without failing CI: no token and
  an unsupported `file` input (.github/workflows/ci.yml:161).
- Verified the existing v7.2.0 pin through the commit API. Its
  [action manifest](https://github.com/codecov/codecov-action/blob/84b928902c8a96b3233d9019a0c1384c2a593d32/action.yml)
  declares `files`, `token` and `fail_ci_if_error`, and no `file` input.
- [GitHub's Dependabot documentation](https://docs.github.com/en/code-security/reference/supply-chain-security/troubleshoot-dependabot/dependabot-on-actions)
  describes the Actions-secret restriction. The validator checks the actor
  expression as configuration; it does not emulate GitHub's expression engine.
- Security: the token is scoped to the existing pinned upload action. No new
  commands, dependencies, permission grants or persisted credentials were added.

```mermaid
flowchart LR
    report[Generated Rust XML] --> upload[Codecov upload with token]
    upload --> error{Upload error?}
    error -->|No| success[Coverage step succeeds]
    error -->|Yes| actor{Dependabot actor?}
    actor -->|Yes| tolerate[Continue despite upload error]
    actor -->|No| fail[Coverage job fails]
```

## Acceptance Criteria

- **missing** — Confirm in the job log that the upload is accepted. — reason:
  external: after the completion phase pushes this branch and creates the PR,
  GitHub Actions must execute the coverage job. Inspect the upload step with
  `gh run view <run-id> --repo stSoftwareAU/GRQ-validation --job <coverage-job-id> --log`
  and record Codecov's accepted-upload response.

## Test Plan

- [x] Extended `tests/ci_workflow_test.ts::coverage runs independently of the release build`
  through `assertCoverageUpload`, retaining dependency, eligibility, setup,
  cache, report-generation ordering and Rust-quality assertions.
- [x] Replaced obsolete assertions requiring unconditional upload tolerance,
  `fail_ci_if_error: false` and `file`. The issue explicitly requires
  "replace `file:` with `files: ./coverage/cobertura.xml`" and says to keep
  Dependabot uploads non-blocking. The replacement checks the generated path,
  absent unsupported input, direct token reference, action failure flag and
  actor-scoped exception. Existing serialisation and unsafe-setup checks remain.
- [x] Added `tests/ci_workflow_test.ts::Codecov upload validator accepts YAML layouts and rejects broken upload contracts`.
  Positive controls cover renamed steps, comment blocks, flow mappings, a folded
  expression and an unrelated job's upload. Negative cases cover absent/wrong
  report paths and tokens, the unsupported input, absent/false failure flags,
  unconditional tolerance/refusal, wrong/inverted actors and a missing uploader.
  Each case asserts its specific refusal against an accepted control.
- [x] Before the workflow fix, `deno test --allow-read tests/ci_workflow_test.ts`
  produced 28 passes and two failures: `Codecov files must select the generated report`.
  After the fix the same command passed all 30 tests. This reproduces the
  configuration defect, not Codecov's remote authentication response.
- [x] Targeted `deno fmt --check`, `deno lint` and `deno check` on
  `tests/ci_workflow_test.ts`, plus `actionlint .github/workflows/ci.yml`: passed.
  `markdownlint-cli2 README.md docs/archive/pr-summaries/pr-summary-950.md`:
  passed (351 files under the repository configuration, zero issues).
  `timeout 900 ./quality.sh < /dev/null`: passed. Its optional coverage stage
  failed with `consistency check for reading counts failed` and
  `parser failure: Nom(Satisfy)`; actual local report generation did not pass.
- Validator corpus: `.github/workflows/ci.yml` is the policed file. Base fails
  the new upload contract; head passes. Reviewed fixtures had zero observed false
  positives or false negatives. Archive Markdown and test source are not inputs
  to this YAML validator. No second implementation of the Rust upload rule was
  found; Deno upload policy is outside this issue's scope.

## Deno regression avoided

Used native Deno checks and the existing YAML workflow helpers.

## Merge verification

- Pending: hosted CI and routine code review. Inspect the ordinary-run upload
  log for an accepted Rust report; inspect a Dependabot coverage job's upload
  outcome and job conclusion to confirm hosted failure tolerance.
- #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1 — open
  and already tracks the observed local generation failure. This change exposes
  upload failures; it does not repair that separate tool compatibility problem.
- Not performed: push, PR creation, accepted hosted Codecov upload or a hosted
  Dependabot failure. Remaining risk: report generation or unavailable/invalid
  upload credentials can now make an ordinary coverage job fail visibly.
