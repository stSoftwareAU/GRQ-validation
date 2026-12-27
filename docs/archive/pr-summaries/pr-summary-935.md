## Summary

Separated the CI test and release Cargo caches and cached the pinned coverage
and SBOM tools. Build-input hashes allow new immutable cache entries after
source changes; cache hits still run release compilation and output generation.

Closes #935

## Spec

### Intent and Rationale

- The shared key allowed test output to occupy the release job's exact cache
  key. Separate namespaces let each job save its own `target` output.
- Binary-only tool caches avoid recompiling installed tools on exact hits,
  following the restore-before-install pattern in `cargo-audit.yml`.

### Essential Design Decisions

- Build caches use `cargo-test-v1` and `cargo-release-v1`, with matching
  restore prefixes and hashes of the lockfile, manifests, Rust sources and
  `.cargo/config.toml`. Restored output is still validated by Cargo.
- Cargo does not notice a CPU change under `target-cpu=native`, so both build
  cache keys and restore prefixes also carry a hash of the runner's native CPU
  features (`rustc -C target-cpu=native --print cfg`).
- Tool keys include OS, architecture, version and a namespace version; no
  fallback prefix can restore another tool version. Installs retain `--locked`
  and versions 0.35.4 / 0.5.9, running when `cache-hit != 'true'`.
- Coverage install and generation remain non-blocking. Release compilation
  and SBOM install/generation remain blocking. Cache hits skip installation,
  while generation steps have no cache-dependent condition.
- Cache size, eviction and runner compatibility remain operational trade-offs;
  namespace versions provide an explicit invalidation mechanism.

### Undiscoverable Facts

- Intent revalidation: review — reviewed main@01ddab579097 — since 2026-12-25T08:50:26Z (issue opened) — 2 overlapping, 0 cited by an owner, 0 delivered by this issue — INCOMPLETE: `cargo-audit.yml` is named without a directory and is not a file at the root of main, so it was not checked; `runner.os` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Inspected commits b296fcb7e9c6 / PR #952
  and bc10b4cbf9f3 / PR #948 through `gh`: their CI changes concern action
  metadata and Codecov. Neither implements or contradicts these caches.
- Completed the missing check against `.github/workflows/cargo-audit.yml`:
  no commits since issue creation. `runner.os` is an Actions expression, not
  a file. `INTENT.md` is absent on main (API 404; no overlapping commits).
- `./quality.sh` passed after updating its local dependency graph via
  `cargo update`. Discarded its generated `Cargo.lock` change; Rust production
  code and the committed dependency graph are unchanged by this implementation.

## Evidence

CI configuration only; no visual surface changed. No measured timing gain is
claimed. The tests validate workflow configuration, not GitHub's cache service.

```mermaid
flowchart TD
    A[Job-specific Cargo cache restore] --> B[Run tests or release build]
    B --> C[Restore pinned tool binary]
    C --> D{Exact tool cache hit?}
    D -- Yes --> F[Generate coverage or SBOM]
    D -- No --> E[Install pinned tool with locked dependencies]
    E --> F
    F --> G[Successful job can save missing cache entries]
```

- #935: 🟢 Cache the Cargo tools and release build in CI (`.github/workflows/ci.yml`).
- Resolved `actions/cache@v6.1.0` through `gh api` to
  `55cc8345863c7cc4c66a329aec7e433d2d1c52a9`, matching the reused pin.
- `actionlint .github/workflows/ci.yml`: passed.
- `semgrep --config p/github-actions .github/workflows/ci.yml`: 0 findings
  from 11 rules; Semgrep reported approximately 95.5% parsed lines.

## Test Plan

- Added five tests to `tests/ci_workflow_test.ts`; no existing assertions were
  removed or weakened. Existing permissions, triggers, strict shell execution,
  tool pinning and locked-build checks remain in place.
- The first run against the unchanged workflow reported 20 passed / 3 failed:
  shared cache namespace and both missing tool binary caches. After the fix,
  `CI caches isolate test and release output and hash build inputs` and the
  two `CI caches cargo-… and generates output on hits and misses` tests pass.
- `build cache validator rejects shared keys, broad restores and missing inputs`
  checks both job namespaces, target inclusion and each hashed input.
- `tool cache validator accepts YAML layouts and rejects broken cache contracts`
  covers wrong versions/paths, unsafe fallback restores, unconditional or
  incorrect miss guards, missing locked/version pins, hit-gated generation and
  changed failure policies. Its allowed control uses renamed steps, multiline
  commands and multiple comments; each negative fixture asserts its specific
  refusal.
- Corpus scope is the policed `.github/workflows/ci.yml`: the base exposes the
  three expected cache failures; head passes, with 0 observed false positives
  or false negatives against the reviewed fixture cases. Archive Markdown and
  test source are not inputs to these parsed-workflow assertions.
- `deno test --allow-read tests/ci_workflow_test.ts tests/cargo_audit_workflow_test.ts tests/cargo_supply_chain_quarantine_test.ts`: **44 passed**.
- `deno fmt --check tests/ci_workflow_test.ts`, `deno lint tests/ci_workflow_test.ts`
  and `deno check tests/ci_workflow_test.ts`: passed.
- `timeout 900 ./quality.sh < /dev/null`: passed, including Rust checks,
  tests, hermetic integration tests, coverage, release build and Deno checks.
  Its generated lockfile update was discarded as described above.

## Deno regression avoided

Used the existing Deno YAML/assertion helpers and native Deno checks.

## Merge verification

- Pending: GitHub CI on the proposed head and routine code review.
- Pending on GitHub runners: observe cold/warm cache restores and saves for
  both jobs, skipped installs on exact hits, and fresh coverage/SBOM artefacts.
  Inspect the CI run with `gh run view <run-id> --log` after it runs.
- Not performed: push (not assigned), GitHub cache execution or runtime
  comparison. Remaining risk: runner compatibility, cache size and eviction.
