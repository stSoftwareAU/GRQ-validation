## Summary

Added lockfile-keyed Deno dependency caching immediately after setup in the
quality and accessibility jobs, with shared configuration checks and updated
workflow documentation. Closes #940.

## Spec

### Intent and Rationale

- Reuse downloaded Deno dependencies across runs, using the existing CI cache
  action pin and an OS-scoped fallback when the lockfile changes.
- The weekly quality run can seed the default-branch cache. Download savings
  remain unmeasured; no timing improvement is claimed.

### Essential Design Decisions

- Both jobs set `DENO_DIR` to `${{ github.workspace }}/.deno-cache` and cache
  `${{ env.DENO_DIR }}` with `deno-${{ runner.os }}-${{ hashFiles('deno.lock') }}`
  and restore prefix `deno-${{ runner.os }}-`.
- Plan adjustment: job-level `${{ runner.temp }}/deno-cache` failed actionlint:
  `context "runner" is not allowed here`. `github.workspace` is legal in that
  context and keeps the cache directory explicit for the whole job.
- `version-bump.yml` remains uncached, preserving its token isolation. Weekly
  scheduling, accessibility gating, permissions and existing action pins remain
  unchanged. Stale or poisoned entries remain a cache risk.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@fac919bebb4a — since 2026-12-25T09:02:43Z (issue opened) — 2 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `ci.yml` is named without a directory and is not a file at the root of main, so it was not checked; `runner.os` is named without a directory and is not a file at the root of main, so it was not checked; `version-bump.yml` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Read commit patches and PRs through `gh`:
  74f2dfd0561c / #965 (annotations), bc10b4cbf9f3 / #948 (Codecov),
  ee1530e95423 / #967 (coverage split), 69d7cae438bd / #962 (check removal),
  e56b8a55b1e4 / #953 (Cargo caching), b296fcb7e9c6 / #952 (token isolation).
  Completed the omitted path queries for `.github/workflows/ci.yml` and
  `.github/workflows/version-bump.yml`. None conflicts with this issue.
  `runner.os` is an Actions context, not a file. Current `INTENT.md` returned
  API 404 and its commit query returned no changes.
- Resolved `actions/cache@v6.1.0` through `gh api` to
  `55cc8345863c7cc4c66a329aec7e433d2d1c52a9`, matching CI. The release was
  published 2026-06-26. Graft tools were unavailable in this session.
- `gh actions-lock` installation failed downloading `linux-arm64` with
  `Forbidden` (HTTP 403); the subsequent verify command failed because the
  extension executable was absent. Lockfile additions were populated directly
  from GitHub API metadata instead: tag/commit, owner ID 44036562, repository ID
  215566462, and `action.yml` confirming a Node action with no transitive uses.
  Official tool regeneration and online verification remain pending in CI.

## Evidence

Workflow configuration only; no visual surface changed. The parsed-workflow
checks establish cache configuration and ordering, rather than hosted cache
hits or download savings.

```mermaid
flowchart LR
    A[Set up Deno] --> B[Restore OS and lockfile cache]
    B --> C[Run Deno commands using DENO_DIR]
    C --> D[Successful job can save a missing cache entry]
```

- #940: 🟢 Cache Deno dependencies in the quality and accessibility workflows
  (`.github/workflows/`).
- Security: no secret scope or permission changes; existing checkout credential
  isolation is preserved. The new action uses the verified existing SHA.

## Test Plan

- [x] Added `quality caches Deno dependencies before running Deno` in
  `tests/deno_quality_workflow_test.ts` and the corresponding `pa11y` test in
  `tests/a11y_workflow_test.ts`. Against unchanged base workflows the run had
  69 passes and two failures, both reporting missing job `DENO_DIR`.
- [x] Added `Deno cache validator accepts YAML layouts and rejects broken cache contracts`
  in `tests/workflow_assertions_test.ts`. It covers missing jobs/setup/cache,
  absent or wrong job directories, path/key/prefix mismatches, conditional or
  misplaced caches, differing step overrides and Deno commands before restore.
  Positive controls cover flow mappings, multiline keys/commands, comment
  blocks, named steps and matching overrides. Existing assertions are retained;
  none were removed or weakened. Both workflows call the shared
  `assertDenoDependencyCache` owner in `tests/workflow_assertions.ts`.
- [x] Final targeted command: `deno test --allow-read tests/deno_quality_workflow_test.ts tests/a11y_workflow_test.ts tests/workflow_assertions_test.ts tests/actions_lock_test.ts`:
  **76 passed, 0 failed**, including offline lockfile consistency checks.
- [x] Targeted Deno formatting, lint and type checks on the four changed
  TypeScript files passed. `actionlint .github/workflows/deno-quality.yml .github/workflows/a11y.yml`
  passed. `timeout 1080 ./quality.sh < /dev/null` passed, including 1,749 Deno
  tests. Discarded its unrelated `cargo update` change, then
  `cargo test --locked --all-targets` passed on the original lockfile.

Validator corpus: the policed inputs are the two changed workflow jobs. Both
base copies fail the new cache contract and both head copies pass. Reviewed
fixture cases produced zero observed false positives or false negatives.
Archive Markdown and test source are not inputs to this YAML validator. No
second implementation of this cache rule was found. README workflow sections
were checked for stale descriptions.

## Deno regression avoided

Used the existing Deno YAML/assertion helpers and native Deno checks.

## Merge verification

Pending: hosted CI, routine code review and `gh actions-lock --verify` after
installing the extension. The existing actionlint CI job performs online
lockfile verification. Hosted cache restore/save behaviour can be inspected
with `gh run view <run-id> --log` after the workflows run.

Not performed: push (not assigned), official lockfile regeneration/online
verification, hosted cache execution or download measurement. Remaining risks:
stale or poisoned cache entries, cache eviction and unmeasured savings.
