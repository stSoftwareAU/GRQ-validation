// Tests for the CI/CD Pipeline GitHub Actions workflow (Issue #65).
//
// Supply-chain hardening: every third-party (and first-party) action used
// in ci.yml must be pinned to a 40-character commit SHA rather than a
// mutable tag/branch (e.g. @stable, @v4). A moving ref can be repointed at
// malicious code by a compromised upstream account and would then run in CI
// with the workflow token. These tests enforce SHA pinning and basic
// structural sanity.

import { assert, assertEquals, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertActionsPinnedToSha,
  assertCacheRuntimeSupported,
  assertCodecovRepository,
  assertJobEnvironment,
  branchFilterMatches,
  invokesTool,
  loadWorkflow,
  stepIndexInvoking,
  triggerBranches,
  type Workflow,
  type WorkflowStep,
  workflowSteps,
  workflowTriggers,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/ci.yml";

Deno.test("CI workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("CI workflow parses as valid YAML", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  assertEquals(doc.name, "CI/CD Pipeline");
});

Deno.test("CI workflow pins every action to a 40-char commit SHA", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertActionsPinnedToSha(text);
});

// Issue #790: actions/cache v4.x ships the deprecated node20 Actions runtime,
// force-removed 2026-09-16. Build and tool caches in `test`, `coverage` and `build`
// must be annotated with — and, via the SHA the annotation records,
// pinned to — a node24-era release (v5+) so the merge gate keeps working after
// runtime removal. Mirrors the setup-node guard for Issue #789.
Deno.test("CI workflow pins actions/cache to a node24-runtime release", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  assertCacheRuntimeSupported(text);
});

Deno.test("CI workflow no longer references the mutable rust-toolchain stable branch", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const usesLines = text.split("\n").filter((l) => /^\s*-?\s*uses:/.test(l));
  // The branch ref must not appear on a `uses:` line (a trailing version
  // comment above the line documenting `@stable` is fine).
  assert(
    !usesLines.some((l) => /dtolnay\/rust-toolchain@stable\b/.test(l)),
    "dtolnay/rust-toolchain must be pinned to a SHA, not @stable",
  );
});

// Note: the "readable version comment above each pinned action" convention is
// deliberately NOT asserted here (Issue #86). It was a raw source-text /
// string-adjacency check on the YAML layout, not behaviour: moving the
// annotation inline (`uses: x@sha # x@tag`), reformatting, or blank-lining
// between the comment and `uses:` would break the test while CI behaves
// identically. The genuine supply-chain guard — SHA pinning — is enforced by
// the parsed "pins every action to a 40-char commit SHA" test above. The
// annotation convention, if wanted, belongs in a dedicated lint/actionlint
// rule rather than a unit assertion.

// Least-privilege GITHUB_TOKEN scoping (Issue #70). The workflow must declare
// an explicit restrictive top-level `permissions:` default so build/test jobs
// only ever read repository contents, rather than inheriting the broad
// repository-default token scope.
Deno.test("CI workflow declares a restrictive top-level permissions default", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const permissions = doc.permissions as Record<string, string> | undefined;
  assert(permissions, "workflow must declare a top-level permissions block");
  assertEquals(
    permissions.contents,
    "read",
    "top-level permissions must grant contents: read",
  );
});

Deno.test("CI workflow grants no write scopes at the top level", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const permissions = (doc.permissions ?? {}) as Record<string, string>;
  for (const [scope, value] of Object.entries(permissions)) {
    assert(
      value !== "write",
      `top-level permissions must be least-privilege; ${scope}: write is too broad`,
    );
  }
});

Deno.test("deploy-pages keeps its elevated per-job permissions", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<string, Record<string, unknown>>;
  const deploy = jobs["deploy-pages"];
  assert(deploy, "deploy-pages job must exist");
  const perms = deploy.permissions as Record<string, string> | undefined;
  assert(perms, "deploy-pages must declare its own permissions block");
  assertEquals(perms.pages, "write", "deploy-pages needs pages: write");
  assertEquals(
    perms["id-token"],
    "write",
    "deploy-pages needs id-token: write",
  );
  // A per-job block fully overrides the top-level default, so deploy-pages
  // must restate contents: read for its checkout step.
  assertEquals(
    perms.contents,
    "read",
    "deploy-pages must restate contents: read for checkout",
  );
});

Deno.test("build/test jobs do not declare their own permissions (inherit top-level)", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<string, Record<string, unknown>>;
  for (const name of ["check-changes", "test", "build"]) {
    assert(jobs[name], `${name} job must exist`);
    assertEquals(
      jobs[name].permissions,
      undefined,
      `${name} should inherit the top-level contents: read default`,
    );
  }
});

