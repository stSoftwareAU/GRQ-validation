// Tests for the Semgrep SAST GitHub Actions workflow (Issue #21).
//
// Verify the workflow file exists, parses as YAML, declares the expected
// pull_request trigger, declares read-only contents permission, defines a
// `semgrep` job that runs in the semgrep/semgrep container and invokes
// `semgrep ci --config p/default` without an AppSec token, and pins third-party
// actions to 40-character commit SHAs to satisfy the supply-chain rule.

import { assert, assertEquals, assertMatch, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertActionsPinnedToSha,
  assertPullRequestRunsOnMilestone,
  invokesTool,
  type Workflow,
  workflowSteps,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/semgrep.yml";

Deno.test("Semgrep workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("Semgrep workflow parses as valid YAML with expected name", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  assertEquals(doc.name, "Semgrep");
});

Deno.test("Semgrep workflow triggers on pull_request", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  // YAML "on" key sometimes parses to boolean true — accept either key.
  const on = (doc.on ?? doc["true"] ??
    (doc as Record<string, unknown>)[true as unknown as string]) as
      | Record<string, unknown>
      | undefined;
  assert(on, "workflow must declare an 'on' trigger");
  assert("pull_request" in on, "must trigger on pull_request");
});

// Issue #788: milestone sub-issue PRs target a shared `milestone/<slug>`
// integration branch. A `branches: ["*"]` filter skips them because the `*`
// glob does not match the `/`, so the gate must run on milestone branches too.
Deno.test("Semgrep workflow runs on milestone/* pull requests", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertPullRequestRunsOnMilestone(parseYaml(text) as Workflow);
});

Deno.test("Semgrep workflow declares read-only contents permission", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { permissions?: Record<string, string> };
  assert(doc.permissions, "workflow must declare top-level permissions");
  assertEquals(doc.permissions.contents, "read");
});

Deno.test("Semgrep workflow defines semgrep job that runs `semgrep ci`", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { jobs: Record<string, unknown> };
  assert(doc.jobs, "workflow must declare jobs");
  assert(doc.jobs.semgrep, "semgrep job must exist");
  const job = doc.jobs.semgrep as {
    "runs-on": string;
    container?: { image?: string } | string;
    steps: Array<{ run?: string; uses?: string }>;
  };
  assertEquals(job["runs-on"], "ubuntu-latest");
  const containerImage = typeof job.container === "string"
    ? job.container
    : job.container?.image;
  assert(
    typeof containerImage === "string" &&
      containerImage.startsWith("semgrep/semgrep"),
    "job must run in the semgrep/semgrep container",
  );
  assert(Array.isArray(job.steps) && job.steps.length > 0, "job needs steps");
  // Structured invariant (Issue #202): the job invokes `semgrep ci`, matched
  // on tokens so the `--config p/default` flag or a reordering keeps passing.
  assert(
    invokesTool(job.steps, "semgrep", { subcommand: "ci" }),
    "semgrep job must run `semgrep ci`",
  );
});

Deno.test("Semgrep workflow pins the container image to a sha256 digest", async () => {
  // Supply-chain rule (Issue #72): the third-party semgrep/semgrep container
  // must be pinned to an immutable @sha256: digest, not a mutable tag.
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { jobs: Record<string, unknown> };
  const job = doc.jobs.semgrep as {
    container?: { image?: string } | string;
  };
  const containerImage = typeof job.container === "string"
    ? job.container
    : job.container?.image;
  assert(
    typeof containerImage === "string",
    "semgrep job must declare a container image",
  );
  assert(
    /@sha256:[0-9a-f]{64}$/.test(containerImage),
    `container image must be pinned to a sha256 digest: ${containerImage}`,
  );
});

// Issue #872: a bare `image@sha256:` digest gives Dependabot's github-actions
// manager no tag to resolve a bump from, so the pin must be `image:X.Y.Z@sha256:`.
Deno.test("Semgrep container image pin carries a release tag beside its digest", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { jobs: Record<string, unknown> };
  const job = doc.jobs.semgrep as {
    container?: { image?: string } | string;
  };
  const containerImage = typeof job.container === "string"
    ? job.container
    : job.container?.image;
  assert(
    typeof containerImage === "string",
    "semgrep job must declare a container image",
  );
  assertMatch(
    containerImage,
    /^semgrep\/semgrep:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
    "container image must be pinned as semgrep/semgrep:<X.Y.Z>@sha256:<digest>",
  );
});

Deno.test("Semgrep workflow pins actions to commit SHAs", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertActionsPinnedToSha(text);
});

