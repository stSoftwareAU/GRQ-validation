## Summary

Bound Trend file loading to eight requests and three total attempts per file,
and withhold the chart with a visible file-specific error when loading fails.
Optional 404s still render normally. Part of #979.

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
- Independent Spec and Standards reviewer sub-agents reviewed the candidate
  diff against `origin/main` (base `d49d3a8a60abc1af49f000ddf98d2d7aa38dcc89`).
  Spec inputs were the diff and #979's issue body; Standards inputs were the
  diff and the shared `VibeCoder/CODING-STANDARDS.md` at
  `1d4ff66dd798ab36a3669759ec99a9ad21df549c`. This repository has no
  `CODING-STANDARDS.md`. Both reviews were static; neither reviewer ran tests
  or independently observed the Chromium checks reported above.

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

![Trend after a complete load](../../evidence/issue-979-trend-loaded.png)

![Persistent HTTP failure after changing controls](../../evidence/issue-979-trend-error.png)

![Normal rendering with an optional 404](../../evidence/issue-979-trend-optional-404.png)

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

<!-- vibe-spec-review inputs="diff+issue-body" -->

- **partial** — Repeated loads of `trend.html` in Chromium give the same chart
  data, with no failed requests. — evidence: `docs/trend.js::fetchFile`,
  `tests/trend_loading_test.ts::Trend load bounds file requests through body reads and preserves ordering`,
  and the six Chromium loads reported above — reviewer: partial — reason: the
  independent reviewer could inspect the concurrency, recovery and chart-data
  assertions, but could not independently observe the reported browser runs
  from the diff or its binary screenshot references.
- **met** — A failed request that is not a 404 shows a visible message, covered
  by a test. — evidence: `tests/trend_loading_test.ts`, the six
  `Trend load keeps error after controls change` cases, and
  `docs/trend.js::fetchFile`, `showError` and `render` — reviewer: met — reason:
  the reviewer statically verified visible file-specific errors after retries
  and the chart remaining hidden after control changes; it did not run tests.
- **met** — A missing optional file (404) still draws the chart with no message.
  — evidence: `tests/trend_loading_test.ts::Trend load accepts optional 404s without warning and controls still work`
  and `docs/trend.js::fetchFile` — reviewer: met — reason: the reviewer
  statically verified the optional-404 path and assertions on chart values,
  chart visibility and hidden errors; it did not run tests or the browser check.

The Spec reviewer found no functional changes outside the issue's scope and
no specification mismatch in the supplied diff.

## Standards Review

<!-- vibe-standards-review inputs="diff+CODING-STANDARDS.md" -->

- **violation** — Stale review provenance under PR Summary and Evidence —
  evidence: this summary's Undiscoverable Facts, Acceptance Criteria, Standards
  Review and Merge verification sections previously denied independent review —
  reason: fixed in this diff.
- **violation** — DOM hierarchy coupling under Choosing assertions — UI / PWA —
  evidence: the overlay interactions in `tests/trend_loading_test.ts` used
  `children[0].children[0]`; they now find the existing `overlay-sp500`
  checkbox by ID — reason: fixed in this diff.
- **violation** — Broken archived evidence links — evidence: this summary's
  three screenshot links now use `../../evidence/` relative to the archived
  summary — reason: fixed in this diff.
- **violation** — Closure wording with a partial criterion under PR Summary
  and Evidence — evidence: this summary now says `Part of #979` while the
  independent Chromium-verification verdict remains partial — reason: fixed
  in this diff.
- **clean** — Observable behavior: real controller handlers and calculation,
  settings and overlay modules; independently expected displayed dates and
  values; visible loading, error and empty states after control changes.
- **clean** — Error handling and ownership: `fetchFile` centralises concurrency,
  retries, body consumption and optional-404 handling; exhausted failures retain
  file/cause context; render/error guards withhold incomplete charts.
- **clean** — Scope and complexity: no added dependencies, manifests,
  speculative features or duplicate calculations; README and diagrams describe
  the implemented loading policy and occupied retry slots.
- **clean** — Final re-review: the Standards reviewer confirmed all four
  reported breaches fixed and found no unresolved applicable standards breaches
  in the corrected complete diff.
- **clean** — Review scope/source: relevant general rules from the shared
  `VibeCoder/CODING-STANDARDS.md`; VibeCoder-specific architecture, worker gates
  and tool paths were not imposed. Review was limited to the diff and that
  file, without test execution, browser or image inspection, repository-wide
  searches or independent verification of reported execution results.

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
  tests/index_overlay_test.ts < /dev/null` — **120 passed, 0 failed**, rerun
  after the verifier fix. Base-branch tests remain unchanged. The new loader
  test no longer inspects `view.predictions`: after selecting day grouping it
  checks both displayed datasets' chronological dates, Actual values of
  12/32/52% and Target values of 20/40/60%. Request-concurrency, body-read
  recovery and monthly-value assertions remain in place. Overlay interactions
  use the checkbox's stable `overlay-sp500` ID rather than child positions.
- [x] `deno fmt --check`, `deno lint` and `deno check` on
  `tests/trend_loading_test.ts` passed. README Markdown lint and
  `git diff --check` passed. The documentation sweep covered Prediction Trend,
  the retired failure-to-empty comments, and loader parallelism wording. No
  second implementation of this loading policy was found.
- [x] Before this test-only verifier correction,
  `timeout 1200 ./quality.sh < /dev/null` passed: Rust formatting, Clippy,
  type checks, tests, hermetic checks, coverage, release build and Deno checks.
  The full Deno suite recorded **1700 passed (79 steps), 0 failed**. The worker
  will rerun the full gate after this correction; the focused suite and
  formatting, lint and type checks were rerun here.
- [x] Chromium checks above ran against the checked-in dataset and final loader;
  screenshots are committed at their exact referenced paths. Temporary browser
  tooling used `deno run --no-config --no-lock` and did not alter `deno.lock`.

## Deno regression avoided

Used Deno tests and Deno to drive the installed Playwright library; added no
Node tooling or dependency manifest changes.

## Merge verification

Hosted CI remains unverified. Independent static Spec and Standards reviews are
recorded above; the Spec reviewer leaves independent Chromium verification
partial. Live CDN access and service worker behaviour were not verified; the
browser checks used SRI-matching assets and blocked service workers. Push and PR
creation belong to the worker and were not assigned to this executor. Remaining
implementation gaps: none identified.