// Issue #730: the build job only checks out, compiles the release binary,
// generates an SBOM and uploads artifacts — it never pushes back to the repo or
// fetches a private submodule, so it does not need the workflow's GITHUB_TOKEN
// persisted into .git/config. Leaving it there widens the blast radius of any
// compromised later step (a malicious dependency could read the token from disk
// and act as it). Require persist-credentials: false on the build checkout step.
Deno.test("build job checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<
    string,
    { steps?: Array<{ uses?: string; with?: Record<string, unknown> }> }
  >;
  const job = jobs.build;
  assert(job, "workflow must declare a build job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "build job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "build checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

// Issue #733: the test job only checks out to build and run the Rust quality
// checks (cargo fmt/clippy/test) — it never pushes back to the repo or
// fetches a private submodule, so it does not need the workflow's GITHUB_TOKEN
// persisted into .git/config. Leaving it there widens the blast radius of any
// compromised later step (a malicious dependency could read the token from disk
// and act as it). Require persist-credentials: false on the test checkout step.
Deno.test("test job checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<
    string,
    { steps?: Array<{ uses?: string; with?: Record<string, unknown> }> }
  >;
  const job = jobs.test;
  assert(job, "workflow must declare a test job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "test job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "test checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

// Issue #732: the deploy-pages job only checks out to build the ./docs Pages
// artifact — it never pushes back to the repo or fetches a private submodule,
// so it does not need the workflow's GITHUB_TOKEN persisted into .git/config.
// Leaving it there widens the blast radius of any compromised later step.
// Require persist-credentials: false on the deploy-pages checkout step.
Deno.test("deploy-pages checkout does not persist credentials", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<
    string,
    { steps?: Array<{ uses?: string; with?: Record<string, unknown> }> }
  >;
  const job = jobs["deploy-pages"];
  assert(job, "workflow must declare a deploy-pages job");
  const checkout = (job.steps ?? []).find((s) =>
    typeof s.uses === "string" && s.uses.startsWith("actions/checkout@")
  );
  assert(checkout, "deploy-pages job must have an actions/checkout step");
  assertEquals(
    checkout.with?.["persist-credentials"],
    false,
    "deploy-pages checkout must set persist-credentials: false so GITHUB_TOKEN is not written to .git/config",
  );
});

// Concurrency control (Issue #69). The pipeline triggers on push to main and
// pull_request to main but, without a concurrency group, successive pushes or
// rapid PR updates start a fresh full run (test, release build, SBOM, Pages
// deploy) without cancelling the superseded run. A top-level concurrency block
// keyed on the workflow and ref, with cancel-in-progress, ensures only the
// latest run for a given ref survives.
Deno.test("CI workflow declares a top-level concurrency group", async () => {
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

// Milestone integration branches must run the Rust gate (Issue #342). PRs
// whose base is a `milestone/**` branch previously bypassed the gate because
// the workflow triggered only on `main`. The triggers must list both `main`
// and `milestone/**` for push and pull_request so the test job (cargo
// fmt/clippy/test) runs on milestone PRs too.
Deno.test("CI workflow triggers on push to main and milestone branches", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const on = doc.on as { push?: { branches?: string[] } };
  const branches = on.push?.branches ?? [];
  assert(branches.includes("main"), "push trigger must keep `main`");
  assert(
    branches.includes("milestone/**"),
    "push trigger must include `milestone/**`",
  );
});

Deno.test("CI workflow triggers on pull_request to main and milestone branches", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const on = doc.on as { pull_request?: { branches?: string[] } };
  const branches = on.pull_request?.branches ?? [];
  assert(branches.includes("main"), "pull_request trigger must keep `main`");
  assert(
    branches.includes("milestone/**"),
    "pull_request trigger must include `milestone/**`",
  );
});

// No regression to Pages: deploy-pages must still run only on `main` so
// milestone PRs never publish the site (Issue #342 acceptance criterion).
Deno.test("deploy-pages stays main-only and is not widened to milestone branches", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<string, Record<string, unknown>>;
  const deploy = jobs["deploy-pages"];
  assert(deploy, "deploy-pages job must exist");
  const guard = String(deploy.if ?? "");
  assert(
    guard.includes("github.ref == 'refs/heads/main'"),
    "deploy-pages must remain guarded to refs/heads/main",
  );
  assert(
    !guard.includes("milestone"),
    "deploy-pages must not be widened to milestone branches",
  );
});

Deno.test("deploy-pages binds to the production Environment", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertJobEnvironment(doc, "deploy-pages", "production");
});

Deno.test("deploy-pages retains the main push path with docs changes", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const branches = triggerBranches(doc, "push");
  assert(branches !== null, "CI must retain its push trigger");
  assert(branchFilterMatches(branches, "main"));
  const push = workflowTriggers(doc)?.push as Record<string, unknown>;
  assertEquals(push.tags, undefined, "Pages publication has no tag trigger");
  const deploy = doc.jobs?.["deploy-pages"];
  assert(deploy, "deploy-pages job must exist");
  assertEquals(deploy.needs, "check-changes");
  assertEquals(
    deploy.if,
    "(github.ref == 'refs/heads/main' && needs.check-changes.outputs.docs-changed == 'true') && (github.event_name != 'pull_request' || !github.event.pull_request.draft)",
    "keep the main/docs-change guard and draft exclusion",
  );
});

