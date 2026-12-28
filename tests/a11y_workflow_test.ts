// Tests for the Accessibility (a11y) GitHub Actions workflow (Issue #92).
//
// The repo ships an interactive dashboard from docs/ (index.html, app.js)
// published to GitHub Pages. This workflow gates that UI with
// an automated accessibility check (pa11y-ci) on every pull request touching
// docs/, failing the build on WCAG 2.1 AA violations.
//
// These tests verify the workflow file exists, parses as YAML, declares the
// expected pull_request trigger (always runs; pa11y job gated on docs/ changes),
// declares a read-only
// contents permission, defines a job that serves the docs and runs pa11y-ci
// over the dashboard pages with the WCAG2AA standard, bounds the job with a
// timeout, and pins third-party actions to 40-character commit SHAs to satisfy
// the supply-chain rule.

import { assert, assertEquals } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertActionsPinnedToSha,
  assertDenoDependencyCache,
  assertSetupNodeRuntimeSupported,
  invokesTool,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/a11y.yml";

interface Step {
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

interface Job {
  "runs-on"?: string;
  "timeout-minutes"?: number;
  needs?: string | string[];
  if?: string;
  steps?: Step[];
}

interface Workflow {
  name?: string;
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, Job>;
}

async function loadWorkflow(): Promise<Workflow> {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  return parseYaml(text) as Workflow;
}

const PA11Y_CONFIG_PATH = "pa11yci.json";

interface Pa11yConfig {
  defaults?: { standard?: string };
  urls?: string[];
}

async function loadPa11yConfig(): Promise<Pa11yConfig> {
  const text = await Deno.readTextFile(PA11Y_CONFIG_PATH);
  return JSON.parse(text) as Pa11yConfig;
}

// YAML 1.1 parses a bare `on:` key as the boolean true; accept either form.
function getOn(doc: Workflow): Record<string, unknown> {
  const raw = doc as Record<string, unknown>;
  return (raw.on ?? raw["true"] ??
    raw[true as unknown as string]) as Record<string, unknown>;
}

function allSteps(doc: Workflow): Step[] {
  return Object.values(doc.jobs ?? {}).flatMap((j) => j.steps ?? []);
}

Deno.test("a11y workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("a11y workflow parses as valid YAML with expected name", async () => {
  const doc = await loadWorkflow();
  assertEquals(doc.name, "Accessibility");
});

Deno.test("a11y workflow triggers on every pull_request", async () => {
  const doc = await loadWorkflow();
  const on = getOn(doc);
  assert(on, "workflow must declare an 'on' trigger");
  assert("pull_request" in on, "must trigger on pull_request");
});

// Issue #219: the Main ruleset requires the `pa11y` status check on every PR.
// A workflow-level paths: filter suppresses the run when docs/ is unchanged,
// leaving the required check pending (e.g. Dependabot PR #217). Gate the scan
// with a job-level `if` instead, matching ci.yml and gitleaks.yml.
Deno.test("a11y pa11y job runs only when docs/ changed", async () => {
  const doc = await loadWorkflow();
  const job = doc.jobs?.pa11y;
  assert(job, "workflow must declare a pa11y job");
  const needs = job.needs;
  const dependsOnCheckDocs = Array.isArray(needs)
    ? needs.includes("check-docs-changes")
    : needs === "check-docs-changes";
  assert(
    dependsOnCheckDocs,
    "pa11y job must depend on check-docs-changes",
  );
  assert(
    typeof job.if === "string",
    "pa11y job must declare an 'if' condition gating on docs changes",
  );
  const condition = job.if as string;
  assert(
    condition.includes("docs-changed"),
    `pa11y job 'if' must reference the docs-changed output: ${condition}`,
  );
});

Deno.test("a11y workflow declares read-only contents permission", async () => {
  const doc = await loadWorkflow();
  assert(doc.permissions, "workflow must declare top-level permissions");
  assertEquals(doc.permissions.contents, "read");
});

