// Unit tests for the shared workflow assertions helper (Issue #202).
//
// These exercise the real helper functions with synthetic inputs to prove the
// structured matchers behave as intended — in particular that `invokesTool`
// tolerates the behaviour-preserving edits (flag reordering, line
// continuation, extra flags) that previously broke the source-text greps,
// while still failing when the tool is genuinely absent.

import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  assertActionsPinnedToSha,
  assertDenoDependencyCache,
  assertDenoVersionFilePin,
  assertJobEnvironment,
  assertPullRequestRunsOnMilestone,
  assertSetupDenoReadsVersionFile,
  branchFilterMatches,
  commandSegments,
  invokesTool,
  stepIndexInvoking,
  stepIndexUsing,
  triggerBranches,
  type Workflow,
  workflowSteps,
  workflowTriggers,
} from "./workflow_assertions.ts";

Deno.test("assertJobEnvironment accepts scalar, flow and multiline bindings", () => {
  for (
    const binding of [
      "environment: production",
      'environment: "production" # deployment policy',
      "environment: {name: production}",
      "environment:\n      # The policy applies to this job.\n      name: production\n      url: https://example.com",
    ]
  ) {
    const doc = parseYaml(`jobs:\n  deploy-pages:\n    ${binding}`) as Workflow;
    assertJobEnvironment(doc, "deploy-pages", "production");
  }
});

Deno.test("assertJobEnvironment rejects absent, incorrect and look-alike bindings", () => {
  for (
    const binding of [
      "runs-on: ubuntu-latest",
      "# environment: production\n    environment: staging",
      "environment: github-pages",
      "environment: {name: staging, url: https://production.example.com}",
      "environment: {}",
      "environment: null",
      "environment: false",
      "environment: ${{ vars.DEPLOY_ENVIRONMENT }}",
      "env: {environment: production}",
      "steps:\n      - run: |\n          echo environment: production",
    ]
  ) {
    const doc = parseYaml(`jobs:\n  deploy-pages:\n    ${binding}`) as Workflow;
    assertThrows(
      () => assertJobEnvironment(doc, "deploy-pages", "production"),
      Error,
      "deploy-pages must bind to the production Environment",
    );
    doc.jobs!["deploy-pages"].environment = "production";
    assertJobEnvironment(doc, "deploy-pages", "production");
  }
});

Deno.test("assertJobEnvironment refuses a missing job even when another job binds", () => {
  const doc = parseYaml(
    "jobs:\n  other:\n    environment: production",
  ) as Workflow;
  assertThrows(
    () => assertJobEnvironment(doc, "deploy-pages", "production"),
    Error,
    "deploy-pages job must exist",
  );
  assertJobEnvironment(doc, "other", "production");
});

Deno.test("commandSegments joins line continuations and splits separators", () => {
  const script = "deno run --allow-read \\\n  helpers/gate.ts; echo done && ls";
  assertEquals(commandSegments(script), [
    "deno run --allow-read helpers/gate.ts",
    "echo done",
    "ls",
  ]);
});

Deno.test("commandSegments drops blank lines", () => {
  assertEquals(commandSegments("\n\n  \n"), []);
});

Deno.test("invokesTool matches a bare tool invocation", () => {
  const steps = [{ run: "deno lint" }];
  assert(invokesTool(steps, "deno", { subcommand: "lint" }));
});

Deno.test("invokesTool tolerates flag reordering and extra flags", () => {
  // `--check` before the subcommand operand still counts; a source-text grep
  // for `deno fmt --check` would have failed here.
  const steps = [{ run: "deno fmt --config deno.json --check src/" }];
  assert(invokesTool(steps, "deno", { subcommand: "fmt", args: ["--check"] }));
});

Deno.test("invokesTool matches name=value flags by name", () => {
  const steps = [{
    run: "deno test --allow-read --coverage=cov_profile tests/*.ts",
  }];
  assert(
    invokesTool(steps, "deno", { subcommand: "test", args: ["--coverage"] }),
  );
});

Deno.test("invokesTool follows line continuations across a step", () => {
  const steps = [{
    run:
      "deno run --allow-read --allow-net \\\n  helpers/bump_quarantine_gate.ts origin/main",
  }];
  assert(
    invokesTool(steps, "deno", {
      subcommand: "run",
      args: ["helpers/bump_quarantine_gate.ts", "--allow-net"],
    }),
  );
});

