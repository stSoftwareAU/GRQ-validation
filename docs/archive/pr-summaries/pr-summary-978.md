## Summary

Added explicit `stSoftwareAU/GRQ-validation` Codecov targets to the Rust and
Deno workflows and made Deno upload errors fail its quality job except on
Dependabot runs. Added parsed workflow regression checks and credential setup
and verification instructions.
Credential ownership and hosted report processing remain unverified.

Part of #978

## Spec

### Intent and Rationale

- Accepted uploads can still belong to the wrong project. Explicit targeting
  and visible upload errors improve the workflow, but do not prove that the
  existing token authorises this repository.

### Essential Design Decisions

- Retained the existing `CODECOV_TOKEN` reference pending authorised credential
  verification. No secret was read or replaced. A slug alone is not a fix for a
  different repository's token.
- Prefer this repository's upload token. An organisation global token requires
  confirmed repository coverage and account eligibility; the pinned action
  describes organisation-token slug support as applicable to some Enterprise users.
- Preserved action pins, report paths, Rust's Dependabot exception, the shared
  coverage generator and installer, and the independent coverage job from
  PRs #977 and #984. Deno now uses the same Dependabot-only exception as Rust;
  other actors still fail the job on upload errors.

### Undiscoverable Facts

- Intent revalidation: unverified — reviewed main@d338f311c3b8 — since 2026-12-30T14:57:01Z (issue opened) — NOT verified: `ci.yml` is named without a directory and is not a file at the root of main, so it was not checked; `deno-quality.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Repeated the commits API queries with the full
  workflow paths and `INTENT.md`. Deno had no subsequent changes; Rust commits
  `6090810cbaa48c30b6a7a1089f9e2634571e4107` (#977) and
  `7ff524714470200d384b039510e1a69721c41604` (#984) do not fix targeting or
  contradict this change. Read their workflow patches and PRs. Current
  `INTENT.md` returned HTTP 404.
- GitHub reports push access but `admin: false`. Repository secret metadata
  listed no secrets; organisation secret metadata returned HTTP 403:
  `You must be an org admin or have the actions secrets fine-grained permission.`
  This does not establish the source or ownership of `CODECOV_TOKEN`.
- No authenticated Codecov account access was available. The Codecov repository
  API request failed with `CONNECT tunnel failed, response 403`. Fetching the
  historical Deno job log also failed with `Forbidden`; its signed URL is omitted.
- Retry access checks again returned zero repository Actions secrets and HTTP
  403 for organisation secret metadata. No Codecov-related environment variable
  was available, and the plugin directory search returned no Codecov integration.
  These checks cannot identify the existing credential or provide a verified
  replacement. Push and pull-request run queries for summary commit `331bac6`
  and implementation commit `8ed4ed6` all returned no runs; there is no
  subsequent upload log to inspect in this session.

## Evidence

- #978: Codecov uploads report results under stservice/stservice instead of
  stSoftwareAU/GRQ-validation.
- Read the [pinned action manifest](https://github.com/codecov/codecov-action/blob/84b928902c8a96b3233d9019a0c1384c2a593d32/action.yml)
  and upload wrapper: `slug` reaches the CLI, and `fail_ci_if_error` controls
  failure propagation. [Codecov's token documentation](https://docs.codecov.com/docs/codecov-tokens)
  distinguishes repository and global upload tokens. Neither source proves
  this account's token type or eligibility.
- The branch includes automatic app and package version increments in commit
  `8446d0d`: `Cargo.toml`/`Cargo.lock`, dashboard version metadata and script
  URLs in `docs/index.html` and `docs/trend.html`, service-worker registration
  in `docs/sw-register.js`, and cache identity in `docs/sw.js`. Shared Codecov
  target enforcement lives in
  `tests/workflow_assertions.ts::assertCodecovRepository`, called by the Rust
  and Deno upload validators. README documents the outstanding account actions
  and exact `gh` commands for secret setup and run/job inspection.

```mermaid
flowchart LR
    R[Rust XML] --> U[Token and explicit repository slug]
    D[Deno LCOV] --> U
    U --> E[Upload errors block CI except on Dependabot runs]
    E --> V[External verification of results URLs and processed reports]
