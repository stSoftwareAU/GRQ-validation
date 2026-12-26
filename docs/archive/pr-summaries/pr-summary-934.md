## Summary

`version-bump.yml` checked out the PR head with the org-level `ACTIONS_PUSH` PAT
persisted, then ran scripts from that PR head. The job is now split in two:

- `bump` checks out with `persist-credentials: false`, references no secret,
  runs the PR-head scripts and uploads the change as a patch artefact.
- `push` holds the PAT and runs no PR-head code. It applies the patch to the git
  index only, refuses it if it changes a file outside the six in `BUMP_FILES`,
  then commits and pushes.

Closes #934

## Spec

### Intent and Rationale

- A PR that changed only `scripts/version-increment.sh` could read the persisted
  PAT and use it elsewhere in the organisation. The token and the PR-head code
  now run on separate runners.
- The patch comes from PR-head code, so `push` treats it as untrusted. It checks
  the exact staged paths, with `--no-renames` so a rename's origin is checked
  too, and fails with an error naming the first unexpected path.

### Essential Design Decisions

- `BUMP_FILES` (workflow-level `env`) is the single list of files. `bump` limits
  its patch to it and `push` enforces it.
- Both jobs now have `contents: read`. The push authenticates with the PAT, so
  the old `contents: write` was never needed.
- The empty-`ACTIONS_PUSH` guard moved to `push`, so it fails only when there is
  a bump to push. A Dependabot PR that needs no bump no longer fails on it.
- The GitHub App token was considered, as the issue asks, and not adopted. The
  split closes the reported path without it, and creating and installing an App
  needs an organisation owner. The remaining exposure is the one the issue
  names: someone who can push a branch here can still edit the workflow itself.
  Owner step, if wanted: create an App limited to this repository with
  `contents: write`, then swap the `push` checkout token.

### Undiscoverable Facts

- Intent revalidation: clear — reviewed main@7b6a0a1f3bd6 — since
  2026-12-25T08:50:23Z (issue opened) — 0 overlapping, 0 cited by an owner, 0
  delivered by this issue. Classification: **actionable**.
- `git push` is its own step because the fleet's git guard refuses pushes to
  non-GitHub remotes, so a test that ran it would fail on those hosts.
- The new pins were resolved in this run with `gh api`:
  `actions/upload-artifact@v7.0.2` and `actions/download-artifact@v8.0.2`, both
  published on 2026-10-07 and so outside the 24-hour quarantine.
- The `git fetch` before the Cargo bump was removed: `fetch-depth: 0` already
  fetches every branch, and the job holds no credential.

## Evidence

CI configuration, tests and docs only; there is no UI change.

```mermaid
flowchart LR
    subgraph bump["bump: no secret"]
        A[Checkout PR head] --> B[Run PR-head scripts] --> C[Patch of BUMP_FILES]
    end
    subgraph push["push: ACTIONS_PUSH"]
        D[Apply to index only] --> E{Only BUMP_FILES<br/>changed?}
        E -- yes --> F[Commit and push]
        E -- no --> G[Fail, nothing pushed]
    end
    C -- artefact --> D
```

- `./quality.sh`: passed. Its `cargo update` step rewrote `Cargo.lock`; that was
  reverted, and `cargo test --locked --all-targets` and the full Deno suite pass
  on the base lockfile.
- `actionlint` on the workflow: clean.
- `semgrep --config p/github-actions` on the workflow: 0 findings.
- Not checked here: the artefact upload and download, and the real push. They
  need GitHub's runners and first run on this PR.

## Test Plan

Both test files were run against the unchanged workflow first and failed (8 Deno
tests; all 4 Rust tests, because the steps they run did not exist). They pass
after the change.

- Added `tests/version_bump_push_test.rs`. It runs the workflow's real "Collect
  the bump as a patch" and "Apply and commit the bump" scripts in throw-away git
  clones:
  - a real bump becomes one commit of only the listed files, and a stray
    `README.md` edit is left out;
  - with nothing to bump, it reports `changed=false` and writes no patch;
  - patches are refused, with `HEAD` unmoved, when they edit `README.md`, add a
    path made of two allowed names joined by a space, or rename `README.md` onto
    an allowed name.
- Changed `tests/version_bump_workflow_test.ts`:
  - New: `bump` references no secret and persists no credentials.
  - New: a job holding a secret uses only the checkout and download-artifact
    actions, and runs no repository script or tool. A control confirms the check
    flags `bump`.
  - New: `push` runs only after a bump that changed files, and both jobs use the
    same artefact name.
  - "Grants contents: write" became "read-only GITHUB_TOKEN" for both jobs. The
    issue's split makes the old expectation untrue: `push` uses the PAT and
    `bump` must not write.
  - The `git add Cargo.toml` and `git add Cargo.lock` assertions became a check
    that `BUMP_FILES` lists exactly the six files. The Rust test proves a listed
    file reaches the commit.
  - The commit, push and empty-token assertions are kept, now scoped to `push`.
    Commit must come before push, and the push step must have no `if`, so a
    refused patch is never pushed.