// Redundant shell-syntax gate removed (Issue #791). The build job previously
// ran `find . -name "*.sh" -type f -exec bash -n {} \;` to check that every
// shell script parses. shellcheck.yml already scans the whole repo
// (scandir: .) and reports parse/syntax errors at error level (included at
// severity: warning), so the `bash -n` pass added no signal the ShellCheck
// gate does not already provide. The build job must no longer declare it, so
// one policy has a single home.
Deno.test("CI workflow no longer runs a redundant bash -n shell-syntax step", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  const jobs = doc.jobs as Record<string, { steps?: Step[] }>;
  const buildSteps = jobs.build?.steps ?? [];
  assert(
    !buildSteps.some((s) => s.name === "Check Bash Script Syntax"),
    'build job must not declare a "Check Bash Script Syntax" step',
  );
  // Guard against the check reappearing under a different step name.
  assert(
    !buildSteps.some((s) =>
      typeof s.run === "string" && /bash\s+-n/.test(s.run)
    ),
    "build job must not run `bash -n` — shellcheck.yml is the single shell-syntax gate",
  );
});

// Clippy is the only type check (Issue #936). `cargo clippy` performs every
// check `cargo check` does, so a second step over the same targets only adds
// runner time. Removing it makes the clippy step load-bearing: it must stay
// blocking, locked, and cover every target and feature.
function assertClippyIsOnlyTypeCheck(doc: Workflow): void {
  // Whole-line shell comments are not commands.
  const steps = workflowSteps(doc, "test").map((step) => ({
    ...step,
    run: step.run?.replace(/^[ \t]*#.*$/gm, ""),
  }));
  // Matched as an argument, not a subcommand, so `cargo +stable check` counts.
  for (const subcommand of ["check", "c"]) {
    assert(
      !invokesTool(steps, "cargo", { args: [subcommand] }),
      `test job must not run \`cargo ${subcommand}\`; clippy already type-checks`,
    );
  }
  const clippy = steps[
    stepIndexInvoking(steps, "cargo", {
      subcommand: "clippy",
      args: ["--locked", "--all-targets", "--all-features", "-D", "warnings"],
    })
  ] as Record<string, unknown> | undefined;
  assert(
    clippy,
    "test job must run locked clippy over all targets and features, denying warnings",
  );
  assertEquals(clippy.if, undefined, "clippy must run unconditionally");
  assertEquals(
    clippy["continue-on-error"],
    undefined,
    "clippy must block the job",
  );
}

Deno.test("CI test job type-checks once, through clippy", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertClippyIsOnlyTypeCheck(doc);
});

Deno.test("clippy-only validator rejects a second type check and a weakened clippy step", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertClippyIsOnlyTypeCheck(doc);

  const withExtraStep = (run: string): Workflow => {
    const clone = structuredClone(doc);
    workflowSteps(clone, "test").push({ name: "Renamed", run });
    return clone;
  };
  for (
    const run of [
      "cargo check",
      "cargo check --locked --all-targets --all-features",
      "cargo --locked check --all-features",
      "cargo +stable check",
      "cargo c --locked",
      "set -euo pipefail\ncargo check --locked \\\n  --all-targets",
      "cargo fmt --all && cargo check",
    ]
  ) {
    assertThrows(
      () => assertClippyIsOnlyTypeCheck(withExtraStep(run)),
      Error,
      "clippy already type-checks",
      run,
    );
  }
  for (
    const run of [
      "cargo fmt --all -- --check",
      "# cargo check used to run here\ncargo fmt --all",
      "./scripts/check_hermetic_tests.sh",
    ]
  ) {
    assertClippyIsOnlyTypeCheck(withExtraStep(run));
  }

  const assertRejectsClippy = (
    mutate: (step: Record<string, unknown>) => void,
    message: string,
  ) => {
    const clone = structuredClone(doc);
    const steps = workflowSteps(clone, "test");
    const index = stepIndexInvoking(steps, "cargo", { subcommand: "clippy" });
    assert(index >= 0, "test job must have a clippy step to mutate");
    mutate(steps[index] as Record<string, unknown>);
    assertThrows(
      () => assertClippyIsOnlyTypeCheck(clone),
      Error,
      message,
    );
  };
  for (
    const flag of [
      "--locked",
      "--all-targets",
      "--all-features",
      " -- -D warnings",
    ]
  ) {
    assertRejectsClippy((step) => {
      const run = String(step.run);
      assert(run.includes(flag), `clippy step must contain ${flag}`);
      step.run = run.replace(flag, "");
    }, "test job must run locked clippy");
  }
  assertRejectsClippy((step) => {
    step.if = "false";
  }, "clippy must run unconditionally");
  assertRejectsClippy((step) => {
    step["continue-on-error"] = true;
  }, "clippy must block the job");
});

// Multi-line bash run: blocks must fail fast (Issue #73). Without
// `set -euo pipefail` an intermediate command that fails (or an unset
// variable) is masked by the success of the final command, so the step
// reports success even when an earlier stage broke.
type Step = { name?: string; run?: string };

function findRun(
  doc: Record<string, unknown>,
  jobName: string,
  stepName: string,
): string | undefined {
  const jobs = doc.jobs as Record<string, { steps?: Step[] }>;
  const step = jobs[jobName]?.steps?.find((s) => s.name === stepName);
  return step?.run;
}

