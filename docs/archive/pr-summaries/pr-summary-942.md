## Summary

Age external GitHub Action bumps using a published immutable release whose tag
resolves to the pinned SHA, rather than publisher-controlled commit dates.
Parse Action references as YAML, retaining sub-paths' repository identity and
multiple pins per repository. Closes #942.

The Cargo exemption preserved by this historical change was subsequently
removed by #945. Sourced Cargo crates now require age evidence regardless of
their names; internal `stSoftwareAU/*` Actions retain their owner exemption.

## Spec

### Intent and Rationale

- The timestamp owner is `fetchActionPublishedAt`, called by
  `resolvePublishTimes` and evaluated through `evaluateBumps`. GitHub release
  `published_at` supplies age; commit dates and release `created_at` do not.
- README, SECURITY, helper/workflow comments and Dependabot comments describe
  the evidence requirement. The earlier delivery summary records that its
  commit-date approach has been superseded.

### Essential Design Decisions

- Require `immutable: true`, `draft: false`, a valid publication timestamp and
  an exact tag-to-commit match. Peel annotated tags, paginate release listings,
  and block unavailable or malformed evidence without a timestamp fallback.
  Lookup work is capped at 100 pages and 20 tag-object hops per release;
  requests have a 15-second timeout and reject redirects.
- Actions without qualifying releases, including release-less toolchain
  Actions, receive a blocking `unknown` verdict. Waiting cannot establish
  their age. Internal dependencies retain their exemption; Cargo handling is
  unchanged. This intentionally limits compatibility with mutable publishers.
- `parseUses` retains a set of refs per case-normalised repository. It reads
  job-level reusable workflows, workflow steps and composite steps, ignores
  local/Docker references, and throws on malformed structures or remote refs.
  Existing pins remain excluded by `diffUses` on both normalised snapshots.
- Workflow YAML changes are comments only; the existing workflow validator
  still verifies invocation, permissions and the 24-hour window. No workflow
  flag, trigger, permission or step changed.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@c250402f9b54 — since 2026-12-25T15:15:34Z (issue opened) — 1 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `commit.author.date` is named without a directory and is not a file at the root of main, so it was not checked; `commit.committer.date` is named without a directory and is not a file at the root of main, so it was not checked; `crates.io` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. API inspection of commit `7b6a0a1f3bd6`
  and PR #951 found only unrelated Semgrep secret-documentation changes.
  The current `INTENT.md` API read returned 404; its commit-path query returned
  no commits. The three incomplete entries are fields/a hostname, not tracked
  root files, confirmed with `git ls-tree origin/main`.
- Compatibility spot-check on 2026-12-28: `gh api` read the latest release from
  each of the 15 Action repositories referenced by workflows. Ten reported
  `immutable: false`, including checkout, setup-deno and rust-toolchain; five
  reported true. These are latest-release observations, not verification of
  every existing pin. Unchanged pins do not require evidence lookup.
- Graft tools were not exposed. Inspection used files and `gh`; no delegation
  or independent reviewer verdict is claimed.

## Evidence

- #942: 🟡 Quarantine gate ages GitHub Actions by a committer date the publisher controls (helpers/bump_quarantine_gate.ts:273).
- Security regression identifier:
  `tests/bump_quarantine_gate_test.ts::resolvePublishTimes quarantines a fresh immutable release despite old commit dates`.
  Against unchanged base production code, the deterministic resolver/evaluation
  test failed: actual `ok`, expected `quarantined`. After the fix the same test
  passed with age 1 hour and the release's `published_at`.
- The original trigger is closed with no equivalent timestamp fallback:
  `fetchActionPublishedAt` no longer requests commit metadata or reads commit
  dates. An old commit date cannot clear the gate; evidence must bind an
  immutable published release to the exact SHA, and unresolved evidence blocks.
