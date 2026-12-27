// Guards the Actions workflow lockfile, `.github/workflows/actions.lock`
// (Issue #937): it must match the `uses:` lines of every workflow that is not
// explicitly exempt, and the actionlint job must keep verifying it against
// GitHub. These tests are offline; `gh actions-lock --verify` in CI checks the
// recorded commits themselves.

import { assert, assertEquals, assertMatch, assertThrows } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";
import {
  commandSegments,
  loadWorkflow,
  type Workflow,
  workflowSteps,
} from "./workflow_assertions.ts";

const WORKFLOW_DIR = ".github/workflows";
const LOCK_PATH = `${WORKFLOW_DIR}/actions.lock`;
const GATE_PATH = `${WORKFLOW_DIR}/actionlint.yml`;

interface LockDependency {
  ref?: string;
  commit?: string;
  owner_id?: number;
  repo_id?: number;
  uses?: string[];
}

interface ActionsLock {
  version?: string;
  workflows?: Record<string, string[]>;
  dependencies?: Record<string, LockDependency>;
}

const SHA_RE = /^[0-9a-f]{40}$/;

/** Local and docker references are not recorded in the lockfile. */
function isLockable(uses: string): boolean {
  return !["./", "$/", "docker://"].some((prefix) => uses.startsWith(prefix));
}

/** Every way the lockfile disagrees with the workflows; empty when it agrees. */
function actionsLockProblems(
  lock: ActionsLock,
  workflows: Record<string, Workflow>,
  exempt: string[],
): string[] {
  const problems: string[] = [];
  const entries = lock.workflows ?? {};
  const dependencies = lock.dependencies ?? {};
  const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

  for (const [path, doc] of Object.entries(workflows)) {
    const entry = entries[path];
    if (exempt.includes(basename(path))) {
      if (entry) problems.push(`${path}: exempt workflow has a lock entry`);
      continue;
    }
    if (!entry) {
      problems.push(`${path}: no lock entry`);
      continue;
    }
    const used = new Set(
      workflowSteps(doc)
        .map((step) => step.uses)
        .filter((uses): uses is string => !!uses && isLockable(uses)),
    );
    for (const uses of used) {
      if (!entry.includes(uses)) {
        problems.push(`${path}: ${uses} is missing from its lock entry`);
      }
    }
    for (const key of entry) {
      if (!used.has(key)) {
        problems.push(`${path}: lock entry lists unused ${key}`);
      }
    }
  }
  for (const path of Object.keys(entries)) {
    if (!(path in workflows)) {
      problems.push(`${path}: lock entry for a missing workflow`);
    }
  }
  const names = Object.keys(workflows).map(basename);
  for (const name of exempt) {
    if (!names.includes(name)) {
      problems.push(`${name}: exempt workflow does not exist`);
    }
  }

  const referenced = new Set([
    ...Object.values(entries).flat(),
    ...Object.values(dependencies).flatMap((dep) => dep.uses ?? []),
  ]);
  for (const key of referenced) {
    if (!(key in dependencies)) {
      problems.push(`${key}: no dependencies entry`);
    }
  }
  for (const [key, dep] of Object.entries(dependencies)) {
    if (!referenced.has(key)) {
      problems.push(`${key}: dependencies entry is not referenced`);
    }
    const sha = key.slice(key.lastIndexOf("@") + 1);
    if (SHA_RE.test(sha) && dep.commit !== `sha1-${sha}`) {
      problems.push(`${key}: commit does not match the pinned SHA`);
    }
    if (!dep.ref || SHA_RE.test(dep.ref)) {
      problems.push(`${key}: ref must name a branch or tag`);
    }
  }
  return problems;
}

async function loadRepoWorkflows(): Promise<Record<string, Workflow>> {
  const workflows: Record<string, Workflow> = {};
  for await (const entry of Deno.readDir(WORKFLOW_DIR)) {
    if (!/\.ya?ml$/.test(entry.name)) continue;
    const path = `${WORKFLOW_DIR}/${entry.name}`;
    workflows[path] = (await loadWorkflow(path)).doc;
  }
  return workflows;
}

