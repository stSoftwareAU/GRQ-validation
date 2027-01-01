import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { loadWorkflow, workflowSteps } from "./workflow_assertions.ts";

const lockedDependency = "fixture-dependency 1.0.0\n";
const newerDependency = "fixture-dependency 1.1.0\n";
const pinnedTool = "cargo-tarpaulin 0.39.0 (tool-dependency 1.0.0)\n";

async function runQuality(
  installed: boolean,
  fail = "",
  staleAt = "",
  reports = "valid",
  run?: string,
  installedVersion = "0.39.0",
) {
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
    try {
      await Deno.copyFile(
        "scripts/generate_coverage.sh",
        `${root}/scripts/generate_coverage.sh`,
      );
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    // A closed PATH prevents host Cargo, Deno or coverage tools being reached.
    for (
      const tool of ["find", "dirname", "grep", "env", "mktemp"]
    ) {
      await Deno.symlink(`/usr/bin/${tool}`, `${bin}/${tool}`);
    }
    for (const tool of ["cat", "rm", "chmod", "mkdir"]) {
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
version=0.99.0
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
    printf '#!/bin/bash\\nif [ "\${1:-}" = --version ]; then echo "tarpaulin %s"; else echo "cargo-tarpaulin %s (tool-dependency %s)"; fi\\n' \
      "$version" "$version" "$dependency" > "$TOOL_ARTIFACT"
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
      output=.coverage
      formats=
      engine=auto
      previous=
      for arg in "$@"; do
        [ "$previous" != --output-dir ] || output="$arg"
        [ "$previous" != --engine ] || engine="$arg"
        case "$arg" in Html|Xml) formats="$formats $arg" ;; esac
        previous="$arg"
      done
      if [ "$REPORTS" = parser ]; then
        echo 'consistency check for reading counts failed' >&2
        echo 'parser failure: Nom(Satisfy)' >&2
        exit 1
      fi
      # The LLVM 23 fixture needs a compatible parser and an explicit engine.
      case "$(cat artifacts/tool-version):$engine" in
        'cargo-tarpaulin 0.39.0 (tool-dependency 1.0.0):llvm') ;;
        *) echo 'parser failure: Nom(Satisfy)' >&2; exit 1 ;;
      esac
      mkdir -p "$output"
      for format in $formats; do
        case "$format:$REPORTS" in
          Html:valid|Html:missing-xml|Html:empty-xml|Html:zero-xml)
            echo '<html><script>' > "$output/tarpaulin-report.html"
            echo 'var data = {"files":[{"path":["src","lib.rs"],"content":"fn main() {}","traces":[{"line":1,"stats":{"Line":1}}],"covered":1,"coverable":1}]};' >> "$output/tarpaulin-report.html"
            echo '</script></html>' >> "$output/tarpaulin-report.html" ;;
          Xml:valid|Xml:missing-html|Xml:empty-html|Xml:zero-html)
            echo '<coverage lines-valid="1" lines-covered="1"><packages><package name="grq-validation"><classes><class name="lib" filename="src/lib.rs"><lines><line number="1" hits="1"/></lines></class></classes></package></packages></coverage>' > "$output/cobertura.xml" ;;
          Html:zero-html) : > "$output/tarpaulin-report.html" ;;
          Xml:zero-xml) : > "$output/cobertura.xml" ;;
          Html:empty-html)
            echo 'var data = {"files":[]};' > "$output/tarpaulin-report.html"
            echo 'var previousData = {"files":[{"coverable":5}]};' >> "$output/tarpaulin-report.html" ;;
          Xml:empty-xml)
            echo '<coverage lines-valid="0" lines-covered="0"><packages/></coverage>' > "$output/cobertura.xml" ;;
        esac
      done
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
      await writeTool(
        "cargo-tarpaulin",
        `
if [ "\${1:-}" = --version ]; then
  echo 'tarpaulin ${installedVersion}'
else
  echo 'cargo-tarpaulin ${installedVersion} (tool-dependency 1.0.0)'
fi
`,
      );
    }
    // Old reports are deliberately valid: existence alone must not pass.
    for (const dir of [".coverage", "coverage"]) {
      await Deno.mkdir(`${root}/${dir}`);
      await Deno.writeTextFile(
        `${root}/${dir}/tarpaulin-report.html`,
        'var data = {"files":[{"coverable":5}]};',
      );
      await Deno.writeTextFile(
        `${root}/${dir}/cobertura.xml`,
        '<coverage lines-valid="5"><line number="1" hits="1"/></coverage>',
      );
    }
    const result = await new Deno.Command("/bin/bash", {
      args: run ? ["-c", run] : ["quality.sh"],
      cwd: root,
      clearEnv: true,
      env: {
        PATH: bin,
        TMPDIR: root,
        TOOL_ARTIFACT: toolArtifact,
        FAIL_CARGO: fail,
        STALE_AT: staleAt,
        REPORTS: reports,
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
      reports: await Promise.all(
        ["tarpaulin-report.html", "cobertura.xml"].map(async (file) => {
          try {
            return await Deno.readTextFile(
              `${root}/${run ? "coverage" : ".coverage"}/${file}`,
            );
          } catch (error) {
            if (!(error instanceof Deno.errors.NotFound)) throw error;
            return null;
          }
        }),
      ),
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

Deno.test("coverage validates fresh HTML and XML locally and in CI", async () => {
  const { doc } = await loadWorkflow(".github/workflows/ci.yml");
  const generation = workflowSteps(doc, "coverage").find((s) =>
    s.name === "Generate test coverage"
  );
  assert(generation?.run, "CI coverage generation must exist");
  for (const run of [undefined, generation.run]) {
    const success = await runQuality(true, "", "", "valid", run);
    assertEquals(success.code, 0, success.output);
    assertStringIncludes(success.output, "Coverage reports generated:");
    assertStringIncludes(success.reports[0]!, '"coverable":1');
    assertStringIncludes(success.reports[1]!, 'lines-valid="1"');
    for (
      const reports of [
        "parser",
        "missing-html",
        "missing-xml",
        "stale",
        "empty-html",
        "empty-xml",
        "zero-html",
        "zero-xml",
      ]
    ) {
      const result = await runQuality(true, "", "", reports, run);
      assertEquals(result.code, run ? 1 : 0, result.output);
      assert(
        !result.output.includes("Coverage reports generated:"),
        result.output,
      );
      assert(
        !result.output.includes("Coverage report available in:"),
        result.output,
      );
      if (reports === "parser") {
        assertStringIncludes(result.output, "parser failure: Nom(Satisfy)");
        assertEquals(result.reports, [null, null]);
      } else {
        const file = reports.endsWith("xml")
          ? "cobertura.xml"
          : "tarpaulin-report.html";
        assertStringIncludes(
          result.output,
          `Missing or empty coverage data: ${
            run ? "coverage" : ".coverage"
          }/${file}`,
        );
      }
      if (!run) {
        assertStringIncludes(
          result.output,
          "Coverage generation failed, continuing...",
        );
        assertEquals(result.artifacts["deno-tests"], "Deno tests passed\n");
      }
    }
  }
});

Deno.test("quality.sh replaces an incompatible preinstalled coverage tool", async () => {
  const result = await runQuality(true, "", "", "valid", undefined, "0.35.4");
  assertEquals(result.code, 0, result.output);
  assertEquals(result.artifacts["tool-version"], pinnedTool);
  assertStringIncludes(result.output, "Coverage reports generated:");
});