- HTTP fixtures use the documented GitHub
  [release](https://docs.github.com/en/rest/releases/releases),
  [reference](https://docs.github.com/en/rest/git/refs) and
  [annotated-tag](https://docs.github.com/en/rest/git/tags) response fields.
  Backend/CI change; no visual surface changed.

```mermaid
flowchart LR
    B[External Action bump] --> R[Published immutable release]
    R --> T[Resolve tag and peel annotated objects]
    T --> S{Exact pinned SHA?}
    S -- yes --> A{Publication age at least 24h?}
    A -- yes --> P[Pass]
    A -- no --> Q[Quarantined]
    S -- no --> U[Unverifiable - block]
    R -- missing or invalid --> U
```

## Test Plan

- [x] Added resolver/evaluation tests in `tests/bump_quarantine_gate_test.ts`:
  fresh backdated-commit regression; old and exactly-24-hour acceptance;
  missing, mutable, draft and malformed releases; mismatched/moved targets;
  pagination and annotated tags; cyclic/malformed tag objects; HTTP, JSON and
  network failures at each request stage; release-less Actions; input rejection;
  and Cargo/internal-dependency preservation. Tests use deterministic HTTP
  responses and real production resolution/evaluation functions.
- [x] Added YAML discovery cases in the same file for sub-paths, repeated
  repositories, quoted/folded/literal/multiline scalars, comment blocks, named
  steps, aliases, reusable workflows, composite Actions, unchanged references,
  local/Docker references and malformed input. Look-alikes in comments, `run`
  strings and `with` inputs do not become bumps. Long invalid inputs exercise
  the added patterns without wall-clock assertions.
- [x] Existing tests retain their behaviour assertions. Two `parseUses` expected
  values now use sets to reflect the required multiple-ref API; both exact pins
  and the repository count remain asserted. `diffUses` still proves added,
  re-pinned and unchanged references. No production caller besides `diffUses`
  consumes `parseUses`; no twinned rule was found.
- [x] Corpus run: all 13 tracked workflow YAML files at `origin/main` and head
  parsed, with 39 distinct repository/ref pairs counted per file. Inspection
  against their `uses` entries found zero false positives and zero false
  negatives; comparing base/head yielded no unexpected bumps. Markdown archives
  and TypeScript test files are not workflow YAML inputs.
- [x] `deno test --allow-read --allow-env tests/bump_quarantine_gate_test.ts tests/bump_quarantine_gate_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts tests/security_md_quarantine_override_test.ts`
  passed again after the verifier fixes with stdin from `/dev/null`: 52 tests.
  Focused format, lint and type checks passed.
- [x] `verifier-floor-scan`: removed the fetch-call counter and assertions on
  request origin and exact request URL from the added HTTP fixtures. Tests
  assert caller-observable outcomes: invalid repositories and non-SHA pins
  return null evidence, resolve to null timestamps, and receive the blocking
  `unknown` verdict with the immutable-release evidence reason. The Cargo test
  retains its resolved timestamp and Cargo/internal-dependency verdicts.
  No request recorder assertions remain in the added tests.
- [x] Before this test-only verifier fix, `timeout 900 ./quality.sh < /dev/null`
  exited 0, including Rust checks,
  tests, coverage and release build, plus the full Deno suite, formatting,
  lint and type checks. No budget restriction file was present. The gate's
  automatic Cargo updates were restored afterwards; no Rust source changed.
- [x] Documentation sweep covered commit-date, publish-time and quarantine
  claims in README, SECURITY, helper/workflow/Dependabot comments and archived
  summaries. The remaining historical commit-date description is explicitly
  marked superseded.
- [x] Security check: fixed GitHub API origin, encoded tag names, validated
  SHA/response fields, bounded requests; no new dependency, credential exposure,
  privileged operation or authentication change. Staged paths were inspected.

## Deno regression avoided

Used the existing `@std/yaml` dependency and native Deno tests/tooling.

## Merge verification

Hosted CI and PR review remain unverified. No push was assigned to this pass.
Remaining risk: mutable-only publishers cannot satisfy the new evidence rule;
existing pins were not exhaustively checked against historical releases.
Other local checks skipped: none.
