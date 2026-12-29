import { assert, assertEquals, assertStringIncludes } from "@std/assert";

const lockedDependency = "fixture-dependency 1.0.0\n";
const newerDependency = "fixture-dependency 1.1.0\n";
const pinnedTool = "cargo-tarpaulin 0.35.4 (tool-dependency 1.0.0)\n";

async function runQuality(installed: boolean, fail = "", staleAt = "") {
  const root = await Deno.makeTempDir({ prefix: "quality-cargo-" });
  try {
    const bin = `${root}/bin`;
    await Deno.mkdir(bin);
    await Deno.mkdir(`${root}/scripts`);
    await Deno.mkdir(`${root}/tests`);
    await Deno.copyFile("quality.sh", `${root}/quality.sh`);
    await Deno.copyFile(
      "scripts/check_hermetic_tests.sh",
      `${root}/scripts/check_hermetic_tests.sh`,
    );
    await Deno.chmod(`${root}/scripts/check_hermetic_tests.sh`, 0o755);
    // A closed PATH prevents host Cargo, Deno or coverage tools being reached.
    for (
      const tool of ["find", "dirname", "grep", "env", "mktemp"]
    ) {
      await Deno.symlink(`/usr/bin/${tool}`, `${bin}/${tool}`);
    }
    for (const tool of ["cat", "rm", "chmod"]) {
      await Deno.symlink(`/bin/${tool}`, `${bin}/${tool}`);
    }
    await Deno.symlink("/bin/bash", `${bin}/bash`);
    const writeTool = async (name: string, body: string) => {
      await Deno.writeTextFile(
        `${bin}/${name}`,
        "#!/bin/bash\nset -eu\n" + body,
      );
      await Deno.chmod(`${bin}/${name}`, 0o755);
    };
    await Deno.mkdir(`${root}/artifacts`);
    await Deno.writeTextFile(`${root}/Cargo.lock`, lockedDependency);
    // The boundary models a registry with a reviewed and a newer release.
    // Healthy resolution retains the lock; stale manifests require a refresh.
    await Deno.writeTextFile(`${root}/registry-latest`, newerDependency);
    await writeTool(
      "cargo",
      `
stage="$1"
for arg in "$@"; do
  case "$1:$arg" in
    clippy:--tests) stage=clippy-tests ;;
    test:--test) stage=hermetic-tests ;;
  esac
done
if [ "$stage" = "$FAIL_CARGO" ]; then
  echo "fixture Cargo failure: $FAIL_CARGO" >&2
  exit 42
fi
locked=false
version=0.36.0
previous=
for arg in "$@"; do
  [ "$arg" != --locked ] || locked=true
  [ "$previous" != --version ] || version="$arg"
  previous="$arg"
done
case "$1" in
  clean) rm -f artifacts/* ;;
  update) cat registry-latest > Cargo.lock ;;
  install)
    [ "$2" = cargo-tarpaulin ] || exit 44
    dependency=1.1.0
    if "$locked"; then dependency=1.0.0; fi
    printf '#!/bin/bash\\necho "cargo-tarpaulin %s (tool-dependency %s)"\\n' \
      "$version" "$dependency" > "$TOOL_ARTIFACT"
    chmod +x "$TOOL_ARTIFACT"
    ;;
  clippy|check|test|build|tarpaulin)
    if [ "$stage" = "$STALE_AT" ]; then
      # Model a manifest change that needs the newer registry dependency.
      if "$locked"; then
        echo "fixture Cargo error: lockfile needs refresh" >&2
        exit 43
      fi
      cat registry-latest > Cargo.lock
    fi
    if [ "$1" = tarpaulin ]; then
      "$TOOL_ARTIFACT" > artifacts/tool-version
    fi
    cat Cargo.lock > "artifacts/$stage"
    if [ "$1" = test ]; then echo "running 1 test"; fi
    ;;
esac
`,
    );
    // Validation products stand in for test results and checked output.
    await writeTool(
      "deno",
      `
case "$1" in
  test) echo 'Deno tests passed' > artifacts/deno-tests ;;
  check) echo 'Deno types valid' > artifacts/deno-types ;;
esac
`,
    );
    await writeTool("git", '[ "$*" = "status --porcelain" ]\n');
    const toolArtifact = `${bin}/cargo-tarpaulin`;
    if (installed) {
      await writeTool("cargo-tarpaulin", `echo '${pinnedTool.trim()}'\n`);
    }
    const result = await new Deno.Command("/bin/bash", {
      args: ["quality.sh"],
      cwd: root,
      clearEnv: true,
      env: {
        PATH: bin,
        TMPDIR: root,
        TOOL_ARTIFACT: toolArtifact,
        FAIL_CARGO: fail,
        STALE_AT: staleAt,
      },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    const artifacts: Record<string, string> = {};
    for await (const entry of Deno.readDir(`${root}/artifacts`)) {
      artifacts[entry.name] = await Deno.readTextFile(
        `${root}/artifacts/${entry.name}`,
      );
    }
    return {
      code: result.code,
      output: new TextDecoder().decode(result.stdout) +
        new TextDecoder().decode(result.stderr),
      lockfile: await Deno.readTextFile(`${root}/Cargo.lock`),
      artifacts,
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("quality.sh honours Cargo.lock with installed and missing coverage tools", async () => {
  for (const installed of [true, false]) {
    const result = await runQuality(installed);
    assertEquals(result.code, 0, result.output);
    assertEquals(result.lockfile, lockedDependency);
    for (
      const artifact of [
        "clippy",
        "clippy-tests",
        "check",
        "test",
        "hermetic-tests",
        "build",
        "tarpaulin",
      ]
    ) {
      assertEquals(result.artifacts[artifact], lockedDependency, artifact);
    }
    assertEquals(result.artifacts["tool-version"], pinnedTool);
    assertStringIncludes(result.output, "Hermetic integration tests verified.");
    assertStringIncludes(
      result.output,
      "Quality checks completed successfully!",
    );
    assertEquals(result.artifacts["deno-tests"], "Deno tests passed\n");
    assertEquals(result.artifacts["deno-types"], "Deno types valid\n");
  }
});

Deno.test("quality.sh propagates blocking Cargo failures", async () => {
  for (
    const fail of [
      "clean",
      "fmt",
      "clippy",
      "clippy-tests",
      "check",
      "test",
      "hermetic-tests",
      "install",
      "build",
    ]
  ) {
    const result = await runQuality(false, fail);
    assertEquals(
      result.code,
      fail === "hermetic-tests" ? 1 : 42,
      result.output,
    );
    assertStringIncludes(result.output, `fixture Cargo failure: ${fail}`);
    assertEquals(result.artifacts["deno-tests"], undefined);
    assertEquals(result.artifacts["deno-types"], undefined);
    assert(!result.output.includes("Quality checks completed successfully!"));
  }
});

Deno.test("quality.sh preserves non-blocking coverage generation failure", async () => {
  const result = await runQuality(true, "tarpaulin");
  assertEquals(result.code, 0, result.output);
  assertStringIncludes(result.output, "fixture Cargo failure: tarpaulin");
  assertStringIncludes(
    result.output,
    "Coverage generation failed, continuing...",
  );
  assertEquals(result.artifacts.build, lockedDependency);
  assertEquals(result.artifacts.tarpaulin, undefined);
  assertEquals(result.artifacts["deno-tests"], "Deno tests passed\n");
  assertStringIncludes(result.output, "Quality checks completed successfully!");
});

Deno.test("quality.sh preserves stale lockfiles across resolution failures", async () => {
  for (
    const stage of [
      "clippy",
      "clippy-tests",
      "check",
      "test",
      "hermetic-tests",
      "build",
      "tarpaulin",
    ]
  ) {
    const result = await runQuality(true, "", stage);
    assertEquals(result.lockfile, lockedDependency, stage);
    assertStringIncludes(
      result.output,
      "fixture Cargo error: lockfile needs refresh",
    );
    if (stage === "tarpaulin") {
      assertEquals(result.code, 0, result.output);
      assertStringIncludes(
        result.output,
        "Coverage generation failed, continuing...",
      );
      assertEquals(result.artifacts.build, lockedDependency);
      assertEquals(result.artifacts.tarpaulin, undefined);
    } else {
      assertEquals(
        result.code,
        stage === "hermetic-tests" ? 1 : 43,
        result.output,
      );
      assertEquals(result.artifacts["deno-tests"], undefined);
      assert(!result.output.includes("Quality checks completed successfully!"));
    }
  }
});
