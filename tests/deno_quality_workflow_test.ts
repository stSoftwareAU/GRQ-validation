// Tests for the Deno Quality GitHub Actions workflow (Issue #26).
//
// Verify the workflow file exists, parses as YAML, declares a
// pull_request trigger, defines a `quality` job that runs
// `deno lint`, `deno fmt --check`, `deno check`, and `deno test`
// with coverage uploaded to Codecov, and pins third-party actions
// to 40-character commit SHAs to satisfy the supply-chain rule.

import { assert, assertEquals, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertActionsPinnedToSha,
  assertCodecovRepository,
  assertDenoDependencyCache,
  assertPullRequestRunsOnMilestone,
  commandSegments,
  invokesTool,
  loadWorkflow,
  type Workflow,
  workflowSteps,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/deno-quality.yml";

function assertDenoCoverageUpload(doc: Workflow): void {
  assertCodecovRepository(doc, "quality");
  const uploads = workflowSteps(doc, "quality").filter((step) =>
    step.uses?.startsWith("codecov/codecov-action@")
  );
  for (const upload of uploads) {
    assertEquals(upload.with?.files, "coverage.lcov", "must upload Deno lcov");
    assertEquals(
      upload.with?.token,
      "${{ secrets.CODECOV_TOKEN }}",
      "Deno Codecov token must reference the upload secret directly",
    );
    assertEquals(
      upload.with?.fail_ci_if_error,
      true,
      "Deno Codecov errors must fail the action",
    );
    assertEquals(
      (upload as Record<string, unknown>)["continue-on-error"],
      "${{ github.actor == 'dependabot[bot]' }}",
      "only Dependabot upload errors may be non-blocking",
    );
  }
}

Deno.test("Deno coverage targets GRQ-validation and surfaces upload errors", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertDenoCoverageUpload(doc);
});

Deno.test("Deno Codecov validator rejects wrong targets and suppressed failures", () => {
  for (
    const inputs of [
      'with: {files: coverage.lcov, token: "${{ secrets.CODECOV_TOKEN }}", slug: stSoftwareAU/GRQ-validation, fail_ci_if_error: true}',
      `with:
          files: coverage.lcov
          token: >-
            \${{ secrets.CODECOV_TOKEN }}
          slug: stSoftwareAU/GRQ-validation
          fail_ci_if_error: true`,
    ]
  ) {
    const control = parseYaml(`jobs:
  quality:
    steps:
      # The upload may be renamed and preceded by a comment block.
      # Inputs are read from the parsed action, not nearby commands.
      - name: Publish Deno report
        uses: codecov/codecov-action@pin
        ${inputs}
        continue-on-error: \${{ github.actor == 'dependabot[bot]' }}
      - name: codecov/codecov-action@pin
        run: |
          echo 'fail_ci_if_error: false'
      - uses: other/codecov-action@pin
        with: {slug: stservice/stservice, fail_ci_if_error: false}
`) as Workflow;
    assertDenoCoverageUpload(control);
    for (
      const [field, value, message] of [
        ["slug", undefined, "slug must target"],
        ["slug", "stservice/stservice", "slug must target"],
        ["files", undefined, "must upload Deno lcov"],
        ["files", "wrong.lcov", "must upload Deno lcov"],
        ["token", undefined, "token must reference"],
        ["token", "${{ secrets.OTHER_TOKEN }}", "token must reference"],
        ["fail_ci_if_error", undefined, "errors must fail the action"],
        ["fail_ci_if_error", false, "errors must fail the action"],
      ] as const
    ) {
      const invalid = structuredClone(control);
      workflowSteps(invalid, "quality")[0].with![field] = value;
      assertThrows(() => assertDenoCoverageUpload(invalid), Error, message);
    }
    for (
      const value of [
        undefined,
        true,
        false,
        "${{ always() }}",
        "${{ github.actor != 'dependabot[bot]' }}",
        "${{ github.actor == 'other[bot]' }}",
      ]
    ) {
      const invalid = structuredClone(control);
      (workflowSteps(invalid, "quality")[0] as Record<string, unknown>)[
        "continue-on-error"
      ] = value;
      assertThrows(
        () => assertDenoCoverageUpload(invalid),
        Error,
        "only Dependabot upload errors may be non-blocking",
      );
    }
    const missing = structuredClone(control);
    missing.jobs!.quality.steps!.shift();
    assertThrows(
      () => assertDenoCoverageUpload(missing),
      Error,
      "quality must upload to Codecov",
    );
  }
});

