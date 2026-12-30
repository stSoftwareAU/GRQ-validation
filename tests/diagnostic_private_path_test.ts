// Guards issue #783: no TypeScript file under scripts/ may cite internal
// source-file paths of the private upstream prediction/training repository.
//
// This public repository cannot point readers at files they are unable to see.
// The tests read the shipped script text, which is the artefact under test.

import { assert } from "@std/assert";

const SCRIPTS_DIR = "scripts";

/** Internal file names of the private upstream repository. */
const PRIVATE_SOURCE_FILES = [
  "LearnUtil.ts",
  "LearnUtilTypes.ts",
  "CoreFeatures.ts",
  "ScoreApp.ts",
];

async function scriptFiles(): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(SCRIPTS_DIR)) {
    if (entry.isFile && entry.name.endsWith(".ts")) {
      names.push(`${SCRIPTS_DIR}/${entry.name}`);
    }
  }
  names.sort();
  assert(names.length > 0, "expected TypeScript files under scripts/");
  return names;
}

Deno.test("scripts cite no private upstream source paths", async () => {
  for (const file of await scriptFiles()) {
    const text = await Deno.readTextFile(file);
    assert(
      !/GRQ\/src/.test(text),
      `${file} must not cite a private "GRQ/src/…" source path`,
    );
    for (const sourceFile of PRIVATE_SOURCE_FILES) {
      assert(
        !text.includes(sourceFile),
        `${file} must not name the private upstream source file "${sourceFile}"`,
      );
    }
  }
});

Deno.test("scripts cite no line numbers of private upstream sources", async () => {
  // e.g. "LearnUtilTypes.ts:19-39" or "ScoreApp.ts:473" — a `.ts` file name
  // followed by a line number is only ever an upstream citation here; this
  // repo's own scripts are referenced by path alone.
  for (const file of await scriptFiles()) {
    const text = await Deno.readTextFile(file);
    const match = text.match(/[\w/.]+\.ts:\d+/);
    assert(
      match === null,
      `${file} must not cite a source line number (found "${match?.[0]}")`,
    );
  }
});
