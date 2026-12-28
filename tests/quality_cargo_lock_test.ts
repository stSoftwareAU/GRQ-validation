import { assert, assertEquals, assertStringIncludes } from "@std/assert";

async function runQuality(installed: boolean, fail = "") {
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
    for (const tool of ["cat", "rm"]) {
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
    await writeTool(
      "cargo",
      `
printf '%s\t' "$@" >> "$CARGO_LOG"
printf '\n' >> "$CARGO_LOG"
case "$*" in
  "$FAIL_CARGO"*)
    if [ -n "$FAIL_CARGO" ]; then
      echo "fixture Cargo failure: $FAIL_CARGO" >&2
      exit 42
    fi
    ;;
esac
if [ "$1" = test ]; then echo "running 1 test"; fi
`,
    );
    await writeTool("deno", 'printf "%s\n" "$*" >> "$DENO_LOG"\n');
    await writeTool("git", '[ "$*" = "status --porcelain" ]\n');
    if (installed) await writeTool("cargo-tarpaulin", "exit 0\n");
    await Deno.writeTextFile(`${root}/cargo.log`, "");
    await Deno.writeTextFile(`${root}/deno.log`, "");
    const result = await new Deno.Command("/bin/bash", {
      args: ["quality.sh"],
      cwd: root,
      clearEnv: true,
      env: {
        PATH: bin,
        TMPDIR: root,
        CARGO_LOG: `${root}/cargo.log`,
        DENO_LOG: `${root}/deno.log`,
        FAIL_CARGO: fail,
      },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    return {
      code: result.code,
      output: new TextDecoder().decode(result.stdout) +
        new TextDecoder().decode(result.stderr),
      cargo: (await Deno.readTextFile(`${root}/cargo.log`)).trim().split("\n")
        .map((line) => line.trim().split("\t")),
      deno: await Deno.readTextFile(`${root}/deno.log`),
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("quality.sh honours Cargo.lock with installed and missing coverage tools", async () => {
  for (const installed of [true, false]) {
    const result = await runQuality(installed);
    assertEquals(result.code, 0, result.output);
    assertEquals(result.cargo.filter((args) => args[0] === "update"), []);
    for (const command of ["clippy", "check", "test", "build", "tarpaulin"]) {
      const calls = result.cargo.filter((args) => args[0] === command);
      assert(calls.length > 0, `quality gate must reach ${command}`);
      for (const args of calls) {
        assert(
          args.includes("--locked"),
          `cargo ${args.join(" ")} must be locked`,
        );
      }
    }
    const installs = result.cargo.filter((args) => args[0] === "install");
    assertEquals(installs.length, installed ? 0 : 1);
    if (!installed) {
      const args = installs[0];
      assert(args.includes("cargo-tarpaulin"));
      assert(args.includes("--locked"));
      assertEquals(args[args.indexOf("--version") + 1], "0.35.4");
    }
    assertStringIncludes(result.output, "Hermetic integration tests verified.");
    assertStringIncludes(
      result.output,
      "Quality checks completed successfully!",
    );
    assertStringIncludes(result.deno, "test ");
    assertStringIncludes(result.deno, "check ");
  }
});

Deno.test("quality.sh propagates blocking Cargo failures", async () => {
  for (
    const fail of [
      "clean",
      "fmt",
      "clippy --locked --all-targets",
      "clippy --locked --tests",
      "check",
      "test --locked --all-targets",
      "test --locked --test",
      "install",
      "build",
    ]
  ) {
    const result = await runQuality(false, fail);
    assertEquals(
      result.code,
      fail === "test --locked --test" ? 1 : 42,
      result.output,
    );
    assertStringIncludes(result.output, `fixture Cargo failure: ${fail}`);
    assertEquals(result.deno, "");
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
  assert(result.cargo.some((args) => args[0] === "build"));
  assertStringIncludes(result.output, "Quality checks completed successfully!");
});
