// Tests that npm CI installs are release-age gated (Issue #944).
//
// Neither npm tool install has a lockfile, so npm resolves the newest in-range
// transitive packages on each run. Each npm command that can fetch must carry
// `--min-release-age` (days), matching deno.json's P1D (Issue #944). npm before
// 11.10 ignores the flag with no error, so the job must also run Node 26 or
// later.

import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  commandSegments,
  loadWorkflow,
  type Workflow,
  type WorkflowStep,
  workflowSteps,
} from "./workflow_assertions.ts";

const WORKFLOWS_DIR = ".github/workflows";
const SETUP_NODE =
  "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce";
const MIN_NODE_MAJOR = 26;
// Subcommands that never install anything, so they need no gate.
const NON_INSTALLING = new Set([
  "config",
  "ls",
  "list",
  "run",
  "test",
  "version",
]);
const GATE_PATTERN = /^--min-release-age=[1-9]\d*$/;
const INSTALL_FLAGS = new Set([
  "--no-save",
  "--ignore-scripts",
  "-g",
  "--global",
]);

/** Major of the nearest setup-node step before `index`, or NaN when none. */
function nearestSetupNodeMajor(steps: WorkflowStep[], index: number): number {
  for (let i = index - 1; i >= 0; i--) {
    if (steps[i].uses?.startsWith("actions/setup-node@")) {
      return parseInt(String(steps[i].with?.["node-version"]), 10);
    }
  }
  return NaN;
}

/**
 * Assert every `npm`/`npx` command in a workflow's `run:` steps is release-age
 * gated (Issue #944). Fails closed: any npm subcommand that can install must
 * carry exactly one valid `--min-release-age=<days>` and sit in a job whose
 * nearest preceding setup-node pins Node 26 or later. Returns how many npm
 * installs were checked.
 */
