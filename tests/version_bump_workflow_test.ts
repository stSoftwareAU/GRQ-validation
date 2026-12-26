// Tests for the Version Bump workflow (Issue #323).
//
// Verify the CI workflow that increments the dashboard app version on every
// pull request exists, parses as YAML, triggers on pull_request, invokes
// scripts/bump_version.ts via `deno run` with the permissions it needs,
// commits the result back to the PR branch, and pins actions to commit SHAs.
//
// The same workflow also increments the Rust [package].version via
// scripts/version-increment.sh and keeps Cargo.lock in step, so a deployed
// binary built from an earlier commit is detectable as stale (Issue #818).
//
// The workflow is split in two (Issue #934): `bump` runs the PR-head scripts
// with no secret and uploads its change as a patch; `push` holds the
// ACTIONS_PUSH PAT, runs no PR-head code, and applies that patch. These tests
// pin the split: which job runs what, which job can see the secret, and the
// BUMP_FILES list both jobs share.

import { assert, assertEquals } from "@std/assert";
import {
  assertActionsPinnedToSha,
  commandSegments,
  invokesTool,
  loadWorkflow,
  stepIndexInvoking,
  type Workflow,
  type WorkflowStep,
  workflowSteps,
  workflowTriggers,
} from "./workflow_assertions.ts";

const WORKFLOW_PATH = ".github/workflows/version-bump.yml";
const BUMP_SCRIPT = "scripts/bump_version.ts";
const VERSION_INCREMENT_SCRIPT = "scripts/version-increment.sh";
const BUMP_JOB = "bump";
const PUSH_JOB = "push";

/** The six files the bump may change (the workflow's BUMP_FILES list). */
const BUMP_FILES_EXPECTED = [
  "docs/index.html",
  "docs/sw.js",
  "docs/sw-register.js",
  "docs/trend.html",
  "Cargo.toml",
  "Cargo.lock",
];

/** Text that exposes a secret or the GITHUB_TOKEN to the job it appears in. */
const SECRET_MARKERS = ["secrets.", "secrets[", "github.token"];

/** The only actions a job holding a secret may use. */
const SECRET_JOB_ACTIONS = ["actions/checkout@", "actions/download-artifact@"];

/** Commands and path prefixes that execute code from the checked-out PR head. */
const REPO_CODE_TOOLS = [
  "deno",
  "cargo",
  "bash",
  "sh",
  "source",
  ".",
  "eval",
  "node",
  "npm",
  "npx",
  "python",
  "python3",
  "make",
];
const REPO_CODE_PREFIXES = ["./", "scripts/", "helpers/"];

/** The workflow-level env block (the Workflow interface does not declare it). */
function workflowEnv(doc: Workflow): Record<string, string> {
  return (doc as { env?: Record<string, string> }).env ?? {};
}

function mentionsSecret(text: string): boolean {
  return SECRET_MARKERS.some((marker) => text.includes(marker));
}

