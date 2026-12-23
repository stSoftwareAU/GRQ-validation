// Tests that CI runs one exact, patched Node release (Issue #927).
//
// A floating `node-version: "lts/*"` let CI install Node 26.15.0, which has a
// critical V8 `JSON.parse` vulnerability. Every `actions/setup-node` step must
// name an exact release at or above its line's patched floor, and the next step
// must fail the job when a different Node is running.

import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  assertSetupNodePinned,
  loadWorkflow,
  type Workflow,
} from "./workflow_assertions.ts";

const WORKFLOWS_DIR = ".github/workflows";

function workflowWith(version: string, assertion?: string): Workflow {
  return {
    jobs: {
      lint: {
        steps: [
          { uses: "actions/setup-node@sha", with: { "node-version": version } },
          { run: assertion ?? `test "$(node --version)" = "v${version}"` },
        ],
      },
    },
  };
}

Deno.test("every setup-node step pins a patched Node and asserts it", async () => {
  let checked = 0;
  for await (const entry of Deno.readDir(WORKFLOWS_DIR)) {
    if (!entry.isFile || !/\.ya?ml$/.test(entry.name)) continue;
    const { doc } = await loadWorkflow(`${WORKFLOWS_DIR}/${entry.name}`);
    checked += assertSetupNodePinned(doc, entry.name);
  }
  assert(checked > 0, "expected at least one actions/setup-node step");
});

Deno.test("assertSetupNodePinned accepts a release at or above its floor", () => {
  for (const version of ["22.24.0", "24.24.1", "26.15.1", "26.16.0"]) {
    assertEquals(assertSetupNodePinned(workflowWith(version)), 1);
  }
});

Deno.test("assertSetupNodePinned rejects floating and vulnerable versions", () => {
  for (const version of ["lts/*", "26", "26.x", "26.15.0", "24.23.9"]) {
    assertThrows(() => assertSetupNodePinned(workflowWith(version)));
  }
});

Deno.test("assertSetupNodePinned rejects a missing or stale assertion", () => {
  const stale = 'test "$(node --version)" = "v26.15.0"';
  for (const run of ["npm install -g markdownlint-cli2", stale]) {
    assertThrows(() => assertSetupNodePinned(workflowWith("26.15.1", run)));
  }
});