Deno.test("invokesTool detects a tool invoked via npx", () => {
  const steps = [{ run: "npx pa11y-ci --config pa11yci.json" }];
  assert(invokesTool(steps, "pa11y-ci"));
});

Deno.test("invokesTool returns false when the tool is absent", () => {
  const steps = [{ run: "deno lint" }];
  assertFalse(invokesTool(steps, "cargo"));
});

Deno.test("invokesTool returns false on subcommand mismatch", () => {
  const steps = [{ run: "deno fmt --check" }];
  assertFalse(invokesTool(steps, "deno", { subcommand: "lint" }));
});

Deno.test("invokesTool returns false when a required arg is missing", () => {
  const steps = [{ run: "deno test tests/*.ts" }];
  assertFalse(
    invokesTool(steps, "deno", { subcommand: "test", args: ["--coverage"] }),
  );
});

Deno.test("invokesTool checks each step independently", () => {
  // A tool in one step and its subcommand in another must not cross-match.
  const steps = [{ run: "cargo build" }, { run: "audit something" }];
  assertFalse(invokesTool(steps, "cargo", { subcommand: "audit" }));
});

Deno.test("stepIndexInvoking returns the matching step index", () => {
  const steps = [
    { run: "echo hi" },
    { run: "cargo cyclonedx --format json" },
    { run: "echo bye" },
  ];
  assertEquals(
    stepIndexInvoking(steps, "cargo", { subcommand: "cyclonedx" }),
    1,
  );
  assertEquals(stepIndexInvoking(steps, "cargo", { subcommand: "audit" }), -1);
});

Deno.test("stepIndexUsing finds an action by ref prefix", () => {
  const steps = [
    { uses: "actions/checkout@abc" },
    { uses: "actions/upload-artifact@def" },
  ];
  assertEquals(stepIndexUsing(steps, "actions/upload-artifact@"), 1);
  assertEquals(stepIndexUsing(steps, "codecov/"), -1);
});

Deno.test("workflowSteps collects all steps or a single job's steps", () => {
  const doc: Workflow = {
    jobs: {
      a: { steps: [{ run: "one" }] },
      b: { steps: [{ run: "two" }, { run: "three" }] },
    },
  };
  assertEquals(workflowSteps(doc).length, 3);
  assertEquals(workflowSteps(doc, "b").length, 2);
  assertEquals(workflowSteps(doc, "missing"), []);
});

Deno.test("workflowTriggers accepts the YAML boolean-true `on` key", () => {
  const truthy = { true: { pull_request: {} } } as unknown as Workflow;
  const triggers = workflowTriggers(truthy);
  assert(triggers && "pull_request" in triggers);
});

Deno.test("assertActionsPinnedToSha passes for 40-char SHAs", () => {
  const text = [
    "      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10",
    "      - uses: denoland/setup-deno@667a34cdef165d8d2b2e98dde39547c9daac7282",
  ].join("\n");
  assertActionsPinnedToSha(text);
});

Deno.test("assertActionsPinnedToSha throws on a floating tag", () => {
  const text = "      - uses: actions/checkout@v4";
  assertThrows(
    () => assertActionsPinnedToSha(text),
    Error,
    "not pinned",
  );
});

Deno.test("assertActionsPinnedToSha throws when no actions are present", () => {
  assertThrows(
    () => assertActionsPinnedToSha("name: no actions here\n"),
    Error,
    "at least one action",
  );
});

// Branch-filter semantics (Issue #788). GitHub Actions filter patterns treat
// `*` as "any character except `/`", so a `branches: ["*"]` filter silently
// skips every pull request whose base is `milestone/<slug>`. These exercise
// the real matcher with synthetic filters.
Deno.test("branchFilterMatches treats an absent filter as every branch", () => {
  assert(branchFilterMatches(undefined, "milestone/star-filter"));
  assert(branchFilterMatches(undefined, "main"));
});

Deno.test("branchFilterMatches: `*` does not match a slash", () => {
  assert(branchFilterMatches(["*"], "main"));
  assertFalse(branchFilterMatches(["*"], "milestone/star-filter"));
});