function firstScriptLine(run: string): string {
  return run.split("\n").map((l) => l.trim()).filter((l) => l.length > 0)[0] ??
    "";
}

Deno.test("multi-line bash run blocks begin with set -euo pipefail", async () => {
  const text = await Deno.readTextFile(WORKFLOW_PATH);
  const doc = parseYaml(text) as Record<string, unknown>;
  // NOTE (Issue #791): the "Check Bash Script Syntax" (`bash -n`) step was
  // removed from the build job because shellcheck.yml already parses every
  // *.sh in the repo (a parse error is reported at error level, included at
  // severity: warning). It is therefore no longer a target here.
  const targets: Array<[string, string]> = [
    ["check-changes", "Check for changes"],
    ["build", "Generate CycloneDX SBOM"],
  ];
  for (const [job, step] of targets) {
    const run = findRun(doc, job, step);
    assert(run, `step "${step}" in job "${job}" must exist with a run block`);
    assert(
      run.includes("\n"),
      `step "${step}" should be a multi-line run block`,
    );
    assertEquals(
      firstScriptLine(run),
      "set -euo pipefail",
      `step "${step}" must start its bash block with set -euo pipefail`,
    );
  }
});

// Coverage must not sit anywhere on the release build's dependency path.
function assertIndependentCoverage(doc: Workflow): void {
  const jobs = doc.jobs!;
  const coverage = jobs.coverage;
  assert(coverage, "coverage job must exist");
  const needs = (job: string) => {
    const value = jobs[job].needs;
    return typeof value === "string" ? [value] : value ?? [];
  };
  assertEquals(
    needs("coverage"),
    ["check-changes"],
    "coverage depends only on change detection",
  );
  assertEquals(
    needs("test"),
    ["check-changes"],
    "test depends only on change detection",
  );
  assertEquals(
    needs("check-changes"),
    [],
    "change detection must be independent",
  );
  assertEquals(
    needs("build").sort(),
    ["check-changes", "test"],
    "build waits only for changes and tests",
  );
  assertEquals(
    coverage.if,
    jobs.test.if,
    "coverage must match test eligibility",
  );
  assertEquals(
    coverage["timeout-minutes"],
    30,
    "coverage has a 30-minute timeout",
  );
  assertEquals(
    coverage.permissions,
    { contents: "read" },
    "coverage is read-only",
  );
  assertEquals(coverage["runs-on"], "ubuntu-latest", "coverage runs on Linux");
  const steps = workflowSteps(doc, "coverage");
  const checkout = steps.findIndex((s) =>
    s.uses?.startsWith("actions/checkout@")
  );
  const toolchain = steps.findIndex((s) =>
    s.uses?.startsWith("dtolnay/rust-toolchain@")
  );
  const cpu = steps.findIndex((s) => s.id === "cpu");
  assert(
    checkout >= 0 && toolchain > checkout && cpu > toolchain,
    "coverage needs checkout and Rust before CPU detection",
  );
  assertEquals(
    steps[checkout].with?.["persist-credentials"],
    false,
    "coverage checkout must not persist credentials",
  );
  assertBuildCache(doc, "coverage", "coverage");
  assertToolCache(doc, "coverage", "cargo-tarpaulin", "0.39.0", "tarpaulin");
  const generation = coverageGenerationIndex(steps, "tarpaulin");
  const uploadIndex = steps.findIndex((s) =>
    s.uses?.startsWith("codecov/codecov-action@")
  );
  assert(
    generation >= 0 && uploadIndex > generation,
    "upload follows XML coverage generation",
  );
  assertCoverageUpload(doc);
  const testSteps = workflowSteps(doc, "test");
  assert(
    !invokesTool(testSteps, "cargo", { args: ["cargo-tarpaulin"] }) &&
      !invokesTool(testSteps, "cargo", { subcommand: "tarpaulin" }) &&
      !testSteps.some((s) => s.uses?.startsWith("codecov/codecov-action@")),
    "coverage work must leave test",
  );
  assertEquals(
    (jobs.test as Record<string, unknown>).name,
    "Test and Quality Checks",
    "keep required status name",
  );
  for (const subcommand of ["fmt", "clippy", "test"]) {
    assert(
      invokesTool(testSteps, "cargo", { subcommand }),
      `test retains cargo ${subcommand}`,
    );
  }
  assert(
    invokesTool(testSteps, "./scripts/check_hermetic_tests.sh"),
    "test retains hermetic gate",
  );
}

Deno.test("coverage runs independently of the release build", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertIndependentCoverage(doc);
});

