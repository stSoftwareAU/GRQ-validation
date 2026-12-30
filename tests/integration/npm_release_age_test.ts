// Integration test: real npm, isolated loopback registry, no public downloads.
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { loadWorkflow, workflowSteps } from "../workflow_assertions.ts";

Deno.test("workflow installs select old transitives and fail when only fresh releases exist", async () => {
  const root = await Deno.makeTempDir();
  const archives = new Map<string, Uint8Array>();
  const old = new Date(Date.now() - 48 * 3600_000).toISOString();
  const young = new Date(Date.now() - 3600_000).toISOString();
  let scenario = "mixed";
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    (req) => {
      const path = new URL(req.url).pathname.slice(1);
      const archive = archives.get(path);
      if (archive) {
        return new Response(new Uint8Array(archive), {
          headers: { "content-type": "application/octet-stream" },
        });
      }
      const versions = path === "age-probe"
        ? ["1.0.0", "1.1.0"]
        : path === "pa11y-ci"
        ? ["4.1.1"]
        : path === "markdownlint-cli2"
        ? ["0.22.1"]
        : [];
      if (!versions.length) {
        return new Response("Unknown fixture package", {
          status: 404,
        });
      }
      const origin = new URL(req.url).origin;
      return Response.json({
        name: path,
        "dist-tags": { latest: versions.at(-1) },
        time: Object.fromEntries(
          versions.map((
            v,
          ) => [
            v,
            (scenario === "tool-fresh" ||
                (scenario === "transitive-fresh" && path === "age-probe")) ||
              v === "1.1.0"
              ? young
              : old,
          ]),
        ),
        versions: Object.fromEntries(versions.map((v) => [v, {
          name: path,
          version: v,
          ...(path === "age-probe"
            ? {}
            : { dependencies: { "age-probe": "^1.0.0" } }),
          dist: { tarball: `${origin}/${path}-${v}.tgz` },
        }])),
      });
    },
  );
  const registry = `http://127.0.0.1:${server.addr.port}`;
  try {
    for (
      const [name, versions] of [
        ["age-probe", ["1.0.0", "1.1.0"]],
        ["pa11y-ci", ["4.1.1"]],
        ["markdownlint-cli2", ["0.22.1"]],
      ] as const
    ) {
      for (const version of versions) {
        const dir = `${root}/${name}-${version}`;
        await Deno.mkdir(`${dir}/package`, { recursive: true });
        await Deno.writeTextFile(
          `${dir}/package/package.json`,
          JSON.stringify({
            name,
            version,
            ...(name === "age-probe"
              ? {}
              : { dependencies: { "age-probe": "^1.0.0" } }),
          }),
        );
        const result = await new Deno.Command("/bin/bash", {
          args: [
            "-c",
            'tar -czf "$1/archive.tgz" -C "$1" package',
            "fixture",
            dir,
          ],
          stdin: "null",
          stdout: "piped",
          stderr: "piped",
        }).output();
        assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
        archives.set(
          `${name}-${version}.tgz`,
          await Deno.readFile(`${dir}/archive.tgz`),
        );
      }
    }
    // Each case starts without a lockfile, installed tree or shared npm cache.
    let run = 0;
    for (
      const [file, tool, version] of [
        [".github/workflows/a11y.yml", "pa11y-ci", "4.1.1"],
        [".github/workflows/markdown-lint.yml", "markdownlint-cli2", "0.22.1"],
      ]
    ) {
      const { doc } = await loadWorkflow(file);
      const step = workflowSteps(doc).find((s) => s.name === `Install ${tool}`);
      assert(step?.run, `${file}: missing install step`);
      for (scenario of ["mixed", "transitive-fresh", "tool-fresh"]) {
        const dir = `${root}/run-${run++}`;
        await Deno.mkdir(dir);
        await Deno.writeTextFile(`${dir}/empty-npmrc`, "");
        const result = await new Deno.Command("/bin/bash", {
          args: [
            "-c",
            `${step.run} --registry="$1" --prefix="$2/prefix" --cache="$2/cache" --userconfig="$2/empty-npmrc" --globalconfig="$2/empty-global-npmrc" --no-audit --no-fund --fetch-retries=0`,
            "fixture",
            registry,
            dir,
          ],
          cwd: dir,
          clearEnv: true,
          env: {
            PATH: Deno.args[0] ??
              "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
            HOME: dir,
          },
          stdin: "null",
          stdout: "piped",
          stderr: "piped",
          signal: AbortSignal.timeout(30_000),
        }).output();
        const stderr = new TextDecoder().decode(result.stderr);
        if (scenario !== "mixed") {
          assert(result.code !== 0, `${file}: ${scenario} registry must fail`);
          assertStringIncludes(
            stderr,
            scenario === "tool-fresh" ? "ETARGET" : "ENOVERSIONS",
          );
          assertStringIncludes(
            stderr,
            scenario === "tool-fresh"
              ? `${tool}@${version}`
              : "No versions available for age-probe",
          );
        } else {
          assertEquals(result.code, 0, stderr);
          const modules = `${dir}/prefix/${
            tool === "pa11y-ci" ? "node_modules" : "lib/node_modules"
          }`;
          const probe = tool === "pa11y-ci"
            ? `${modules}/age-probe`
            : `${modules}/${tool}/node_modules/age-probe`;
          const installed = JSON.parse(
            await Deno.readTextFile(`${probe}/package.json`),
          );
          assertEquals(
            installed.version,
            "1.0.0",
            `${file}: reject the one-hour-old 1.1.0 release`,
          );
        }
      }
    }
  } finally {
    await server.shutdown();
    await Deno.remove(root, { recursive: true });
  }
});
