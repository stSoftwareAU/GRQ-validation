// Tests for the ShellCheck GitHub Actions workflow.
//
// Verify the workflow file exists, parses as YAML, triggers on pull_request,
// declares read-only contents permission, and declares a concurrency group
// that cancels superseded in-progress runs (Issue #139).

import { assert, assertEquals, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertPullRequestRunsOnMilestone,
  branchFilterMatches,
  triggerBranches,
  type Workflow,
  workflowTriggers,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/shellcheck.yml";

Deno.test("ShellCheck workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("ShellCheck workflow parses as valid YAML with expected name", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  assertEquals(doc.name, "ShellCheck");
});

Deno.test("ShellCheck workflow triggers on pull_request", async () => {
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
Deno.test("ShellCheck workflow runs on milestone/* pull requests", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertPullRequestRunsOnMilestone(parseYaml(text) as Workflow);
});

Deno.test("ShellCheck workflow declares read-only contents permission", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { permissions?: Record<string, string> };
  assert(doc.permissions, "workflow must declare top-level permissions");
  assertEquals(doc.permissions.contents, "read");
  assertEquals((doc as Workflow).jobs?.shellcheck.permissions, {
    contents: "read",
  });
});

// Issue #738: the shellcheck job only checks out to run ShellCheck — it never
// pushes back to the repo or fetches a private submodule, so it does not need
// the workflow's GITHUB_TOKEN persisted into .git/config. Leaving it there
// widens the blast radius of any compromised later step (a malicious dependency
// could read the token from disk and act as it). Require
// persist-credentials: false on the checkout step.
Deno.test("ShellCheck workflow checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<
    string,
    { steps?: Array<{ uses?: string; with?: Record<string, unknown> }> }
  >;
  const job = jobs.shellcheck;
  assert(job, "workflow must declare a shellcheck job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "shellcheck job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "shellcheck checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

// Concurrency cancellation (Issue #139). Without a concurrency group, rapid
// pushes to the same ref queue redundant, overlapping runs that each hold a
// runner. A top-level concurrency block keyed on workflow + ref with
// cancel-in-progress leaves only the latest run for a given ref alive,
// mirroring the canonical pattern already proven in ci.yml.
Deno.test("ShellCheck workflow declares a concurrency group that cancels superseded runs", async () => {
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

// GitHub's filter-pattern cheat sheet: ** includes /, while * does not.
// https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#filter-pattern-cheat-sheet
function assertShellCheckTriggerPolicy(doc: Workflow): void {
  const on = workflowTriggers(doc);
  assert(on, "workflow must declare triggers");
  const push = on.push as Record<string, unknown>;
  assert(push, "workflow must declare push");
  assertEquals(push.branches, ["milestone/**"], "push branch policy");
  assertEquals(
    push.paths,
    ["**.sh", WORKFLOW_PATH],
    "push path policy",
  );
  assertEquals(push["paths-ignore"], undefined, "push must not ignore paths");
  const pr = on.pull_request as Record<string, unknown>;
  assert(pr, "workflow must declare pull_request");
  assertEquals(pr.paths, undefined, "PRs must not filter paths");
  assertEquals(pr["paths-ignore"], undefined, "PRs must not ignore paths");
}

Deno.test("ShellCheck trigger policy validates the committed workflow", async () => {
  const doc = parseYaml(await Deno.readTextFile(WORKFLOW_PATH)) as Workflow;
  assertShellCheckTriggerPolicy(doc);
});

Deno.test("ShellCheck permitted pushes require a shell or workflow change", async () => {
  const doc = parseYaml(await Deno.readTextFile(WORKFLOW_PATH)) as Workflow;
  const push = workflowTriggers(doc)!.push as { paths?: string[] };
  const branches = triggerBranches(doc, "push");
  assert(branches !== null);
  for (
    const [branch, files, expected] of [
      ["milestone/test", ["run.sh"], true],
      ["milestone/test", ["scripts/debug/check.sh"], true],
      ["milestone/test/nested", [WORKFLOW_PATH], true],
      ["milestone/test", ["docs/scores/2026/result.csv"], false],
      ["milestone/test", ["README.md", "docs/index.json"], false],
      ["milestone/test", ["docs/index.json", "scripts/check.sh"], true],
      ["milestone/test", ["scripts/check.sh.txt"], false],
      ["milestone/test", ["scripts/check"], false],
      ["milestone-test", ["run.sh"], false],
      ["main", ["run.sh"], false],
      ["master", [WORKFLOW_PATH], false],
    ] as const
  ) {
    assertEquals(
      branchFilterMatches(branches, branch) &&
        files.some((path) => branchFilterMatches(push.paths, path)),
      expected,
      `${branch}: ${files.join(", ")}`,
    );
  }
});

Deno.test("ShellCheck trigger validator accepts YAML layouts and rejects policy regressions", () => {
  const fixture = `
on:
  push:
    branches: ["milestone/**"]
    paths: ["**.sh", "${WORKFLOW_PATH}"]
  pull_request:
    branches: ["*", "milestone/**"]
`;
  const wrapped = fixture.replace(
    'paths: ["**.sh", "' + WORKFLOW_PATH + '"]',
    `# Push paths include nested scripts.
    # PRs stay unfiltered.
    paths:
      - "**.sh"
      - "${WORKFLOW_PATH}"`,
  );
  for (const text of [fixture, wrapped]) {
    assertShellCheckTriggerPolicy(parseYaml(text) as Workflow);
  }
  for (
    const [text, message] of [
      [
        fixture.replace(
          'branches: ["milestone/**"]',
          'branches: [main, "milestone/**"]',
        ),
        "push branch policy",
      ],
      [fixture.replace("paths:", "paths-ignore:"), "push path policy"],
      [fixture.replace('"**.sh"', '"*.sh"'), "push path policy"],
      [fixture.replace(', "' + WORKFLOW_PATH + '"', ""), "push path policy"],
      [
        fixture.replace('paths: ["**.sh", "' + WORKFLOW_PATH + '"]', ""),
        "push path policy",
      ],
      [
        fixture.replace("pull_request:", 'pull_request:\n    paths: ["**.sh"]'),
        "PRs must not filter paths",
      ],
      [
        fixture.replace(
          "pull_request:",
          'pull_request:\n    paths-ignore: ["docs/**"]',
        ),
        "PRs must not ignore paths",
      ],
    ]
  ) {
    assertThrows(
      () => assertShellCheckTriggerPolicy(parseYaml(text) as Workflow),
      Error,
      message,
    );
  }
});