Deno.test("coverage validator accepts YAML layouts and rejects serialisation or unsafe setup", async () => {
  const { text } = await loadWorkflow(WORKFLOW_PATH);
  const wrapped = parseYaml(
    text.replace("needs: check-changes", "needs: [check-changes]")
      .replace(
        "needs: [check-changes, test]",
        "needs:\n      - check-changes\n      - test",
      )
      .replaceAll(
        "bash scripts/generate_coverage.sh coverage",
        "bash \\\n          scripts/generate_coverage.sh coverage",
      )
      .replaceAll(
        "      run: cargo install",
        "      run: |\n        cargo install",
      )
      .replaceAll(
        "    - name: Checkout code",
        "    # Independent checkout\n    # without credentials\n    - name: Renamed checkout",
      ),
  ) as Workflow;
  assertIndependentCoverage(wrapped);
  for (
    const [job, field, value, message] of [
      ["coverage", "needs", ["check-changes", "test"], "coverage depends only"],
      ["test", "needs", ["check-changes", "coverage"], "test depends only"],
      [
        "check-changes",
        "needs",
        "coverage",
        "change detection must be independent",
      ],
      [
        "build",
        "needs",
        ["check-changes", "test", "coverage"],
        "build waits only",
      ],
      ["coverage", "if", "true", "coverage must match test eligibility"],
      ["coverage", "runs-on", "windows-latest", "coverage runs on Linux"],
      [
        "coverage",
        "timeout-minutes",
        undefined,
        "coverage has a 30-minute timeout",
      ],
      [
        "coverage",
        "permissions",
        { contents: "write" },
        "coverage is read-only",
      ],
      ["test", "name", "Renamed", "keep required status name"],
    ] as const
  ) {
    const invalid = structuredClone(wrapped);
    (invalid.jobs![job] as Record<string, unknown>)[field] = value;
    assertThrows(() => assertIndependentCoverage(invalid), Error, message);
  }
  for (
    const [prefix, field, value, message] of [
      ["actions/checkout@", "with", {}, "must not persist credentials"],
      [
        "dtolnay/rust-toolchain@",
        "uses",
        "other/tool@sha",
        "needs checkout and Rust",
      ],
    ] as const
  ) {
    const invalid = structuredClone(wrapped);
    const step = workflowSteps(invalid, "coverage").find((s) =>
      s.uses?.startsWith(prefix)
    )!;
    (step as Record<string, unknown>)[field] = value;
    assertThrows(() => assertIndependentCoverage(invalid), Error, message);
  }
  const withoutGeneration = structuredClone(wrapped);
  const generation = workflowSteps(withoutGeneration, "coverage").find((s) =>
    invokesTool([s], "bash", {
      args: ["scripts/generate_coverage.sh", "coverage"],
    })
  )!;
  generation.run = "cargo tarpaulin --out Html --output-dir coverage";
  assertThrows(
    () => assertIndependentCoverage(withoutGeneration),
    Error,
    "cargo-tarpaulin: generation must follow installation",
  );
  const serial = structuredClone(wrapped);
  workflowSteps(serial, "test").push({ run: "cargo tarpaulin --out Xml" });
  assertThrows(
    () => assertIndependentCoverage(serial),
    Error,
    "coverage work must leave test",
  );
});

function assertCoverageUpload(doc: Workflow): void {
  const upload = workflowSteps(doc, "coverage").find((step) =>
    step.uses?.startsWith("codecov/codecov-action@")
  );
  assert(upload, "coverage must upload to Codecov");
  assertCodecovRepository(doc, "coverage");
  assertEquals(
    upload.with?.files,
    "./coverage/cobertura.xml",
    "Codecov files must select the generated report",
  );
  assertEquals(upload.with?.file, undefined, "Codecov file is unsupported");
  assertEquals(
    upload.with?.token,
    "${{ secrets.CODECOV_TOKEN }}",
    "Codecov token must reference the upload secret directly",
  );
  assertEquals(
    upload.with?.fail_ci_if_error,
    true,
    "Codecov errors must fail the action",
  );
  assertEquals(
    (upload as Record<string, unknown>)["continue-on-error"],
    "${{ github.actor == 'dependabot[bot]' }}",
    "only Dependabot upload errors may be non-blocking",
  );
}

Deno.test("Codecov upload validator accepts YAML layouts and rejects broken upload contracts", () => {
  const yaml = `jobs:
  coverage:
    steps:
      # Comment blocks and step names do not change action inputs.
      # A look-alike upload outside the coverage job is irrelevant.
      - name: Publish Rust report
        uses: codecov/codecov-action@pin
        with: {files: ./coverage/cobertura.xml, token: "\${{ secrets.CODECOV_TOKEN }}", slug: stSoftwareAU/GRQ-validation, fail_ci_if_error: true}
        continue-on-error: >-
          \${{ github.actor == 'dependabot[bot]' }}
  other:
    steps:
      - uses: codecov/codecov-action@pin
        with: {file: wrong.xml, fail_ci_if_error: false}
`;
  const control = parseYaml(yaml) as Workflow;
  assertCoverageUpload(control);
  for (
    const [field, value, message] of [
      ["slug", undefined, "slug must target"],
      ["slug", "stservice/stservice", "slug must target"],
      ["files", undefined, "files must select"],
      ["files", "wrong.xml", "files must select"],
      ["file", "./coverage/cobertura.xml", "file is unsupported"],
      ["token", undefined, "token must reference"],
      ["token", "${{ secrets.OTHER_TOKEN }}", "token must reference"],
      ["fail_ci_if_error", undefined, "errors must fail"],
      ["fail_ci_if_error", false, "errors must fail"],
    ] as const
  ) {
    const invalid = structuredClone(control);
    workflowSteps(invalid, "coverage")[0].with![field] = value;
    assertThrows(() => assertCoverageUpload(invalid), Error, message);
  }
  for (
    const value of [
      undefined,
      true,
      false,
      "${{ github.actor != 'dependabot[bot]' }}",
      "${{ github.actor == 'other[bot]' }}",
    ]
  ) {
    const invalid = structuredClone(control);
    (workflowSteps(invalid, "coverage")[0] as Record<string, unknown>)[
      "continue-on-error"
    ] = value;
    assertThrows(
      () => assertCoverageUpload(invalid),
      Error,
      "only Dependabot upload errors may be non-blocking",
    );
  }
  const missing = structuredClone(control);
  missing.jobs!.coverage.steps = [];
  assertThrows(
    () => assertCoverageUpload(missing),
    Error,
    "coverage must upload to Codecov",
  );
});