Deno.test("a11y workflow defines a job with a sane timeout", async () => {
  const doc = await loadWorkflow();
  assert(doc.jobs, "workflow must declare jobs");
  const jobs = Object.values(doc.jobs);
  assert(jobs.length > 0, "workflow must declare at least one job");
  for (const job of jobs) {
    assertEquals(job["runs-on"], "ubuntu-latest");
    assert(
      typeof job["timeout-minutes"] === "number" &&
        job["timeout-minutes"] > 0,
      "job must declare a positive timeout-minutes",
    );
  }
});

Deno.test("a11y workflow runs pa11y-ci against the dashboard pages", async () => {
  const doc = await loadWorkflow();
  // Structured invariant (Issue #202): a step invokes the locally-installed
  // pa11y-ci binary (Issue #533 runs ./node_modules/.bin/pa11y-ci rather than a
  // second `npx` fetch), matched on tokens rather than grepping source text.
  assert(
    invokesTool(allSteps(doc), "./node_modules/.bin/pa11y-ci"),
    "a job must run the locally-installed pa11y-ci binary",
  );
  // The target URLs live in pa11yci.json (passed via --config), not in the
  // workflow run command. The published dashboard page must be exercised.
  const config = await loadPa11yConfig();
  const urls = (config.urls ?? []).join("\n");
  assert(/index\.html/.test(urls), "pa11y-ci must check index.html");
});

// Issue #533: harden the CI Node-tooling install. The pa11y-ci install must
// pass --ignore-scripts so the npm lifecycle hooks of pa11y-ci and its entire
// transitive tree never execute against the checked-out workspace, and must
// pin an exact version so the spec cannot float to whatever the registry
// currently serves. Running a second `npx pa11y-ci` would re-fetch an
// unhardened copy, so the scan must run the locally-installed binary instead.
Deno.test("a11y pa11y-ci install is hardened with --ignore-scripts and an exact version pin", async () => {
  const doc = await loadWorkflow();
  const installStep = allSteps(doc).find((s) =>
    /\bnpm install\b/.test(s.run ?? "") && /pa11y-ci/.test(s.run ?? "")
  );
  assert(installStep, "workflow must install pa11y-ci via npm");
  const run = installStep.run ?? "";
  assert(
    /--ignore-scripts\b/.test(run),
    "pa11y-ci install must pass --ignore-scripts to disable npm lifecycle scripts",
  );
  assert(
    /pa11y-ci@\d+\.\d+\.\d+\b/.test(run),
    `pa11y-ci install must pin an exact version (got: ${run.trim()})`,
  );
});

// Issue #533: do not re-fetch pa11y-ci with `npx` at scan time — that bypasses
// the audited, --ignore-scripts copy installed above. Guard the regression.
Deno.test("a11y workflow does not run pa11y-ci via npx", async () => {
  const doc = await loadWorkflow();
  assert(
    !invokesTool(allSteps(doc), "npx", { subcommand: "pa11y-ci" }),
    "workflow must run the locally-installed pa11y-ci, not a fresh npx fetch",
  );
});

Deno.test("a11y workflow enforces the WCAG2AA standard", async () => {
  // The standard is configured in pa11yci.json (defaults.standard), not on the
  // pa11y-ci CLI, so the build fails on WCAG 2.1 AA violations.
  const config = await loadPa11yConfig();
  assertEquals(
    config.defaults?.standard,
    "WCAG2AA",
    "pa11y-ci must run with the WCAG2AA standard so the build fails on WCAG 2.1 AA violations",
  );
});

Deno.test("a11y workflow serves docs/ via the in-repo Deno server", async () => {
  const doc = await loadWorkflow();
  // The dashboard is a static site; a local server must back the a11y check
  // because pa11y loads pages over HTTP. This repo is a Deno repo and ships its
  // own reviewed, tested, loopback-bound static server (helpers/server.ts), so
  // serve via that rather than fetching an unpinned Node `http-server` from npm
  // at run time (Issue #532). Assert the deno-run invocation structurally
  // (Issue #202) rather than grepping the run-step source text.
  assert(
    invokesTool(allSteps(doc), "deno", {
      subcommand: "run",
      args: ["helpers/server.ts"],
    }),
    "workflow must serve docs/ via `deno run ... helpers/server.ts`",
  );
});