Deno.test("branchFilterMatches: `**` matches across slashes", () => {
  assert(branchFilterMatches(["milestone/**"], "milestone/star-filter"));
  assert(branchFilterMatches(["milestone/**"], "milestone/a/b"));
  assertFalse(branchFilterMatches(["milestone/**"], "main"));
});

Deno.test("branchFilterMatches: single-level glob stops at a nested slash", () => {
  assert(branchFilterMatches(["milestone/*"], "milestone/star-filter"));
  assertFalse(branchFilterMatches(["milestone/*"], "milestone/a/b"));
});

Deno.test("branchFilterMatches honours exclusion patterns", () => {
  assertFalse(branchFilterMatches(["**", "!milestone/**"], "milestone/x"));
  assert(branchFilterMatches(["**", "!milestone/**"], "main"));
});

Deno.test("branchFilterMatches treats dots and dashes literally", () => {
  assert(branchFilterMatches(["release-1.2"], "release-1.2"));
  assertFalse(branchFilterMatches(["release-1.2"], "release-1x2"));
});

Deno.test("triggerBranches reports absent, unfiltered and filtered triggers", () => {
  const doc = {
    on: { pull_request: { branches: ["main"] }, push: null },
  } as unknown as Workflow;
  assertEquals(triggerBranches(doc, "pull_request"), ["main"]);
  assertEquals(triggerBranches(doc, "push"), undefined);
  assertEquals(triggerBranches(doc, "schedule"), null);
});

Deno.test("assertPullRequestRunsOnMilestone accepts a milestone-aware filter", () => {
  const doc = {
    on: { pull_request: { branches: ["*", "milestone/**"] } },
  } as unknown as Workflow;
  assertPullRequestRunsOnMilestone(doc);
});

Deno.test("assertPullRequestRunsOnMilestone accepts an unfiltered pull_request trigger", () => {
  const doc = { on: { pull_request: null } } as unknown as Workflow;
  assertPullRequestRunsOnMilestone(doc);
});

Deno.test("assertPullRequestRunsOnMilestone rejects a `*`-only filter", () => {
  const doc = {
    on: { pull_request: { branches: ["*"] } },
  } as unknown as Workflow;
  assertThrows(
    () => assertPullRequestRunsOnMilestone(doc),
    Error,
    "does not match",
  );
});

Deno.test("assertPullRequestRunsOnMilestone rejects a missing pull_request trigger", () => {
  const doc = { on: { push: { branches: ["main"] } } } as unknown as Workflow;
  assertThrows(
    () => assertPullRequestRunsOnMilestone(doc),
    Error,
    "must trigger on pull_request",
  );
});

// --- Deno version pin (Deno migration phase 0) ----------------------------

const SETUP_DENO =
  "denoland/setup-deno@22d081ff2d3a40755e97629de92e3bcbfa7cf2ed";