Deno.test("Codecov repository validator accepts equivalent YAML and ignores look-alikes", () => {
  const fixture = (inputs: string) =>
    parseYaml(`jobs:
  coverage:
    steps:
      # Several comments and a display name must not hide the action.
      # Its parsed inputs decide the upload destination.
      - name: Publish coverage
        uses: codecov/codecov-action@pin
        ${inputs}
      - uses: other/codecov-action@pin
        with: {slug: stservice/stservice}
      - uses: codecov/codecov-action-extra@pin
        with: {slug: stservice/stservice}
      - name: codecov/codecov-action@pin
        run: |
          echo 'slug: stservice/stservice'
  other:
    steps:
      - uses: codecov/codecov-action@pin
        with: {slug: stservice/stservice}
`) as Workflow;
  for (
    const inputs of [
      "with: {slug: stSoftwareAU/GRQ-validation}",
      "with:\n          slug: stSoftwareAU/GRQ-validation",
      "with:\n          slug: >-\n            stSoftwareAU/GRQ-validation",
      "with:\n          slug: |-\n            stSoftwareAU/GRQ-validation",
      "with: &target {slug: stSoftwareAU/GRQ-validation}",
    ]
  ) {
    const control = fixture(inputs);
    assertCodecovRepository(control, "coverage");
    for (const slug of [undefined, "stservice/stservice", "", null]) {
      const invalid = structuredClone(control);
      workflowSteps(invalid, "coverage")[0].with!.slug = slug;
      assertThrows(
        () => assertCodecovRepository(invalid, "coverage"),
        Error,
        "coverage: Codecov slug must target stSoftwareAU/GRQ-validation",
      );
    }
    const secondUpload = structuredClone(control);
    secondUpload.jobs!.coverage.steps!.push({
      uses: "codecov/codecov-action@another-pin",
      with: { slug: "stservice/stservice" },
    });
    assertThrows(
      () => assertCodecovRepository(secondUpload, "coverage"),
      Error,
      "coverage: Codecov slug must target stSoftwareAU/GRQ-validation",
    );
    const lookalikesOnly = structuredClone(control);
    lookalikesOnly.jobs!.coverage.steps!.shift();
    assertThrows(
      () => assertCodecovRepository(lookalikesOnly, "coverage"),
      Error,
      "coverage must upload to Codecov",
    );
  }
  for (const doc of [{}, { jobs: { coverage: {} } }] as Workflow[]) {
    assertThrows(
      () => assertCodecovRepository(doc, "coverage"),
      Error,
      "coverage must upload to Codecov",
    );
  }
});

// Cache contracts are checked on parsed steps, independent of YAML layout.
function assertBuildCache(doc: Workflow, job: string, profile: string): void {
  const steps = workflowSteps(doc, job);
  const cacheIndex = steps.findIndex((step) =>
    step.uses?.startsWith("actions/cache@") &&
    String(step.with?.path).split("\n").includes("target")
  );
  assert(cacheIndex >= 0, `${job}: target cache missing`);
  const cache = steps[cacheIndex];
  const namespace = `\${{ runner.os }}-cargo-${profile}-v1-`;
  const prefix = `${namespace}\${{ steps.cpu.outputs.features }}-`;
  const key = String(cache.with?.key);
  assert(
    key.startsWith(namespace),
    `${job}: isolated versioned cache namespace required`,
  );
  assert(key.startsWith(prefix), `${job}: cache key must identify the CPU`);
  // target-cpu=native output is only valid on the CPU that built it.
  const cpuIndex = steps.findIndex((step) => step.id === "cpu");
  assert(
    cpuIndex >= 0 && cpuIndex < cacheIndex &&
      steps[cpuIndex].run?.includes("rustc -C target-cpu=native --print cfg"),
    `${job}: CPU features must be resolved before the cache restore`,
  );
  for (
    const input of [
      "**/Cargo.lock",
      "**/Cargo.toml",
      "**/*.rs",
      ".cargo/config.toml",
    ]
  ) {
    assert(key.includes(`'${input}'`), `${job}: cache key must hash ${input}`);
  }
  assert(
    key.includes("hashFiles('**/Cargo.lock')"),
    `${job}: lockfile must be hashed`,
  );
  assert(
    key.includes("hashFiles('**/Cargo.toml', '**/*.rs', '.cargo/config.toml')"),
    `${job}: build inputs must be hashed`,
  );
  assertEquals(
    String(cache.with?.["restore-keys"]).trim(),
    prefix,
    `${job}: restore prefix must stay within the job namespace`,
  );
}