/** The exempt basenames, from the verify step that CI actually runs. */
async function loadExempt(): Promise<string[]> {
  const { doc } = await loadWorkflow(GATE_PATH);
  const value = workflowSteps(doc, "actionlint")
    .find((step) => step.env?.LOCK_EXEMPT !== undefined)?.env?.LOCK_EXEMPT;
  assert(value !== undefined, "verify step must declare LOCK_EXEMPT");
  return value.split(/\s+/).filter(Boolean);
}

Deno.test("actions.lock matches every non-exempt workflow", async () => {
  const lock = parseYaml(await Deno.readTextFile(LOCK_PATH)) as ActionsLock;
  assertEquals(
    actionsLockProblems(lock, await loadRepoWorkflows(), await loadExempt()),
    [],
  );
});

// The unlockable rust-toolchain commit is the only reason for an exemption.
Deno.test("every lock-exempt workflow still uses dtolnay/rust-toolchain", async () => {
  const workflows = await loadRepoWorkflows();
  for (const name of await loadExempt()) {
    const doc = workflows[`${WORKFLOW_DIR}/${name}`];
    assert(doc, `${name} must exist`);
    assert(
      workflowSteps(doc).some((step) =>
        step.uses?.startsWith("dtolnay/rust-toolchain@")
      ),
      `${name} no longer needs its lock exemption; lock it`,
    );
  }
});

const CHECKOUT = `actions/checkout@${"a".repeat(40)}`;
const COMPOSITE = "owner/composite@v1";
const NESTED = `owner/nested@${"b".repeat(40)}`;
const A = `${WORKFLOW_DIR}/a.yml`;
const EXEMPT = `${WORKFLOW_DIR}/exempt.yml`;

interface Fixture {
  lock: {
    version: string;
    workflows: Record<string, string[]>;
    dependencies: Record<string, LockDependency>;
  };
  workflows: Record<string, Workflow>;
  exempt: string[];
}

function fixture(): Fixture {
  return {
    lock: {
      version: "v0.0.3",
      workflows: { [A]: [CHECKOUT, COMPOSITE] },
      dependencies: {
        [CHECKOUT]: { ref: "v1.0.0", commit: `sha1-${"a".repeat(40)}` },
        [COMPOSITE]: {
          ref: "v1",
          commit: `sha1-${"c".repeat(40)}`,
          uses: [NESTED],
        },
        [NESTED]: { ref: "v2.0.0", commit: `sha1-${"b".repeat(40)}` },
      },
    },
    workflows: {
      [A]: {
        jobs: {
          build: {
            steps: [
              { uses: CHECKOUT },
              { uses: COMPOSITE },
              { uses: "./local" },
              { uses: "$/self" },
              { uses: "docker://alpine:3" },
              { run: "true" },
            ],
          },
        },
      },
      [EXEMPT]: { jobs: { build: { steps: [{ uses: CHECKOUT }] } } },
    },
    exempt: ["exempt.yml"],
  };
}