function assertNpmInstallsAgeGated(doc: Workflow, label = "workflow"): number {
  let checked = 0;
  for (const jobName of Object.keys(doc.jobs ?? {})) {
    const steps = workflowSteps(doc, jobName);
    steps.forEach((step, index) => {
      const script = (step.run ?? "").replace(/^\s*#.*$/gm, "");
      for (const segment of commandSegments(script)) {
        const words = segment.replace(/\s#.*$/, "").split(/\s+/).filter(
          Boolean,
        );
        const tokens = words.map((word) =>
          word.replace(/^[("'`$]+|[)"'`]+$/g, "").replace(/["'`]/g, "")
        );
        // Documentation strings and tool lookups do not execute npm.
        if (
          (["echo", "printf"].includes(tokens[0]) && !segment.includes("$(") &&
            !segment.includes("`")) ||
          (tokens[0] === "command" && tokens[1] === "-v")
        ) continue;
        const starts = tokens.flatMap((token, index) =>
          ["npm", "npx"].includes(token.split("/").pop() ?? "") ? [index] : []
        );
        for (const start of starts) {
          const tool = tokens[start].split("/").pop();
          const rest = tokens.slice(start + 1);
          const dashDash = rest.indexOf("--");
          const args = dashDash === -1 ? rest : rest.slice(0, dashDash);
          const subcommand = args.find((token) => !token.startsWith("-"));

          if (tool === "npx" || subcommand === "exec" || subcommand === "x") {
            throw new Error(
              `${label}: '${segment}' fetches at run time; run the installed binary instead`,
            );
          }
          if (subcommand === undefined || NON_INSTALLING.has(subcommand)) {
            continue;
          }

          const flags = args.filter((token) =>
            token.startsWith("--min-release-age")
          );
          if (
            flags.length !== 1 || !GATE_PATTERN.test(flags[0]) ||
            args.some((arg) =>
              arg.startsWith("-") &&
              !INSTALL_FLAGS.has(arg) && !GATE_PATTERN.test(arg)
            )
          ) {
            throw new Error(
              `${label}: job '${jobName}' npm install must pass --min-release-age=<days> exactly once: '${segment}'`,
            );
          }
          const major = nearestSetupNodeMajor(steps, index);
          if (!(major >= MIN_NODE_MAJOR)) {
            throw new Error(
              `${label}: job '${jobName}' npm install needs Node ${MIN_NODE_MAJOR} or later; npm before 11.10 ignores --min-release-age (setup-node major: ${major})`,
            );
          }
          checked++;
        }
      }
    });
  }
  return checked;
}

const GATED =
  "npm install --no-save --ignore-scripts --min-release-age=1 pa11y-ci@4.1.1";

/** One job: an optional setup-node step (node version) then the given run. */
function workflowWith(run: string, node: string | null = "26.15.1"): Workflow {
  const setup = node === null
    ? []
    : [{ uses: SETUP_NODE, with: { "node-version": node } }];
  return { jobs: { lint: { steps: [...setup, { run }] } } };
}

Deno.test("the a11y and markdown-lint npm installs hold back releases younger than a day", async () => {
  for (
    const path of [
      ".github/workflows/a11y.yml",
      ".github/workflows/markdown-lint.yml",
    ]
  ) {
    const { doc } = await loadWorkflow(path);
    assertEquals(assertNpmInstallsAgeGated(doc, path), 1);
  }
});

Deno.test("no workflow runs an npm install without the release-age gate", async () => {
  let checked = 0;
  for await (const entry of Deno.readDir(WORKFLOWS_DIR)) {
    if (!entry.isFile || !/\.ya?ml$/.test(entry.name)) continue;
    const { doc } = await loadWorkflow(`${WORKFLOWS_DIR}/${entry.name}`);
    checked += assertNpmInstallsAgeGated(doc, entry.name);
  }
  assert(checked > 0, "expected at least one gated npm install");
});

Deno.test("assertNpmInstallsAgeGated accepts gated install variants", () => {
  const variants = [
    GATED,
    "npm i -g --ignore-scripts --min-release-age=1 markdownlint-cli2@0.22.1",
    "npm -g install --ignore-scripts --min-release-age=1 markdownlint-cli2@0.22.1",
    "npm install -g --ignore-scripts markdownlint-cli2@0.22.1 --min-release-age=1",
    'npm install -g --min-release-age="1" x@1.0.0',
    "npm install \\\n  --ignore-scripts \\\n  --min-release-age=1 x@1.0.0",
    "set -euo pipefail\nnpm install --min-release-age=1 x@1.0.0",
    "npm install --min-release-age=7 x@1.0.0",
    'bash -c "npm install --min-release-age=1 x@1.0.0"',
    "env npm install --min-release-age=1 x@1.0.0",
    "/usr/local/bin/npm install --min-release-age=1 x@1.0.0",
    "# Several comment lines\n# above the step\nnpm install --min-release-age=1 x@1.0.0",
  ];
  for (const run of variants) {
    assertEquals(assertNpmInstallsAgeGated(workflowWith(run)), 1, run);
  }
});

Deno.test("assertNpmInstallsAgeGated rejects ungated install variants", () => {
  const variants = [
    "npm install --no-save --ignore-scripts pa11y-ci@4.1.1",
    "npm install -g --ignore-scripts markdownlint-cli2@0.22.1",
    "npm i --ignore-scripts x@1.0.0",
    "npm add x@1.0.0",
    "npm ci",
    "set -euo pipefail\nnpm install x@1.0.0",
    "npm install \\\n  --ignore-scripts x@1.0.0",
    "true && npm install x@1.0.0",
    'bash -c "npm install x@1.0.0"',
    "/usr/local/bin/npm install x@1.0.0",
    "npm install --min-release-age=0 x@1.0.0",
    "npm install --min-release-age= x@1.0.0",
    "npm install --min-release-age 1 x@1.0.0",
    "npm install x@1.0.0 # --min-release-age=1",
    "npm install x@1.0.0 -- --min-release-age=1",
    "npm install --min-release-age=1 --min-release-age-exclude=x x@1.0.0",
    "npm install --min-release-age=1 --min-release-age=0 x@1.0.0",
    "npm install --min-release-age=1 x@1.0.0\nnpm install y@1.0.0",
    "npm install --min-release-age=1 --before=2099-01-01 x@1.0.0",
    "npm install --min-release-age=1 --min-release-ag=0 x@1.0.0",
    "npm run helper $(npm install x@1.0.0)",
    'echo "$(npm install x@1.0.0)"',
  ];
  for (const run of variants) {
    assertThrows(
      () => assertNpmInstallsAgeGated(workflowWith(run)),
      Error,
      "must pass --min-release-age",
    );
  }
});

Deno.test("assertNpmInstallsAgeGated rejects npx and npm exec even with the flag", () => {
  const variants = [
    "npx pa11y-ci --config pa11yci.json",
    "npx --min-release-age=1 pa11y-ci",
    "npm exec --min-release-age=1 -- pa11y-ci",
    "npm x --min-release-age=1 pa11y-ci",
  ];
  for (const run of variants) {
    assertThrows(
      () => assertNpmInstallsAgeGated(workflowWith(run)),
      Error,
      "fetches at run time; run the installed binary instead",
    );
  }
});

Deno.test("assertNpmInstallsAgeGated ignores look-alikes", () => {
  const lookAlikes = [
    "npm --version",
    "command -v npm",
    "npm config get registry",
    "# npm install x",
    'echo "npm install x@1.0.0"',
    'printf "%s" "npm install x@1.0.0"',

    "./node_modules/.bin/pa11y-ci --config pa11yci.json",
    "cargo install cargo-audit --locked",
  ];
  for (const run of lookAlikes) {
    assertEquals(assertNpmInstallsAgeGated(workflowWith(run)), 0, run);
  }
  const usesOnly: Workflow = {
    jobs: { lint: { steps: [{ uses: SETUP_NODE }] } },
  };
  assertEquals(assertNpmInstallsAgeGated(usesOnly), 0);
});

Deno.test("assertNpmInstallsAgeGated needs a preceding setup-node on Node 26 or later", () => {
  assertThrows(
    () => assertNpmInstallsAgeGated(workflowWith(GATED, "22.24.0")),
    Error,
    "needs Node 26 or later",
  );
  assertThrows(
    () => assertNpmInstallsAgeGated(workflowWith(GATED, null)),
    Error,
    "needs Node 26 or later",
  );
  const setupAfter: Workflow = {
    jobs: {
      lint: {
        steps: [
          { run: GATED },
          { uses: SETUP_NODE, with: { "node-version": "26.15.1" } },
        ],
      },
    },
  };
  assertThrows(
    () => assertNpmInstallsAgeGated(setupAfter),
    Error,
    "needs Node 26 or later",
  );
  assertEquals(assertNpmInstallsAgeGated(workflowWith(GATED, "26.0.0")), 1);
});