/** True when a step's `run` names a tool or path that executes repo code. */
function runsRepoCode(steps: WorkflowStep[]): boolean {
  return steps.some((step) =>
    commandSegments(step.run ?? "").some((segment) =>
      segment
        .split(/\s+/)
        .map((token) => token.replace(/^["']+|["']+$/g, ""))
        .some((token) =>
          REPO_CODE_TOOLS.includes(token) ||
          REPO_CODE_PREFIXES.some((prefix) => token.startsWith(prefix))
        )
    )
  );
}

Deno.test("version bump workflow file exists", async () => {
  const stat = await Deno.stat(WORKFLOW_PATH);
  assert(stat.isFile, `${WORKFLOW_PATH} should be a file`);
});

Deno.test("version bump workflow triggers on pull_request", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const on = workflowTriggers(doc);
  assert(on, "workflow must declare an 'on' trigger");
  assert("pull_request" in on, "version bump must run on pull_request");
});

Deno.test("version bump workflow runs the bump script via deno run", async () => {
  // Derived-relationship invariant: the referenced script exists on disk and
  // the workflow invokes it through `deno run` with read+write access.
  const stat = await Deno.stat(BUMP_SCRIPT);
  assert(stat.isFile, `${BUMP_SCRIPT} must exist on disk`);

  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const steps = workflowSteps(doc);
  assert(
    invokesTool(steps, "deno", {
      subcommand: "run",
      args: [BUMP_SCRIPT, "--allow-read", "--allow-write"],
    }),
    "workflow must run scripts/bump_version.ts with --allow-read --allow-write",
  );
});

Deno.test("version bump workflow increments the Cargo package version", async () => {
  // Issue #818: the deployed scorer rebuilds when its binary's --version no
  // longer matches Cargo.toml, so every PR must move [package].version.
  const stat = await Deno.stat(VERSION_INCREMENT_SCRIPT);
  assert(stat.isFile, `${VERSION_INCREMENT_SCRIPT} must exist on disk`);

  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const steps = workflowSteps(doc);
  assert(
    invokesTool(steps, `./${VERSION_INCREMENT_SCRIPT}`, {
      args: ["--run", "--manifest"],
    }),
    `workflow must run ${VERSION_INCREMENT_SCRIPT} --run against a manifest`,
  );
});

Deno.test("version bump workflow keeps Cargo.lock in step with the manifest", async () => {
  // CI builds with --locked (ci.yml), so a manifest bump that leaves the lock
  // file behind would fail every subsequent job.
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const steps = workflowSteps(doc);
  assert(
    invokesTool(steps, "cargo", {
      subcommand: "update",
      args: ["--workspace"],
    }),
    "workflow must refresh the workspace entry in Cargo.lock",
  );
  // Both jobs read this one list: `bump` limits its patch to it and `push`
  // refuses a patch that strays outside it.
  const files = String(workflowEnv(doc).BUMP_FILES ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  assertEquals(
    files,
    [...BUMP_FILES_EXPECTED].sort(),
    "workflow-level BUMP_FILES must list exactly the six files the bump may change, Cargo.lock included",
  );
});

Deno.test("version bump push job commits the bump back to the PR branch", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const steps = workflowSteps(doc, PUSH_JOB);
  // It must create a commit and push it for the client to actually update.
  assert(
    invokesTool(steps, "git", { subcommand: "commit" }),
    "push job must commit the version bump",
  );
  assert(
    invokesTool(steps, "git", { subcommand: "push" }),
    "push job must push the version bump back to the branch",
  );
  // The push must come after the commit, in a step with no `if`, so a refused
  // patch stops the job before anything is pushed.
  const commitIndex = stepIndexInvoking(steps, "git", { subcommand: "commit" });
  const pushIndex = stepIndexInvoking(steps, "git", { subcommand: "push" });
  assert(
    commitIndex >= 0 && pushIndex > commitIndex,
    "the step invoking git push must come after the step invoking git commit",
  );
  assertEquals(
    steps[pushIndex].if,
    undefined,
    "the git push step must have no `if`, so a refused patch stops the job before the push",
  );
});

Deno.test("version bump jobs hold only a read-only GITHUB_TOKEN", async () => {
  // The push authenticates with the ACTIONS_PUSH PAT, not GITHUB_TOKEN, so
  // neither job needs contents: write.
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  for (const name of [BUMP_JOB, PUSH_JOB]) {
    const job = doc.jobs?.[name];
    assert(job, `workflow must define a ${name} job`);
    assertEquals(
      job.permissions,
      { contents: "read" },
      `${name} job must grant only contents: read`,
    );
  }
});

Deno.test("version bump workflow pins actions to commit SHAs", async () => {
  const { text } = await loadWorkflow(WORKFLOW_PATH);
  assertActionsPinnedToSha(text);
});

Deno.test("version bump push job never pushes with GITHUB_TOKEN and requires ACTIONS_PUSH", async () => {
  // GitHub holds every run started by a GITHUB_TOKEN push as action_required
  // (PR #893), so the checkout token must be the PAT alone and an empty PAT
  // must fail the job before anything is committed.
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const steps = workflowSteps(doc, PUSH_JOB);
  const checkout = steps.find((s) =>
    String(s.uses ?? "").startsWith("actions/checkout@")
  );
  assert(checkout, "push job must check out the PR branch");
  assertEquals(
    String((checkout.with as Record<string, unknown>)?.token),
    "${{ secrets.ACTIONS_PUSH }}",
    "checkout must use ACTIONS_PUSH only, with no GITHUB_TOKEN fallback",
  );
  const guardIndex = steps.findIndex((s) =>
    String(s.run ?? "").includes('-z "${ACTIONS_PUSH}"') &&
    String(s.run ?? "").includes("exit 1")
  );
  const checkoutIndex = steps.indexOf(checkout);
  assert(
    guardIndex >= 0 && guardIndex < checkoutIndex,
    "a push step before checkout must exit 1 when ACTIONS_PUSH is empty",
  );
});

Deno.test("version bump bump job holds no secret", async () => {
  // `bump` runs code from the PR head, so no secret may reach it (Issue #934).
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const job = doc.jobs?.[BUMP_JOB];
  assert(job, `workflow must define a ${BUMP_JOB} job`);
  assert(
    !mentionsSecret(JSON.stringify(job)),
    "bump job runs PR-head code, so it must not reference a secret or github.token",
  );
  assert(
    !mentionsSecret(JSON.stringify(workflowEnv(doc))),
    "workflow-level env must not reference a secret or github.token",
  );
  const checkout = workflowSteps(doc, BUMP_JOB).find((s) =>
    String(s.uses ?? "").startsWith("actions/checkout@")
  );
  assert(checkout, "bump job must check out the PR head");
  const inputs = checkout.with ?? {};
  assertEquals(
    inputs["persist-credentials"],
    false,
    "bump checkout must not persist credentials",
  );
  assert(!("token" in inputs), "bump checkout must not set a token");
  // Control: the push job does hold the PAT, so the markers above can match.
  assert(
    JSON.stringify(doc.jobs?.[PUSH_JOB] ?? {}).includes("secrets.ACTIONS_PUSH"),
    "control: push job must hold secrets.ACTIONS_PUSH",
  );
});

Deno.test("version bump job holding a secret runs no PR-head code", async () => {
  // A job that can see a secret must not execute anything from the checkout,
  // because that code could read the secret and exfiltrate it (Issue #934).
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const secretJobs = Object.entries(doc.jobs ?? {})
    .filter(([, job]) => JSON.stringify(job).includes("secrets."))
    .map(([name]) => name);
  assert(
    secretJobs.includes(PUSH_JOB),
    "control: the push job must be the secret-holding job",
  );
  for (const name of secretJobs) {
    const steps = workflowSteps(doc, name);
    for (const step of steps) {
      const uses = step.uses;
      if (uses === undefined) continue;
      assert(
        SECRET_JOB_ACTIONS.some((prefix) => uses.startsWith(prefix)),
        `job '${name}' holds a secret, so it may use only checkout or download-artifact, not ${uses}`,
      );
    }
    assert(
      !runsRepoCode(steps),
      `job '${name}' holds a secret and must not run a script, tool or config from the PR head`,
    );
  }
  // Control: the predicate does flag the bump job, which runs PR-head code.
  assert(
    runsRepoCode(workflowSteps(doc, BUMP_JOB)),
    "control: bump job runs PR-head code, so runsRepoCode must flag it",
  );
});

Deno.test("version bump push job runs only after a bump that changed files", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const bump = doc.jobs?.[BUMP_JOB];
  const push = doc.jobs?.[PUSH_JOB];
  assert(bump, `workflow must define a ${BUMP_JOB} job`);
  assert(push, `workflow must define a ${PUSH_JOB} job`);
  assertEquals(push.needs, BUMP_JOB, "push must wait for the bump job");
  assertEquals(
    push.if,
    "needs.bump.outputs.changed == 'true'",
    "push must run only when the bump changed a file",
  );
  assertEquals(
    bump.outputs?.changed,
    "${{ steps.collect.outputs.changed }}",
    "bump must expose whether it changed a file",
  );
});

Deno.test("version bump hands the patch over as one artefact", async () => {
  const { doc } = await loadWorkflow(WORKFLOW_PATH);
  const upload = workflowSteps(doc, BUMP_JOB).find((s) =>
    String(s.uses ?? "").startsWith("actions/upload-artifact@")
  );
  const download = workflowSteps(doc, PUSH_JOB).find((s) =>
    String(s.uses ?? "").startsWith("actions/download-artifact@")
  );
  assert(upload, `${BUMP_JOB} job must upload the bump patch`);
  assert(download, `${PUSH_JOB} job must download the bump patch`);
  assertEquals(
    download.with?.name,
    upload.with?.name,
    "push must download the artefact that bump uploads",
  );
  assertEquals(
    upload.with?.path,
    "${{ runner.temp }}/version-bump.patch",
    "bump must upload only the patch file",
  );
});
