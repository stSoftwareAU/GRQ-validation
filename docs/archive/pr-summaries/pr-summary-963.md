# PR Summary — Issue #963

Closes #963.

The version comment above seven pinned actions named an older release than the
commit it labels. Each comment now names the release its SHA is tagged as. No
SHA changed, so no workflow runs different code.

| Action | Comment said | Comment says |
| --- | --- | --- |
| `actions/configure-pages` | v4.0.0 | v6.0.0 |
| `actions/upload-pages-artifact` | v3.0.1 | v5.0.1 |
| `actions/deploy-pages` (twice) | v4.0.5 | v5.0.1 |
| `codecov/codecov-action` (twice) | v4 | v7.2.0 |
| `actions/dependency-review-action` | v4.9.0 | v5.0.1 |
| `actions/setup-node` (twice) | v7.0.0 | v7.2.0 |
| `peter-evans/create-pull-request` | v7.0.11 | v8.1.4 |

## Evidence

Each SHA was matched against the action's own tags with `git ls-remote --tags`.
`deno test -A tests/*workflow*` passes.