// Issue #737: the semgrep job only checks out the repo to run `semgrep ci` — it
// never pushes back or fetches a private submodule, so it does not need the
// workflow's GITHUB_TOKEN persisted into .git/config. Leaving it there widens
// the blast radius of any compromised later step (a malicious dependency could
// read the token from disk and act as it). Require persist-credentials: false
// on the semgrep checkout step.
Deno.test("Semgrep checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as {
    jobs: Record<string, { steps?: Array<Record<string, unknown>> }>;
  };
  const job = doc.jobs.semgrep;
  assert(job, "workflow must declare a semgrep job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" &&
    (s.uses as string).startsWith("actions/checkout@")
  );
  assert(checkout, "semgrep job must have an actions/checkout step");
  const withBlock = checkout.with as Record<string, unknown> | undefined;
  assertEquals(
    withBlock?.["persist-credentials"],
    false,
    "semgrep checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

// Concurrency cancellation (Issue #139). Without a concurrency group, rapid
// pushes to the same ref queue redundant, overlapping runs that each hold a
// runner. A top-level concurrency block keyed on workflow + ref with
// cancel-in-progress leaves only the latest run for a given ref alive,
// mirroring the canonical pattern already proven in ci.yml.
Deno.test("Semgrep workflow declares a concurrency group that cancels superseded runs", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const concurrency = doc.concurrency as Record<string, unknown> | undefined;
  assert(concurrency, "workflow must declare a top-level concurrency block");
  assertEquals(
    concurrency.group,
    "${{ github.workflow }}-${{ github.ref }}",
    "concurrency group must be keyed on workflow and ref",
  );
  assertEquals(
    concurrency["cancel-in-progress"],
    true,
    "concurrency must cancel superseded in-progress runs",
  );
});

/** The explicit ruleset scan must not inherit an AppSec token. */
function assertTokenFreeDefaultScan(
  doc: Workflow & {
    env?: Record<string, unknown>;
  },
): void {
  const job = doc.jobs?.semgrep;
  assert(job, "semgrep job must exist");
  const steps = workflowSteps(doc, "semgrep");
  assert(
    invokesTool(steps, "semgrep", {
      subcommand: "ci",
      args: ["--config", "p/default"],
    }),
    "semgrep job must run semgrep ci --config p/default",
  );
  const scopes = [
    ["workflow", doc.env],
    ["job", job.env],
    ...steps.map((step, index) => [`step ${index}`, step.env] as const),
  ] as const;
  for (const [scope, env] of scopes) {
    assert(
      !env || !Object.hasOwn(env, "SEMGREP_APP_TOKEN"),
      `${scope} must not bind SEMGREP_APP_TOKEN for the explicit ruleset scan`,
    );
  }
}

Deno.test("Semgrep workflow runs the explicit default scan without a token", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertTokenFreeDefaultScan(parseYaml(text) as Workflow);
});

const DEFAULT_SCAN_FIXTURES = [
  "run: semgrep ci --config p/default",
  "run: |\n          set -euo pipefail\n          semgrep ci --config p/default",
  "run: |\n          set -euo pipefail\n          semgrep ci \\\n            --config p/default",
];

Deno.test("Semgrep scan accepts token-free YAML and rejects each token scope", () => {
  for (const run of DEFAULT_SCAN_FIXTURES) {
    const text = `
# SEMGREP_APP_TOKEN in a comment is not a binding.
env: {SEMGREP_APP_TOKEN_OTHER: unrelated}
jobs:
  semgrep:
    env: {OTHER_TOKEN: unrelated}
    steps:
      # Comments and a name do not hide the run block.
      # The command may span several lines.
      - name: Default scan
        ${run}
        env: {SEMGREP_APP_TOKEN_OTHER: unrelated}
`;
    assertTokenFreeDefaultScan(parseYaml(text) as Workflow);
    for (const scope of ["workflow", "job", "step"]) {
      for (const value of ["fixture-token", ""]) {
        const doc = parseYaml(text) as Workflow & {
          env: Record<string, string>;
        };
        const env = scope === "workflow"
          ? doc.env
          : scope === "job"
          ? doc.jobs!.semgrep.env!
          : doc.jobs!.semgrep.steps![0].env!;
        env.SEMGREP_APP_TOKEN = value;
        assertThrows(
          () => assertTokenFreeDefaultScan(doc),
          Error,
          `${
            scope === "step" ? "step 0" : scope
          } must not bind SEMGREP_APP_TOKEN`,
        );
        delete env.SEMGREP_APP_TOKEN;
        assertTokenFreeDefaultScan(doc);
      }
    }
  }
});

Deno.test("Semgrep scan rejects missing jobs and missing explicit default rules", () => {
  assertThrows(
    () => assertTokenFreeDefaultScan({}),
    Error,
    "semgrep job must exist",
  );
  for (
    const run of [
      "echo done",
      "semgrep ci",
      "semgrep ci --config p/security-audit",
      "semgrep scan --config p/default",
    ]
  ) {
    const doc = parseYaml(
      `jobs:\n  semgrep:\n    steps:\n      - run: ${run}`,
    ) as Workflow;
    assertThrows(
      () => assertTokenFreeDefaultScan(doc),
      Error,
      "semgrep job must run semgrep ci --config p/default",
    );
    doc.jobs!.semgrep.steps = [{ run: "semgrep ci --config p/default" }];
    assertTokenFreeDefaultScan(doc);
  }
});
