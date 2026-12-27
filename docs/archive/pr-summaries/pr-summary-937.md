## Summary

Adds `.github/workflows/actions.lock` for 10 of the 13 workflows, recording each
action they use and the actions those call in turn. The `actionlint` job now
runs `gh-actions-lock --verify` on every pull request that touches a workflow.
No `uses:` line changed.

`ci.yml`, `cargo-audit.yml` and `version-bump.yml` are not locked. They pin a
`dtolnay/rust-toolchain` commit that cannot be locked, and the issue says not to
rewrite pins.

Part of #937

## Spec

### Intent and Rationale

- A SHA pin does not cover what a composite action calls. The lockfile shows
  that `codecov/codecov-action` runs `actions/github-script@ed597411` (v8.0.0).
- The verify step sits in the `actionlint` job, as the issue suggests. That job
  already runs on any change under `.github/workflows/`, the lockfile included.

### Essential Design Decisions

- **Conflict in the issue:** "Keep the existing SHA pins; do not rewrite them"
  against locking all 13 workflows. `gh-actions-lock` and the Actions runner
  reject a commit that is on no upstream branch or tag, so I kept the pins and
  exempted the three workflows. GitHub's docs allow onboarding workflows one at
  a time; an unlisted workflow runs as before.
- The exemption is a named list, `LOCK_EXEMPT`. A new workflow must be locked by
  default, and a test fails if an exempt one stops using `rust-toolchain`.
- CI downloads the v0.5.1 release binary and checks its sha256, as the job
  already does for actionlint. `GH_TOKEN` reaches only the verify step, with
  `contents: read`.

### Undiscoverable Facts

- Intent revalidation: unverified — reviewed main@69d7cae438bd — since
  2026-12-25T08:50:29Z (issue opened). I checked every workflow file through the
  API instead: 69d7cae, e56b8a5, b296fcb, bc10b4c, 5b1ee54 and 7b6a0a1 touched
  them and none adds or rules out a lockfile. There is no `INTENT.md`.
  Classification: **actionable**.
- **The lockfile was not written by `gh actions-lock`.** This run's `gh` guard
  refuses extensions, and the network proxy refused the release download (403).
  I built the file from `gh api` reads, following the v0.5.1 source, and left
  out the tool's "machine-generated" header line.
- `dtolnay/rust-toolchain@29eef336` is in the history of none of that
  repository's 293 refs (`git for-each-ref --contains` on a fresh clone). Its
  README says such commits "will eventually get garbage-collected and your
  workflows will fail", so the pin is a risk to CI whether or not it is locked.

## Evidence

```mermaid
flowchart LR
  W[PR touches .github/workflows/] --> A[actionlint job]
  A --> V["gh-actions-lock --verify"]
  L[actions.lock] --> V
  V -->|in sync| OK[passes]
  V -->|stale or unreachable pin| F[fails]
```

- **`gh-actions-lock --verify` has not run yet.** Its first run is this PR's
  `actionlint` job.
- Each locked commit equals the release tag recorded for it. The exception is
  `ludeeus/action-shellcheck`, which has no matching tag and is the head of
  `master`.
- The file is valid against GitHub's published `lockfile-v0.0.3.json` schema; a
  copy with one `commit` removed is rejected.
- The verify script, run with a stub binary, passed `--verify` and the 10 locked
  workflows, and exited 1 when the stub did.
- Unrelated stale version comments found on the way are filed as #963.

## Acceptance Criteria

- **missing** — "all 13 workflows are outside a lockfile, including `a11y.yml`,
  `ci.yml`, `deno-outdated.yml`, `gitleaks.yml`, `shellcheck.yml` and
  `version-bump.yml`": `ci.yml`, `cargo-audit.yml` and `version-bump.yml` are
  still outside it — reason: external: the repository owner must choose between
  "do not rewrite them" and locking these three. To lock them, change their
  `dtolnay/rust-toolchain` pin to a commit on that action's `master` (for
  example `d915a31d3cb64096b97269d1c7dd6373c82e7d31`), add
  `toolchain: stable` to each `with:`, run `gh actions-lock` on the three files
  and empty `LOCK_EXEMPT`.

## Test Plan

- Added `tests/actions_lock_test.ts` (5 tests):
  - the lockfile matches every non-exempt workflow, and each exempt workflow
    still uses `dtolnay/rust-toolchain`;
  - the drift validator reports 13 kinds of mismatch and accepts a clean fixture;
  - the CI step is pinned, checksum-verified, blocking and the only holder of
    `GH_TOKEN`; weakened copies are refused, including `--verify-local` and
    `|| true`.
- Before the lockfile and CI step existed, 4 of the 5 failed. The fifth uses only
  its own fixture.
- No existing test was edited.
- `./quality.sh`: exit 0, including 1,743 Deno tests. The `Cargo.lock` change its
  `cargo update` makes was reverted.
- `actionlint` on `actionlint.yml` and `markdownlint-cli2` on the changed docs:
  no findings.
