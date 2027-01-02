## Summary

Bound Trend file loading to eight requests and three total attempts per file,
and withhold the chart with a visible file-specific error when loading fails.
Optional 404s still render normally. Closes #979.

## Spec

### Intent and Rationale

- Browser request refusals were silently converted to empty inputs, changing
  averages. A shared file queue and explicit failure state preserve complete
  results without changing the calculation modules.

### Essential Design Decisions

- `fetchFile` owns the eight-slot limit and three-attempt policy for text and
  JSON. Slots cover response bodies and the 100 ms / 200 ms retry delays.
- Drain HTTP error bodies rather than cancelling them: Chromium records
  cancellation of an optional 404 as `net::ERR_ABORTED`.
- A 404 is treated as an absent file; other request or parse failures propagate
  after retries. Prediction ordering stays in score-index order; the existing
  parsers and calculation modules are reused.
- Rendering requires a completed load, including benchmark JSON. Grouping,
  star-filter and overlay handlers cannot dismiss a loading error.

### Undiscoverable Facts

- Intent revalidation: unverified — reviewed main@d338f311c3b8 — since 2026-12-30T17:03:42Z (issue opened) — NOT verified: `trend.html` is named without a directory and is not a file at the root of main, so it was not checked
- Classification: **actionable**. Manually queried current-main history for
  `docs/trend.js`, `docs/trend.html` and `INTENT.md`. The five returned commits
  (`d338f311`, `7ff52471`, `6090810c`, `4391e9fc`, `44af6fbf`) and their PRs
  only change version stamps on the Trend surface. No loader fix conflicts;
  `INTENT.md` is absent locally and returns HTTP 404 from the contents API.
- Graft and browser MCP tools were not exposed. Browser checks used installed
  Playwright through Deno and `/usr/local/bin/chromium`. jsDelivr requests failed
  with `net::ERR_TUNNEL_CONNECTION_FAILED`; curl returned HTTP 403. Exact pinned
  assets from npm archives were fulfilled locally, with all three SHA-384 hashes
  matching the page's existing SRI values. Service workers were blocked.
- This executor explicitly prohibits delegation. No reviewer sub-agents ran;
  no independent-review provenance or reviewer verdicts are claimed below.

## Evidence

- #979: Trend page silently draws wrong averages when the browser refuses some
  requests (docs/trend.js:32).
- Chromium: six fresh contexts at fixed UTC time `2027-01-02T12:00:00Z`, viewport
  1440 × 1000, and
  `trend.html?group=month&stars=0&indices=sp500,nasdaq,russell2000` produced identical
  Actual, Target and three benchmark datasets, each with 25 monthly buckets.
  Each load recorded **0 failed requests**, **0 page errors** and 63 expected
  optional analysis-file 404s. July 2026 Actual was consistently
  `-1.0003541584912898%`.
- Injected HTTP 503 for `scores/2024/October/15.csv`: three attempts, visible
  filename and HTTP status, no chart. Changing grouping, stars and an overlay
  kept that error visible and the chart hidden.
- Injected HTTP 404 for the existing `scores/2025/May/15-analysis.csv`: one
  attempt, normal chart, no warning, datasets identical with the star filter off.
- Security: errors use the existing `textContent` sink. No new dependencies,
  credentials, privileged operations or external network access in unit tests.

![Trend after a complete load](docs/evidence/issue-979-trend-loaded.png)

![Persistent HTTP failure after changing controls](docs/evidence/issue-979-trend-error.png)

![Normal rendering with an optional 404](docs/evidence/issue-979-trend-optional-404.png)

```mermaid
flowchart LR
    A[Text and JSON files] --> Q[Eight occupied slots]
    Q --> R[Fetch and read body]
    R -->|Success or optional 404| D[Resolve predictions in index order]
    R -->|Failure, attempts remain| W[Bounded retry delay]
    W --> R
    R -->|Third failure| E[Visible error, chart withheld]
    D -->|Complete load| C[Shared calculation modules and chart]
```

## Acceptance Criteria

These are executor assessments supported by observed tests and browser checks;
independent reviewers were not dispatched under the no-delegation instruction.

- **met** — Repeated loads of `trend.html` in Chromium give the same chart data,
  with no failed requests. — evidence: six fresh loads described above and
  `docs/evidence/issue-979-trend-loaded.png`.
- **met** — A failed request that is not a 404 shows a visible message, covered
  by a test. — evidence: `tests/trend_loading_test.ts`, the six
  `Trend load keeps error after controls change` cases and the persistent-503
  Chromium check in `docs/evidence/issue-979-trend-error.png`.
- **met** — A missing optional file (404) still draws the chart with no message.
  — evidence: `tests/trend_loading_test.ts::Trend load accepts optional 404s without warning and controls still work`
  and `docs/evidence/issue-979-trend-optional-404.png`.

## Standards Review

Independent review was not run because this executor explicitly prohibits
delegation. Self-review checked shared retry ownership, body-read concurrency,
ordered predictions, control-handler behaviour, optional 404 compatibility,
text-only error output, documentation consistency and staged-path safety.

## Test Plan

- [x] Added 16 controller tests in `tests/trend_loading_test.ts`, using real
  prediction, trend, settings and overlay modules with controlled Fetch
  responses and a minimal DOM/Chart stand-in. Cover body-read concurrency with
  a retry, ordering, transient network/HTTP/body failures, exhausted
  network/HTTP/body/JSON failures, JSON recovery, 404 compatibility, and real
  grouping/star/overlay handlers during loading and after failure.
- [x] Against unchanged base production code, the new suite recorded **13
  failed, 3 passed**. The compatibility cases for optional text and JSON 404s
  were already green. The network fixture uses the reported
  `net::ERR_INSUFFICIENT_RESOURCES`; losing that date changed Actual from the
  independently expected 22% to 32% on base. The fixed suite passes all 16.
- [x] Targeted regression command: `deno test --allow-read
  tests/trend_loading_test.ts tests/trend_view_wiring_test.ts
  tests/trend_predictions_test.ts tests/trend_series_test.ts
  tests/trend_settings_test.ts tests/trend_grouping_link_test.ts
  tests/trend_indices_deeplink_test.ts tests/star_filter_control_trend_test.ts
  tests/index_overlay_test.ts` — **120 passed, 0 failed**. No existing tests or
  assertions were edited or removed.
- [x] `deno fmt --check`, `deno lint` and `deno check` on
  `tests/trend_loading_test.ts` passed. README Markdown lint and
  `git diff --check` passed. The documentation sweep covered Prediction Trend,
  the retired failure-to-empty comments, and loader parallelism wording. No
  second implementation of this loading policy was found.
- [x] `timeout 1200 ./quality.sh < /dev/null` passed: Rust formatting, Clippy,
  type checks, tests, hermetic checks, coverage, release build and Deno checks.
  The full Deno suite recorded **1700 passed (79 steps), 0 failed**.
- [x] Chromium checks above ran against the checked-in dataset and final loader;
  screenshots are committed at their exact referenced paths. Temporary browser
  tooling used `deno run --no-config --no-lock` and did not alter `deno.lock`.

## Deno regression avoided

Used Deno tests and Deno to drive the installed Playwright library; added no
Node tooling or dependency manifest changes.

## Merge verification

Hosted CI and independent review remain unverified. Live CDN access and service
worker behaviour were not verified; the browser checks used SRI-matching assets
and blocked service workers. Push and PR creation belong to the worker and were
not assigned to this executor. Remaining implementation gaps: none.