function coverageGenerationIndex(
  steps: WorkflowStep[],
  subcommand: string,
): number {
  return subcommand === "tarpaulin"
    ? stepIndexInvoking(steps, "bash", {
      args: ["scripts/generate_coverage.sh", "coverage"],
    })
    : stepIndexInvoking(steps, "cargo", { subcommand });
}

function assertToolCache(
  doc: Workflow,
  job: string,
  tool: string,
  version: string,
  subcommand: string,
): void {
  const steps = workflowSteps(doc, job);
  const cacheIndex = steps.findIndex((step) =>
    step.uses?.startsWith("actions/cache@") &&
    String(step.with?.path).trim().split(/\s+/).includes(`~/.cargo/bin/${tool}`)
  );
  assert(cacheIndex >= 0, `${tool}: binary cache missing`);
  const cache = steps[cacheIndex];
  assertEquals(
    cache.with?.key,
    tool === "cargo-tarpaulin"
      ? `\${{ runner.os }}-\${{ runner.arch }}-${tool}-${version}-\${{ hashFiles('scripts/coverage-tool/Cargo.lock', 'scripts/install_coverage_tool.sh') }}-v2`
      : `\${{ runner.os }}-\${{ runner.arch }}-${tool}-${version}-v1`,
    `${tool}: cache key must pin the tool version and platform`,
  );
  if (tool === "cargo-tarpaulin") {
    assertEquals(
      String(cache.with?.path).trim().split(/\s+/),
      ["~/.cargo/bin/cargo-tarpaulin", "~/.cargo/bin/cargo-tarpaulin.lock"],
      "cargo-tarpaulin: cache must retain the reviewed lock receipt",
    );
  }
  assertEquals(
    cache.with?.["restore-keys"],
    undefined,
    `${tool}: must not restore another tool version`,
  );
  assert(cache.id, `${tool}: cache output id required`);
  const installIndex = toolInstallIndex(steps, tool);
  assert(
    installIndex > cacheIndex,
    `${tool}: install must follow cache restore`,
  );
  const install = steps[installIndex];
  assertEquals(
    install.if,
    `steps.${cache.id}.outputs.cache-hit != 'true'`,
    `${tool}: install only without an exact hit`,
  );
  assert(
    tool === "cargo-tarpaulin"
      ? invokesTool([install], "bash", {
        args: ["scripts/install_coverage_tool.sh"],
      })
      : invokesTool([install], "cargo", {
        subcommand: "install",
        args: [tool, "--locked", "--version", version],
      }),
    `${tool}: retain locked pinned install`,
  );
  const generationIndex = coverageGenerationIndex(steps, subcommand);
  assert(
    generationIndex > installIndex,
    `${tool}: generation must follow installation`,
  );
  assertEquals(
    steps[generationIndex].if,
    undefined,
    `${tool}: generation must run after either hit or miss`,
  );
  const nonBlocking = tool === "cargo-tarpaulin" ? true : undefined;
  for (const step of [install, steps[generationIndex]]) {
    assertEquals(
      (step as Record<string, unknown>)["continue-on-error"],
      nonBlocking,
      `${tool}: preserve failure policy`,
    );
  }
}

function toolInstallIndex(steps: WorkflowStep[], tool: string): number {
  return tool === "cargo-tarpaulin"
    ? steps.findIndex((step) =>
      invokesTool([step], "bash", {
        args: ["scripts/install_coverage_tool.sh"],
      }) ||
      invokesTool([step], "cargo", { subcommand: "install", args: [tool] })
    )
    : stepIndexInvoking(steps, "cargo", {
      subcommand: "install",
      args: [tool],
    });
}

Deno.test("CI caches isolate test, coverage and release output and hash build inputs", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  assertBuildCache(doc, "test", "test");
  assertBuildCache(doc, "build", "release");
  assertBuildCache(doc, "coverage", "coverage");
  const steps = workflowSteps(doc, "build");
  const build = steps[
    stepIndexInvoking(steps, "cargo", {
      subcommand: "build",
      args: ["--release", "--locked"],
    })
  ];
  assert(build, "locked release build must remain present");
  assertEquals(
    build.if,
    undefined,
    "release build must run even on a cache hit",
  );
});

for (
  const [job, tool, version, command] of [
    ["coverage", "cargo-tarpaulin", "0.39.0", "tarpaulin"],
    ["build", "cargo-cyclonedx", "0.5.9", "cyclonedx"],
  ]
) {
  Deno.test(`CI caches ${tool} and generates output on hits and misses`, async () => {
    const { doc } = await loadWorkflow(WORKFLOW_PATH);
    assertToolCache(doc, job, tool, version, command);
  });
}