```

## Acceptance Criteria

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **missing** — Confirm in Codecov which project the token belongs to. — reviewer: missing — reason:
  external: an authorised Codecov account administrator must verify the upload
  credential's project or organisation scope; this run lacks that account access.
- **partial** — Then set `CODECOV_TOKEN` for this repository to the GRQ-validation
  upload token, or use an organisation token together with the action's
  `slug: stSoftwareAU/GRQ-validation` input in both `deno-quality.yml` and `ci.yml`.
  — evidence: `.github/workflows/ci.yml:229`, `.github/workflows/deno-quality.yml:73`
  and parsed-workflow regression tests — reviewer: partial — reason:
  external: a repository or organisation administrator must install or
  confirm the eligible credential using the README runbook. Both workflow slugs
  are delivered; credential verification and replacement are not.
- **missing** — Check that the results URL in the next job log names
  `stSoftwareAU/GRQ-validation`. — reviewer: missing — reason: external: no
  subsequent hosted upload log for this revision is available. After publication,
  inspect the upload results URLs and record the revision and run/job IDs.
  Confirming processed Rust/Deno reports is useful further validation.

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

- **clean** — The Standards reviewer checked changed workflows, parsed-YAML
  assertions, regression tests and documentation against CONTRIBUTING.md and
  existing repository conventions. Action pins, secret references, permissions
  and Rust's Dependabot exception are preserved. No CODING-STANDARDS.md exists
  in this repository or its applicable parent directories. This review does not
  establish Codecov credential ownership or hosted upload results.

## Test Plan

- [x] `tests/ci_workflow_test.ts::coverage runs independently of the release build`
  and the existing layout regression initially failed with
  `coverage: Codecov slug must target stSoftwareAU/GRQ-validation` against the
  unchanged base workflow. The Deno live-workflow check failed for its missing
  slug. After adding slugs alone, Deno still failed with
  `Deno Codecov errors must fail the action` (`false` versus `true`). Setting
  `fail_ci_if_error: true` made the same checks pass. This reproduces the
  configuration defects, not the remote wrong-project upload.
- [x] `tests/ci_workflow_test.ts::Codecov upload validator accepts YAML layouts and rejects broken upload contracts`
  retains every existing assertion, adds slug refusals, and supplies the new
  required slug in its valid fixture. No existing behaviour assertion was
  removed. Rust report, authentication and Dependabot protections remain covered.
- [x] `tests/ci_workflow_test.ts::Codecov repository validator accepts equivalent YAML and ignores look-alikes`
  covers flow/block mappings, folded/literal scalars, an anchor, comment blocks
  and renamed steps. Rejects missing/wrong/empty/null targets, an additional
  wrongly targeted upload, missing jobs and uploads. Ignores other action owners,
  action-name suffixes, block commands and uploads outside the selected job.
- [x] `tests/deno_quality_workflow_test.ts::Deno coverage targets GRQ-validation and surfaces upload errors`
  checks the real workflow. `Deno Codecov validator rejects wrong targets and suppressed failures`
  accepts the Dependabot-scoped exception and rejects missing, true, false,
  unconditional, negated and other-actor settings. It retains wrong/missing
  target, report, token, action-failure and missing-upload checks. The old
  acceptance of explicit `continue-on-error: false` is intentionally replaced
  with a rejection: upload errors must remain non-blocking for Dependabot.
- [x] PR #987 review regression: with the updated validator and fixtures against
  the unchanged reviewed workflow, the live-workflow test failed with
  `only Dependabot upload errors may be non-blocking` (actual `undefined`);
  the other 15 Deno workflow tests passed. Adding the exception made it pass.
  This red run was against the reviewed PR head, not the base branch.
- [x] Corpus run: `assertCodecovRepository` rejected both base workflows' missing
  slugs and accepted both head workflows. Two true base violations; zero observed
  false positives or false negatives. The fixture tables above also passed.
  Markdown archives are outside this parsed-workflow validator's input scope.
- [x] `deno test --allow-read tests/ci_workflow_test.ts tests/deno_quality_workflow_test.ts tests/workflow_assertions_test.ts < /dev/null`:
  **87 passed, zero failed** after the PR #987 review fix. Local tests do not
  prove remote token scope.
  All named test paths were checked with `git ls-files` from the repository root.
- [x] Original implementation validation: Deno format check, lint and type
  checks on the three edited TypeScript files passed.
  `actionlint .github/workflows/ci.yml .github/workflows/deno-quality.yml`
  and `git diff --check` passed. Scoped Markdown lint on README and this summary
  passed (two files, zero issues).
- [x] Original implementation validation (before the PR #987 review fix): with
  no budget restriction file present,
  `timeout 900 ./quality.sh < /dev/null` passed with exit 0, including Rust
  checks/tests, hermetic integration checks, fresh coverage generation, release
  build and Deno checks. The Codecov credentials were not used by local validation.
- [x] PR #987 review validation: Deno format, lint and type checks on
  `tests/deno_quality_workflow_test.ts`, actionlint on both workflows and
  `git diff --check` passed. `markdownlint-cli2 --no-globs README.md
  docs/archive/pr-summaries/pr-summary-978.md` passed (two files, zero issues).
  The default Markdown command also scanned worker-generated `.git/graft`
  files and reported MD037 errors there; repository configuration was unchanged.
- [x] PR #987 review validation: `timeout 1200 ./quality.sh < /dev/null`
  passed with exit 0, including Rust tests, hermetic integration checks,
  coverage generation, release build and Deno checks. No gate budget restriction
  file was present when it started.
- [x] Description correction validation: compared the complete PR diff with
  automatic increment commit `8446d0d` and corrected the Evidence paragraph
  above. The focused command
  `deno test --allow-read tests/ci_workflow_test.ts tests/deno_quality_workflow_test.ts tests/workflow_assertions_test.ts tests/script_version_busting_test.ts tests/sw_precache_list_test.ts < /dev/null`
  passed: **95 passed, zero failed**. `timeout 1200 ./quality.sh < /dev/null`
  passed with exit 0 after the correction. `git diff --check` passed.
- Documentation sweep read the README coverage/CI section and CONTRIBUTING's
  coverage section. The PR #987 review fix also checked both upload validators
  and workflow steps, searched Codecov/error-policy wording across source and
  docs, and updated README’s Codecov coverage uploads section and this summary.
  Remaining Codecov references in the archive describe earlier
  deliveries. The new shared assertion has both intended callers; no second
  copy of the repository-target rule was found. Security check: staged paths
  inspected; no new credential scope, dependencies or secret handling code.
- Original implementation tooling limitation: Graft lookup returned no matches;
  `graft check` reported
  `NO GRAPH`. Used direct file reads; repository quality validation passed.

## Deno regression avoided

Used the existing native Deno YAML parser, tests, formatter, linter and type checker.

## Merge verification

GitHub CI on the published revision remains pending. Not performed: credential
ownership verification or replacement, hosted uploads and confirmation of both
processed reports, or push/PR creation (owned by the completion phase). Remaining
risk: the existing token may still authorise `stservice/stservice`; explicit
slugs and a green local gate do not establish correct remote storage.
