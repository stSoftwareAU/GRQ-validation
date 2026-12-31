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
- During implementation, graft tools were unavailable and no qualifying hosted
  run was found for either changed commit. Accepted-upload verification remains
  pending; this merge pass did not inspect hosted job logs.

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
- On 2026-12-30, GitHub Actions API queries for both `push` and `pull_request`
  returned `workflow_runs: []` for the reviewed head
  `fe8436e7e07a8e0e4c0c75db94789154217afae3` and implementation commit
  `51b820ed13a5d74e4ec176e633f65efe92a01714`. The workflow accepts pushes only
  to `main` or `milestone/**`, so pushing this issue branch alone does not
  qualify. Those implementation-time queries found no coverage job log confirming an
  accepted upload. This merge pass did not repeat the hosted-run queries.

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

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **met** — Replace `file:` with `files: ./coverage/cobertura.xml`. — evidence:
  `.github/workflows/ci.yml:225` and `tests/ci_workflow_test.ts::coverage runs independently of the release build` — reviewer: met
- **met** — Add `token: ${{ secrets.CODECOV_TOKEN }}`. — evidence:
  `.github/workflows/ci.yml:226` and `tests/ci_workflow_test.ts::Codecov upload validator accepts YAML layouts and rejects broken upload contracts` — reviewer: met
- **met** — Surface ordinary-run upload failures. — evidence:
  `.github/workflows/ci.yml:229` and `tests/ci_workflow_test.ts::Codecov upload validator accepts YAML layouts and rejects broken upload contracts` — reviewer: met
- **met** — Keep the upload non-blocking for Dependabot-triggered runs. — evidence:
  `.github/workflows/ci.yml:231` and `tests/ci_workflow_test.ts::Codecov upload validator accepts YAML layouts and rejects broken upload contracts` — reviewer: met
- **missing** — Confirm in the job log that the upload is accepted. — reviewer: missing — reason:
  GitHub Actions returned no push or PR runs for the reviewed head
  `fe8436e7e07a8e0e4c0c75db94789154217afae3` or implementation commit
  `51b820ed13a5d74e4ec176e633f65efe92a01714`; no accepted-upload job log exists.

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

No `CODING-STANDARDS.md` exists in this repository. Review covered the available
`CONTRIBUTING.md`, README conventions and lint configuration.

- **violation** — Notable behaviour changes require an Unreleased changelog
  entry (`CONTRIBUTING.md:285`). — evidence: `CHANGELOG.md` — reason: fixed in this diff
- **clean** — The Standards reviewer rechecked the full diff after the changelog
  fix and found workflow inputs, SHA pins, token scope, Dependabot exception,
  parsed-YAML regression tests, README accuracy, summary, Australian spelling
  and formatting compliant with the available repository guidance.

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
- [x] Implementation pass: `deno test --allow-read tests/ci_workflow_test.ts < /dev/null`
  passed all 30 tests; `actionlint .github/workflows/ci.yml < /dev/null` passed.
- [x] Implementation pass: `markdownlint-cli2 CHANGELOG.md docs/archive/pr-summaries/pr-summary-950.md < /dev/null`
  passed across 351 files with zero issues; `git diff --check` passed.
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

## Merge resolution

- Merged the base branch while retaining the Codecov workflow, README,
  changelog and workflow-validator changes in this PR's diff.
- Reconciled the competing automated version bumps as Rust `0.1.77` and
  dashboard `1.1.156`. These give the combined change a fresh release identity
  and keep HTML script queries, service-worker registration and cache keys
  aligned, as required by the existing Version Bump workflow (#323, #818).
- Regenerated the workspace lock record with `cargo update --workspace`;
  external dependency records are unchanged. The initial offline attempt failed
  because the local crates.io index lacked `anyhow`; the online retry succeeded.
- Preserved the base branch's diagnostic-script removal and all its test changes.
  No tests or assertions were altered by the conflict resolution.
- Merge-pass tests and quality checks are left to the worker's required checks.

## Merge verification

- Pending: hosted CI and routine code review. Inspect the ordinary-run upload
  log for an accepted Rust report; inspect a Dependabot coverage job's upload
  outcome and job conclusion to confirm hosted failure tolerance.
- #970: Pinned tarpaulin 0.35.4 fails to parse coverage from Rust 1.99.1 — open
  and already tracks the observed local generation failure. This change exposes
  upload failures; it does not repair that separate tool compatibility problem.
- Not performed in this merge pass: tests, quality gate, commit, push, accepted
  hosted Codecov upload or a hosted Dependabot failure. The worker owns the
  checks, merge commit and push. Remaining risk: report generation or
  unavailable/invalid upload credentials can now make an ordinary coverage job
  fail visibly.