function denoWorkflow(withInput: Record<string, unknown>): Workflow {
  return {
    jobs: {
      build: {
        steps: [
          { uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" },
          { uses: SETUP_DENO, with: withInput },
        ],
      },
    },
  };
}

Deno.test("assertSetupDenoReadsVersionFile passes for deno-version-file", () => {
  const doc = denoWorkflow({ "deno-version-file": ".deno-version" });
  assertEquals(assertSetupDenoReadsVersionFile(doc), 1);
});

Deno.test("assertSetupDenoReadsVersionFile throws on a floating deno-version", () => {
  assertThrows(
    () =>
      assertSetupDenoReadsVersionFile(denoWorkflow({ "deno-version": "v2.x" })),
    Error,
    "must not set deno-version",
  );
});

Deno.test("assertSetupDenoReadsVersionFile throws when both inputs are set", () => {
  const doc = denoWorkflow({
    "deno-version": "2.9.9",
    "deno-version-file": ".deno-version",
  });
  assertThrows(
    () => assertSetupDenoReadsVersionFile(doc),
    Error,
    "must not set deno-version",
  );
});

Deno.test("assertSetupDenoReadsVersionFile throws when no version input is set", () => {
  assertThrows(
    () => assertSetupDenoReadsVersionFile(denoWorkflow({})),
    Error,
    "deno-version-file",
  );
});

Deno.test("assertSetupDenoReadsVersionFile counts zero for a Deno-free workflow", () => {
  assertEquals(assertSetupDenoReadsVersionFile({ jobs: {} }), 0);
});

Deno.test("assertDenoVersionFilePin accepts one exact 2.9.x and a newline", () => {
  assertDenoVersionFilePin("2.9.9\n");
});

Deno.test("assertDenoVersionFilePin rejects ranges, prefixes and other lines", () => {
  for (
    const bad of [
      "v2.x\n",
      "v2.9.9\n",
      "2.9.9",
      "2.9\n",
      "2.10.0\n",
      "2.9.9\n2.9.8\n",
    ]
  ) {
    assertThrows(() => assertDenoVersionFilePin(bad), Error, "exact 2.9.x");
  }
});

Deno.test("Deno cache validator accepts YAML layouts and rejects broken cache contracts", () => {
  const yaml = `jobs:
  quality:
    env: {DENO_DIR: "\${{ github.workspace }}/.deno-cache"}
    steps:
      - uses: denoland/setup-deno@pin
      # Multiple comment lines and a name must not affect step ordering.
      # The parsed inputs govern the cache.
      - name: Restore dependencies
        uses: actions/cache@pin
        with:
          path: \${{ env.DENO_DIR }}
          key: deno-\${{ runner.os }}-\${{ hashFiles('deno.lock') }}
          restore-keys: |
            deno-\${{ runner.os }}-
      - name: Check
        run: |
          set -euo pipefail
          deno check \\
            helpers/server.ts
`;
  const control = parseYaml(yaml) as Workflow;
  assertDenoDependencyCache(control, "quality");
  const cases: Array<[string, (doc: Workflow) => void]> = [
    ["job must exist", (doc) => {
      delete doc.jobs?.quality;
    }],
    ["job DENO_DIR", (doc) => {
      delete doc.jobs!.quality.env!.DENO_DIR;
    }],
    ["job DENO_DIR", (doc) => {
      doc.jobs!.quality.env!.DENO_DIR = "~/.cache/deno";
    }],
    ["setup-deno must exist", (doc) => {
      doc.jobs!.quality.steps!.shift();
    }],
    ["Deno cache must exist", (doc) => {
      doc.jobs!.quality.steps!.splice(1, 1);
    }],
    ["cache must immediately follow", (doc) => {
      doc.jobs!.quality.steps!.splice(1, 0, { run: "echo setup" });
    }],
    ["cache must be unconditional", (doc) => {
      doc.jobs!.quality.steps![1].if = "false";
    }],
    ["cache path must use DENO_DIR", (doc) => {
      doc.jobs!.quality.steps![1].with!.path = "~/.cache/deno";
    }],
    ["cache key must hash deno.lock", (doc) => {
      doc.jobs!.quality.steps![1].with!.key = "deno-linux";
    }],
    ["cache restore prefix", (doc) => {
      doc.jobs!.quality.steps![1].with!["restore-keys"] = "deno-";
    }],
    ["effective DENO_DIR", (doc) => {
      doc.jobs!.quality.steps![1].env = { DENO_DIR: "/cache-other" };
    }],
    ["effective DENO_DIR", (doc) => {
      doc.jobs!.quality.steps![2].env = { DENO_DIR: "/run-other" };
    }],
    ["cache must precede Deno commands", (doc) => {
      doc.jobs!.quality.steps!.unshift({ run: "deno cache helpers/server.ts" });
    }],
    ["job must invoke Deno", (doc) => {
      doc.jobs!.quality.steps![2].run = "echo done";
    }],
  ];
  for (const [message, change] of cases) {
    const doc = structuredClone(control);
    change(doc);
    assertThrows(
      () => assertDenoDependencyCache(doc, "quality"),
      Error,
      message,
    );
  }
  // Identical step overrides and unrelated commands before setup are safe.
  const allowed = structuredClone(control);
  allowed.jobs!.quality.steps!.unshift({ run: "echo preparing" });
  allowed.jobs!.quality.steps![3].env = { ...allowed.jobs!.quality.env };
  assertDenoDependencyCache(allowed, "quality");
});
