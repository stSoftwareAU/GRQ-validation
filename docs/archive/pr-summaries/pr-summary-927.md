# PR Summary — Issue #927: pin Node to 26.15.1 and assert it

## Summary

- `a11y.yml` and `markdown-lint.yml` asked `actions/setup-node` for `lts/*`, so
  CI ran whichever Node 26 the runner had cached. The latest runs used 26.15.0,
  which has a critical V8 `JSON.parse` vulnerability fixed in 26.15.1.
- Both workflows now ask for exactly Node 26.15.1. The next step fails the job
  if any other Node is running, before anything is installed or read.
- The action SHA pins, permissions and check names are unchanged.

## Test Plan

- `tests/node_version_pin_workflow_test.ts` sweeps every workflow: each
  setup-node step must pin an exact release at or above its line's patched floor
  (22.24.0, 24.24.0 or 26.15.1) and be followed directly by the assertion.
- The `pa11y` and `markdownlint` jobs both run on this PR, so each exercises its
  own pin.