Deno.test("build cache validator rejects shared keys, broad restores and missing inputs", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  for (
    const [job, profile] of [["test", "test"], ["build", "release"], [
      "coverage",
      "coverage",
    ]]
  ) {
    assertBuildCache(doc, job, profile);
    for (
      const [field, value, message] of [
        [
          "key",
          "${{ runner.os }}-cargo-shared",
          "isolated versioned cache namespace",
        ],
        [
          "key",
          `\${{ runner.os }}-cargo-${profile}-v1-no-cpu`,
          "cache key must identify the CPU",
        ],
        ["restore-keys", "${{ runner.os }}-cargo-", "restore prefix must stay"],
        [
          "restore-keys",
          `\${{ runner.os }}-cargo-${profile}-v1-`,
          "restore prefix must stay",
        ],
        ["path", "~/.cargo/registry", "target cache missing"],
      ]
    ) {
      const invalid = structuredClone(doc);
      const cache = workflowSteps(invalid, job).find((s) =>
        s.with?.path?.toString().split("\n").includes("target")
      )!;
      cache.with![field] = value;
      assertThrows(
        () => assertBuildCache(invalid, job, profile),
        Error,
        message,
      );
    }
    const withoutCpu = structuredClone(doc);
    workflowSteps(withoutCpu, job).find((s) => s.id === "cpu")!.run = "true";
    assertThrows(
      () => assertBuildCache(withoutCpu, job, profile),
      Error,
      "CPU features must be resolved before the cache restore",
    );
    for (
      const input of [
        "**/Cargo.lock",
        "**/Cargo.toml",
        "**/*.rs",
        ".cargo/config.toml",
      ]
    ) {
      const invalid = structuredClone(doc);
      const cache = workflowSteps(invalid, job).find((s) =>
        s.with?.path?.toString().split("\n").includes("target")
      )!;
      cache.with!.key = String(cache.with!.key).replace(input, "omitted");
      assertThrows(
        () => assertBuildCache(invalid, job, profile),
        Error,
        `cache key must hash ${input}`,
      );
    }
  }
});

Deno.test("tool cache validator accepts YAML layouts and rejects broken cache contracts", async () => {
  const { text, doc } = await loadWorkflow(WORKFLOW_PATH);
  // YAML comments, renamed steps and block scalars do not change execution.
  const wrapped = parseYaml(
    text.replaceAll(
      "    - name: Install cargo-",
      "    # Tool install\n    # after restore\n    - name: Restore missing cargo-",
    ).replaceAll(
      "      run: cargo install",
      "      run: |\n        cargo install",
    ).replaceAll(
      "      run: bash scripts/install_coverage_tool.sh",
      "      run: |\n        bash \\\n          scripts/install_coverage_tool.sh",
    ),
  ) as Workflow;
  for (
    const [job, tool, version, command] of [
      ["coverage", "cargo-tarpaulin", "0.39.0", "tarpaulin"],
      ["build", "cargo-cyclonedx", "0.5.9", "cyclonedx"],
    ]
  ) {
    assertToolCache(wrapped, job, tool, version, command);
    const check = (invalid: Workflow) =>
      assertToolCache(invalid, job, tool, version, command);
    if (tool === "cargo-tarpaulin") {
      const missingReceipt = structuredClone(doc);
      const cache = workflowSteps(missingReceipt, job).find((s) =>
        s.id === `${tool}-cache`
      )!;
      cache.with!.path = "~/.cargo/bin/cargo-tarpaulin";
      assertThrows(
        () => check(missingReceipt),
        Error,
        "cache must retain the reviewed lock receipt",
      );
    }
    for (
      const [target, field, value, message] of [
        ["cache", "key", `\${{ runner.os }}-${tool}-old`, "cache key must pin"],
        [
          "cache",
          "restore-keys",
          `${tool}-`,
          "must not restore another tool version",
        ],
        ["cache", "path", "~/.cargo/bin/other-tool", "binary cache missing"],
        ["install", "if", undefined, "install only without an exact hit"],
        [
          "install",
          "if",
          `steps.${tool}-cache.outputs.cache-hit == 'false'`,
          "install only without an exact hit",
        ],
        [
          "install",
          "run",
          `cargo install ${tool} --version ${version}`,
          "retain locked pinned install",
        ],
        [
          "install",
          "run",
          `cargo install ${tool} --locked --version 9.9.9`,
          "retain locked pinned install",
        ],
        [
          "generate",
          "if",
          `steps.${tool}-cache.outputs.cache-hit != 'true'`,
          "generation must run after either hit or miss",
        ],
        [
          "generate",
          "continue-on-error",
          tool === "cargo-tarpaulin" ? false : true,
          "preserve failure policy",
        ],
      ] as const
    ) {
      const invalid = structuredClone(doc);
      const steps = workflowSteps(invalid, job);
      const step = target === "cache"
        ? steps.find((s) => s.id === `${tool}-cache`)!
        : steps[
          target === "install"
            ? toolInstallIndex(steps, tool)
            : coverageGenerationIndex(steps, command)
        ];
      const settings = target === "cache"
        ? step.with!
        : step as Record<string, unknown>;
      settings[field] = value;
      assertThrows(
        () => check(invalid),
        Error,
        message,
        `${tool} ${target}.${field}`,
      );
    }
  }
});