Deno.test("Deno Quality workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("Deno Quality workflow parses as valid YAML", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  assertEquals(doc.name, "Deno Quality");
});

Deno.test("Deno Quality workflow triggers on pull_request", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  // YAML "on" key can parse to boolean true — accept either key.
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
Deno.test("Deno Quality workflow runs on milestone/* pull requests", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertPullRequestRunsOnMilestone(parseYaml(text) as Workflow);
});

Deno.test("Deno Quality workflow declares read permissions for contents", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { permissions?: Record<string, string> };
  assert(doc.permissions, "workflow must declare top-level permissions");
  assertEquals(doc.permissions.contents, "read");
});

Deno.test("Deno Quality workflow runs lint, fmt --check, check and test", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { jobs: Record<string, unknown> };
  assert(doc.jobs, "workflow must have jobs");
  assert(doc.jobs.quality, "quality job must exist");
  const job = doc.jobs.quality as {
    "runs-on": string;
    steps: Array<
      { run?: string; uses?: string; with?: Record<string, string> }
    >;
  };
  assertEquals(job["runs-on"], "ubuntu-latest");
  assert(Array.isArray(job.steps) && job.steps.length > 0, "job needs steps");

  // Structured invariant (Issue #202): the job *invokes* each deno subcommand,
  // matched by tokenising the step commands rather than grepping their exact
  // source text — so reordering flags or splitting a step keeps passing.
  const steps = job.steps;
  assert(invokesTool(steps, "deno", { subcommand: "lint" }), "must run lint");
  assert(
    invokesTool(steps, "deno", { subcommand: "fmt", args: ["--check"] }),
    "job must run `deno fmt --check`",
  );
  assert(
    invokesTool(steps, "deno", { subcommand: "check" }),
    "job must run `deno check`",
  );
  assert(
    invokesTool(steps, "deno", { subcommand: "test", args: ["--coverage"] }),
    "job must run `deno test` with coverage",
  );
  assert(
    invokesTool(steps, "deno", { subcommand: "coverage", args: ["--lcov"] }),
    "job must export lcov coverage",
  );

  const uses = job.steps.map((s) => s.uses ?? "");
  assert(
    uses.some((u) => u.startsWith("actions/checkout@")),
    "job must check out the repository",
  );
  assert(
    uses.some((u) => u.startsWith("denoland/setup-deno@")),
    "job must set up Deno",
  );
  assert(
    uses.some((u) => u.startsWith("codecov/codecov-action@")),
    "job must upload coverage to Codecov",
  );
});

Deno.test("Deno Quality workflow runs deno audit (SCR-VULN-SCAN, Issue #59)", async () => {
  // The Deno/JSR dependency surface must be scanned for known
  // vulnerabilities in CI, mirroring `cargo audit` on the Rust side.
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as { jobs: Record<string, unknown> };
  const job = doc.jobs.quality as {
    steps: Array<{ run?: string }>;
  };
  assert(
    invokesTool(job.steps, "deno", { subcommand: "audit" }),
    "quality job must run `deno audit` to scan JSR dependencies",
  );
});

Deno.test("Deno Quality workflow triggers on a weekly schedule (Issue #59)", async () => {
  // The audit should also run on the existing weekly cron so a JSR
  // compromise is caught even without an open pull request.
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const on = (doc.on ?? doc["true"] ??
    (doc as Record<string, unknown>)[true as unknown as string]) as
      | Record<string, unknown>
      | undefined;
  assert(on, "workflow must declare an 'on' trigger");
  assert("schedule" in on, "must trigger on a schedule");
  const schedule = on.schedule as Array<{ cron: string }>;
  assert(
    Array.isArray(schedule) && schedule.length > 0,
    "schedule must list at least one cron entry",
  );
  assert(
    schedule.some((s) => typeof s.cron === "string" && s.cron.length > 0),
    "schedule entry must declare a non-empty cron expression",
  );
});

