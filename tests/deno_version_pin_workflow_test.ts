// Tests that CI installs the exact Deno pinned in `.deno-version` (Deno
// migration phase 0, "freeze").
//
// Every `denoland/setup-deno` step must read `deno-version-file:
// .deno-version` rather than a floating `deno-version: v2.x`, so CI and the
// hosts run the same Deno and a move to a new one is a one-line change.

import { assert } from "@std/assert";
import {
  assertDenoVersionFilePin,
  assertSetupDenoReadsVersionFile,
  DENO_VERSION_FILE,
  loadWorkflow,
  stepIndexUsing,
  workflowSteps,
} from "./workflow_assertions.ts";

const WORKFLOWS_DIR = ".github/workflows";

async function listWorkflowFiles(): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(WORKFLOWS_DIR)) {
    if (
      entry.isFile &&
      (entry.name.endsWith(".yml") || entry.name.endsWith(".yaml"))
    ) {
      files.push(`${WORKFLOWS_DIR}/${entry.name}`);
    }
  }
  return files.sort();
}

Deno.test(".deno-version pins one exact Deno 2.9.x", async () => {
  assertDenoVersionFilePin(await Deno.readTextFile(DENO_VERSION_FILE));
});

Deno.test("every setup-deno step reads deno-version-file: .deno-version", async () => {
  let checked = 0;
  for (const file of await listWorkflowFiles()) {
    const { doc } = await loadWorkflow(file);
    checked += assertSetupDenoReadsVersionFile(doc, file);
  }
  assert(checked > 0, "expected at least one denoland/setup-deno step");
});

// deno-version-file is read from the workspace, so the repository must be
// checked out before setup-deno runs in the same job.
Deno.test("every job checks out the repository before setup-deno", async () => {
  for (const file of await listWorkflowFiles()) {
    const { doc } = await loadWorkflow(file);
    for (const job of Object.keys(doc.jobs ?? {})) {
      const steps = workflowSteps(doc, job);
      const setupDeno = stepIndexUsing(steps, "denoland/setup-deno@");
      if (setupDeno === -1) continue;
      const checkout = stepIndexUsing(steps, "actions/checkout@");
      assert(
        checkout !== -1 && checkout < setupDeno,
        `${file}: job '${job}' must check out the repo before setup-deno`,
      );
    }
  }
});