const MUTATIONS: [string, (f: Fixture) => void, string[]][] = [
  ["clean fixture", () => {}, []],
  [
    "new workflow",
    (f) => f.workflows[`${WORKFLOW_DIR}/new.yml`] = {},
    [`${WORKFLOW_DIR}/new.yml: no lock entry`],
  ],
  [
    "uses not recorded",
    (f) => f.workflows[A].jobs!.build.steps!.push({ uses: NESTED }),
    [`${A}: ${NESTED} is missing from its lock entry`],
  ],
  [
    "stale entry key",
    (f) => f.lock.workflows[A].push(NESTED),
    [`${A}: lock entry lists unused ${NESTED}`],
  ],
  [
    "deleted workflow",
    (f) => f.lock.workflows[`${WORKFLOW_DIR}/gone.yml`] = [CHECKOUT],
    [`${WORKFLOW_DIR}/gone.yml: lock entry for a missing workflow`],
  ],
  [
    "locked exempt workflow",
    (f) => f.lock.workflows[EXEMPT] = [CHECKOUT],
    [`${EXEMPT}: exempt workflow has a lock entry`],
  ],
  [
    "unknown exempt name",
    (f) => f.exempt.push("gone.yml"),
    ["gone.yml: exempt workflow does not exist"],
  ],
  [
    "unrecorded nested dependency",
    (f) => delete f.lock.dependencies[NESTED],
    [`${NESTED}: no dependencies entry`],
  ],
  [
    "orphan dependency",
    (f) =>
      f.lock.dependencies["owner/orphan@v1"] = { ref: "v1", commit: "sha1-x" },
    ["owner/orphan@v1: dependencies entry is not referenced"],
  ],
  [
    "commit differs from pin",
    (f) => f.lock.dependencies[CHECKOUT].commit = `sha1-${"d".repeat(40)}`,
    [`${CHECKOUT}: commit does not match the pinned SHA`],
  ],
  [
    "missing ref",
    (f) => delete f.lock.dependencies[CHECKOUT].ref,
    [`${CHECKOUT}: ref must name a branch or tag`],
  ],
  [
    "SHA as ref",
    (f) => f.lock.dependencies[CHECKOUT].ref = "a".repeat(40),
    [`${CHECKOUT}: ref must name a branch or tag`],
  ],
  [
    "no workflows map",
    (f) => delete (f.lock as ActionsLock).workflows,
    [
      `${A}: no lock entry`,
      `${CHECKOUT}: dependencies entry is not referenced`,
      `${COMPOSITE}: dependencies entry is not referenced`,
    ],
  ],
  [
    "no dependencies map",
    (f) => delete (f.lock as ActionsLock).dependencies,
    [
      `${CHECKOUT}: no dependencies entry`,
      `${COMPOSITE}: no dependencies entry`,
    ],
  ],
];

Deno.test("lockfile validator reports each kind of drift", () => {
  for (const [name, mutate, expected] of MUTATIONS) {
    const f = fixture();
    mutate(f);
    assertEquals(
      actionsLockProblems(f.lock, f.workflows, f.exempt),
      expected,
      name,
    );
  }
});

/**
 * True when the last command of `run` is the downloaded binary with exactly
 * `--verify`: the last command decides the step's result, so anything after it
 * can swallow a failed verification.
 */