// Issue #734: the quality job only checks out to run the Deno quality checks
// (lint, fmt, check, audit, test) and upload coverage — it never pushes back to
// the repo or fetches a private submodule, so it does not need the workflow's
// GITHUB_TOKEN persisted into .git/config. Leaving it there widens the blast
// radius of any compromised later step (a malicious dependency could read the
// token from disk and act as it). Require persist-credentials: false on the
// checkout step.
Deno.test("Deno Quality workflow checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<
    string,
    { steps?: Array<{ uses?: string; with?: Record<string, unknown> }> }
  >;
  const job = jobs.quality;
  assert(job, "workflow must declare a quality job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "quality job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "quality checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

Deno.test("Deno Quality workflow pins actions to commit SHAs", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertActionsPinnedToSha(text);
});

// Concurrency cancellation (Issue #139). Without a concurrency group, rapid
// pushes to the same ref queue redundant, overlapping runs that each hold a
// runner. A top-level concurrency block keyed on workflow + ref with
// cancel-in-progress leaves only the latest run for a given ref alive,
// mirroring the canonical pattern already proven in ci.yml.
Deno.test("Deno Quality workflow declares a concurrency group that cancels superseded runs", async () => {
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

Deno.test("quality caches Deno dependencies before running Deno", async () => {
  const doc = parseYaml(await Deno.readTextFile(WORKFLOW_PATH)) as Parameters<
    typeof assertDenoDependencyCache
  >[0];
  assertDenoDependencyCache(doc, "quality");
});

// The executable quality-gate regression must run, rather than skip for permissions.
function assertQualityRegressionPermissions(doc: Workflow): void {
  assert(
    invokesTool(
      workflowSteps(doc, "quality").flatMap((step) =>
        commandSegments(step.run ?? "").filter((run) =>
          run.startsWith("deno ") || run.startsWith("deno\t")
        ).map((run) => ({ run }))
      ),
      "deno",
      {
        subcommand: "test",
        args: [
          "--allow-read",
          "--allow-write",
          "--allow-run=/bin/bash",
          "tests/*.ts",
        ],
      },
    ),
    "quality tests must include the executable regression with read/write/bash permissions",
  );
}

Deno.test("Deno Quality runs the executable quality regression with required permissions", async () => {
  const doc = parseYaml(await Deno.readTextFile(WORKFLOW_PATH)) as Workflow;
  assertQualityRegressionPermissions(doc);
});

Deno.test("quality regression permission validator accepts wrapped commands and rejects omissions", () => {
  const command =
    "deno test --allow-read --allow-write --allow-run=/bin/bash tests/*.ts";
  const fixture = (run: string) =>
    parseYaml(`jobs:
  quality:
    steps:
      # Executable regression
      # independent of the display name
      - name: Run validation
        run: |
          ${run}
`) as Workflow;
  assertQualityRegressionPermissions(fixture(command));
  assertQualityRegressionPermissions(
    fixture(
      "deno test tests/*.ts --allow-run=/bin/bash --allow-write --allow-read",
    ),
  );
  assertQualityRegressionPermissions(
    fixture(
      command.replace(
        " --allow-write",
        " " + "\\" + "\n          --allow-write",
      ),
    ),
  );
  for (
    const missing of [
      "--allow-read",
      "--allow-write",
      "--allow-run=/bin/bash",
      "tests/*.ts",
    ]
  ) {
    assertThrows(
      () =>
        assertQualityRegressionPermissions(
          fixture(command.replace(missing, "")),
        ),
      Error,
      "quality tests must include the executable regression",
    );
  }
  for (
    const lookalike of [
      `# ${command}`,
      command.replace("deno test", "echo deno test"),
      command.replace(
        "tests/*.ts",
        "tests/cargo_supply_chain_quarantine_test.ts",
      ),
    ]
  ) {
    assertThrows(
      () => assertQualityRegressionPermissions(fixture(lookalike)),
      Error,
      "quality tests must include the executable regression",
    );
  }
});