// Issue #532: a Deno repo serving docs/ with `npx http-server` is a regression
// back onto ad-hoc Node tooling and pulls an unpinned npm package (and its
// transitive tree) into CI on every run. Guard against the regression returning.
Deno.test("a11y workflow does not shell out to npx http-server", async () => {
  const doc = await loadWorkflow();
  assert(
    !invokesTool(allSteps(doc), "http-server"),
    "workflow must not serve docs/ via the unpinned npm http-server",
  );
});

// The Deno server needs the Deno runtime on the runner. Mirror markdown-lint.yml
// by pinning denoland/setup-deno to a 40-character commit SHA (Issue #532).
Deno.test("a11y workflow sets up Deno via a SHA-pinned action", async () => {
  const doc = await loadWorkflow();
  const setupDeno = allSteps(doc).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("denoland/setup-deno@")
  );
  assert(setupDeno, "workflow must add a denoland/setup-deno step");
  const ref = (setupDeno.uses as string).split("@")[1];
  assert(
    /^[0-9a-f]{40}$/.test(ref),
    `denoland/setup-deno must be pinned to a 40-char commit SHA, got: ${ref}`,
  );
});

// Multi-line bash run: blocks must fail fast (Issue #173). Without
// `set -euo pipefail` an intermediate command that fails (e.g. npx failing to
// install http-server) is masked by the success of a later command, so the
// step reports success even when an earlier stage broke.
Deno.test("a11y multi-line bash run blocks begin with set -euo pipefail", async () => {
  const doc = await loadWorkflow();
  const multiLineRuns = allSteps(doc)
    .map((s) => s.run ?? "")
    .filter((run) => run.includes("\n"));
  assert(
    multiLineRuns.length > 0,
    "workflow must contain at least one multi-line run block",
  );
  for (const run of multiLineRuns) {
    const firstLine = run.split("\n").map((l) => l.trim())
      .filter((l) => l.length > 0)[0] ?? "";
    assertEquals(
      firstLine,
      "set -euo pipefail",
      "every multi-line bash run block must start with set -euo pipefail",
    );
  }
});

// Issue #727: the check-docs-changes job only diffs docs/ paths — it never
// pushes back to the repo or fetches a private submodule, so it must not let
// actions/checkout persist GITHUB_TOKEN into .git/config, where a later
// (possibly compromised) step could read it and act as the token.
Deno.test("a11y check-docs-changes checkout does not persist credentials", async () => {
  const doc = await loadWorkflow();
  const job = doc.jobs?.["check-docs-changes"];
  assert(job, "workflow must declare a check-docs-changes job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "check-docs-changes job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "check-docs-changes checkout must set persist-credentials: false",
  );
});

Deno.test("a11y workflow pins actions to 40-character commit SHAs", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertActionsPinnedToSha(text);
});

// Issue #789: setup-node v4 and older ship the node20 Actions runtime, which
// GitHub removes on 2026-09-16 — a step on it hard-breaks the required pa11y
// check at removal. The pinned SHA already resolves to a node24-era release, so
// its `# actions/setup-node@vX.Y.Z` annotation must record that node24 major
// (v5+), not a stale v4 that both misrecords the release and would map to the
// removed runtime.
Deno.test("a11y setup-node pin is annotated with a node24-era release", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertSetupNodeRuntimeSupported(text);
});

// Issue #728: the pa11y job checks out the repo but never pushes back or fetches
// a private submodule, so it does not need the workflow's GITHUB_TOKEN persisted
// into .git/config. Leaving it there widens the blast radius of any compromised
// later step (a malicious dependency could read the token from disk and act as
// it). Require persist-credentials: false on the pa11y checkout step.
Deno.test("a11y pa11y checkout does not persist credentials", async () => {
  const doc = await loadWorkflow();
  const job = doc.jobs?.pa11y;
  assert(job, "workflow must declare a pa11y job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "pa11y job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "pa11y checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

Deno.test("pa11y caches Deno dependencies before running Deno", async () => {
  const doc = parseYaml(await Deno.readTextFile(WORKFLOW_PATH)) as Parameters<
    typeof assertDenoDependencyCache
  >[0];
  assertDenoDependencyCache(doc, "pa11y");
});