function runsLockVerify(run: string): boolean {
  const last = commandSegments(run.replace(/^[ \t]*#.*$/gm, "")).at(-1) ?? "";
  const [command, ...args] = last.split(/\s+/).map((token) =>
    token.replace(/["']/g, "")
  );
  return command.endsWith("/gh-actions-lock") && args.includes("--verify");
}

function assertVerifiesActionsLock(doc: Workflow): void {
  assertEquals(
    doc.permissions,
    { contents: "read" },
    "workflow permissions must be exactly contents: read",
  );
  const steps = workflowSteps(doc, "actionlint");
  const installIndex = steps.findIndex((step) =>
    step.env?.ACTIONS_LOCK_VERSION !== undefined &&
    step.env?.ACTIONS_LOCK_SHA256 !== undefined
  );
  assert(installIndex >= 0, "job must have a gh-actions-lock install step");
  const install = steps[installIndex];
  assertMatch(
    install.env!.ACTIONS_LOCK_VERSION,
    /^\d+\.\d+\.\d+$/,
    "ACTIONS_LOCK_VERSION must be an exact release version",
  );
  assertMatch(
    install.env!.ACTIONS_LOCK_SHA256,
    /^[0-9a-f]{64}$/,
    "ACTIONS_LOCK_SHA256 must be a 64-char lower-case hex sha256",
  );
  assert(
    (install.run ?? "").includes("sha256sum -c"),
    "install step must verify the download with sha256sum -c",
  );

  const verify = steps.slice(installIndex + 1).find((step) =>
    runsLockVerify(step.run ?? "")
  ) as Record<string, unknown> | undefined;
  assert(verify, "a step after the install must run gh-actions-lock --verify");
  assertEquals(
    (verify.env as Record<string, string> | undefined)?.GH_TOKEN,
    "${{ github.token }}",
    "verify step GH_TOKEN must be the workflow token",
  );
  assertEquals(verify.if, undefined, "verify step must run unconditionally");
  assertEquals(
    verify["continue-on-error"],
    undefined,
    "verify step must block the job",
  );
  assert(
    doc.jobs?.actionlint?.env?.GH_TOKEN === undefined &&
      steps.every((step) =>
        step === verify || step.env?.GH_TOKEN === undefined
      ),
    "only the verify step may receive GH_TOKEN",
  );
}

Deno.test("actionlint job verifies actions.lock with a pinned gh-actions-lock", async () => {
  const { doc } = await loadWorkflow(GATE_PATH);
  assertVerifiesActionsLock(doc);
});

Deno.test("lockfile gate validator rejects a weakened gate", async () => {
  const { doc } = await loadWorkflow(GATE_PATH);
  assertVerifiesActionsLock(doc);

  type Step = Record<string, unknown> & { env: Record<string, string> };
  const assertRejects = (
    message: string,
    mutate: (install: Step, verify: Step, clone: Workflow) => void,
  ) => {
    const clone = structuredClone(doc);
    const steps = workflowSteps(clone, "actionlint") as unknown as Step[];
    const install = steps.find((step) => step.env?.ACTIONS_LOCK_VERSION);
    const verify = steps.find((step) => step.env?.LOCK_EXEMPT);
    assert(install && verify, "gate must have install and verify steps");
    mutate(install, verify, clone);
    assertThrows(() => assertVerifiesActionsLock(clone), Error, message);
  };

  assertRejects("permissions must be exactly", (_i, _v, clone) => {
    clone.permissions = { contents: "read", "pull-requests": "write" };
  });
  assertRejects("must have a gh-actions-lock install step", (install) => {
    delete install.env.ACTIONS_LOCK_SHA256;
  });
  assertRejects("must be an exact release version", (install) => {
    install.env.ACTIONS_LOCK_VERSION = "latest";
  });
  assertRejects("must be a 64-char lower-case hex sha256", (install) => {
    install.env.ACTIONS_LOCK_SHA256 = "abc";
  });
  assertRejects("with sha256sum -c", (install) => {
    install.run = String(install.run).replace("sha256sum -c", "sha256sum");
  });
  for (const flag of ["--verify-local", ""]) {
    assertRejects("must run gh-actions-lock --verify", (_i, verify) => {
      verify.run = String(verify.run).replace("--verify", flag);
    });
  }
  for (const swallow of [" || true", "; true", "\nexit 0"]) {
    assertRejects("must run gh-actions-lock --verify", (_i, verify) => {
      verify.run = String(verify.run).trimEnd() + swallow;
    });
  }
  assertRejects("must run gh-actions-lock --verify", (_i, _v, clone) => {
    clone.jobs!.actionlint.steps!.reverse();
  });
  assertRejects("must be the workflow token", (_i, verify) => {
    verify.env.GH_TOKEN = "${{ secrets.PAT }}";
  });
  assertRejects("must run unconditionally", (_i, verify) => {
    verify.if = "false";
  });
  assertRejects("must block the job", (_i, verify) => {
    verify["continue-on-error"] = true;
  });
  assertRejects("only the verify step may receive GH_TOKEN", (install) => {
    install.env.GH_TOKEN = "${{ github.token }}";
  });
  assertRejects(
    "only the verify step may receive GH_TOKEN",
    (_i, _v, clone) => {
      clone.jobs!.actionlint.env = { GH_TOKEN: "${{ github.token }}" };
    },
  );
});
