// Tests for the Cargo & GitHub Actions supply-chain quarantine gate
// (Issue #193).
//
// Dependabot's `cooldown` keyword is an in-preview, non-native age gate. It
// is kept as defence-in-depth, but the Cargo and GitHub Actions ecosystems
// now also have a deterministic CI gate (helpers/bump_quarantine_gate.ts)
// that mirrors the Deno `--minimum-dependency-age` approach: it checks the
// supported upstream publish timestamps against a 24h
// VIBE_BUMP_QUARANTINE_HOURS threshold and fails closed when the age is
// too fresh or cannot be verified. Internal stSoftwareAU/* Actions bypass the
// quarantine and update immediately; sourced Cargo crates have no exemption.
// Unsupported Cargo sources block without querying crates.io.
//
// These tests exercise decision logic and the real timestamp resolver with
// deterministic HTTP responses, without external network access.

import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  ageInHours,
  type Bump,
  diffCargoLock,
  diffUses,
  evaluateBump,
  evaluateBumps,
  fetchActionPublishedAt,
  isInternal,
  parseCargoLockPackages,
  parseQuarantineHours,
  parseUses,
  resolvePublishTimes,
  violations,
} from "../helpers/bump_quarantine_gate.ts";

const NOW = "2026-06-18T00:00:00Z";
const REGISTRY = "registry+https://github.com/rust-lang/crates.io-index";

function bump(partial: Partial<Bump>): Bump {
  const fields = {
    name: "serde",
    version: "1.0.0",
    publishedAt: null,
    ...partial,
  };
  return partial.ecosystem === "github-actions"
    ? { ...fields, ecosystem: "github-actions" }
    : {
      ...fields,
      ecosystem: "cargo",
      source: "source" in partial ? partial.source ?? REGISTRY : REGISTRY,
    };
}

// --- parseQuarantineHours -------------------------------------------------

Deno.test("parseQuarantineHours defaults to 24 when unset", () => {
  assertEquals(parseQuarantineHours(undefined), 24);
  assertEquals(parseQuarantineHours(""), 24);
});

Deno.test("parseQuarantineHours reads a positive override", () => {
  assertEquals(parseQuarantineHours("48"), 48);
  assertEquals(parseQuarantineHours("1"), 1);
});

Deno.test("parseQuarantineHours rejects non-positive or non-numeric input", () => {
  assertThrows(() => parseQuarantineHours("0"));
  assertThrows(() => parseQuarantineHours("-5"));
  assertThrows(() => parseQuarantineHours("abc"));
});

// --- isInternal -----------------------------------------------------------

Deno.test("isInternal grants no Cargo name exemptions", () => {
  assert(!isInternal("cargo", "stsoftware-core"));
  assert(!isInternal("cargo", "stSoftware-utils"));
  assert(!isInternal("cargo", "serde"));
  assert(!isInternal("cargo", "tokio"));
});

Deno.test("isInternal recognises internal GitHub Actions by owner", () => {
  assert(isInternal("github-actions", "stSoftwareAU/some-action"));
  assert(isInternal("github-actions", "stsoftwareau/other"));
  assert(!isInternal("github-actions", "actions/checkout"));
  assert(!isInternal("github-actions", "denoland/setup-deno"));
});

// --- ageInHours -----------------------------------------------------------

Deno.test("ageInHours computes whole-hour differences", () => {
  assertEquals(ageInHours("2026-06-17T00:00:00Z", NOW), 24);
  assertEquals(ageInHours("2026-06-17T12:00:00Z", NOW), 12);
});

Deno.test("ageInHours returns null for an unparseable timestamp", () => {
  assertEquals(ageInHours("not-a-date", NOW), null);
});

// --- evaluateBump ---------------------------------------------------------

Deno.test("evaluateBump passes an old enough external crate", () => {
  const e = evaluateBump(
    bump({ publishedAt: "2026-06-16T00:00:00Z" }), // 48h old
    NOW,
    24,
  );
  assertEquals(e.verdict, "ok");
  assertEquals(e.ageHours, 48);
});

Deno.test("evaluateBump quarantines a too-fresh external crate", () => {
  const e = evaluateBump(
    bump({ publishedAt: "2026-06-17T18:00:00Z" }), // 6h old
    NOW,
    24,
  );
  assertEquals(e.verdict, "quarantined");
  assertEquals(e.ageHours, 6);
});

Deno.test("evaluateBump bypasses internal Actions regardless of age", () => {
  const e = evaluateBump(
    bump({
      ecosystem: "github-actions",
      name: "stSoftwareAU/action",
      publishedAt: "2026-06-17T23:30:00Z", // 30min old
    }),
    NOW,
    24,
  );
  assertEquals(e.verdict, "internal");
});

Deno.test("evaluateBump fails closed when the publish time is unknown", () => {
  const e = evaluateBump(bump({ publishedAt: null }), NOW, 24);
  assertEquals(e.verdict, "unknown");
});

Deno.test("evaluateBump treats exactly-threshold age as old enough", () => {
  const e = evaluateBump(
    bump({ publishedAt: "2026-06-17T00:00:00Z" }), // exactly 24h
    NOW,
    24,
  );
  assertEquals(e.verdict, "ok");
});

// --- evaluateBumps / violations ------------------------------------------

Deno.test("violations collects only the blocking evaluations", () => {
  const bumps: Bump[] = [
    bump({ name: "serde", publishedAt: "2026-06-10T00:00:00Z" }), // ok
    bump({ name: "tokio", publishedAt: "2026-06-17T20:00:00Z" }), // fresh
    bump({ name: "stsoftware-x", publishedAt: "2026-06-17T20:00:00Z" }), // fresh
    bump({
      ecosystem: "github-actions",
      name: "stSoftwareAU/action",
      publishedAt: "2026-06-17T20:00:00Z",
    }), // internal
    bump({ name: "log", publishedAt: null }), // unknown
  ];
  const evals = evaluateBumps(bumps, NOW, 24);
  const blocked = violations(evals);
  const names = blocked.map((e) => e.bump.name).sort();
  assertEquals(names, ["log", "stsoftware-x", "tokio"]);
});

Deno.test("evaluateBumps with no bumps yields no violations", () => {
  assertEquals(violations(evaluateBumps([], NOW, 24)).length, 0);
});

// --- parseCargoLockPackages / diffCargoLock ------------------------------

const LOCK_OLD = `# This file is automatically @generated by Cargo.
version = 4

[[package]]
name = "grq-validation"
version = "0.1.10"

[[package]]
name = "serde"
version = "1.0.200"
source = "${REGISTRY}"

[[package]]
name = "tokio"
version = "1.38.0"
source = "${REGISTRY}"
`;

const LOCK_NEW = `# This file is automatically @generated by Cargo.
version = 4

[[package]]
name = "grq-validation"
version = "0.1.11"

[[package]]
name = "serde"
version = "1.0.210"
source = "${REGISTRY}"

[[package]]
name = "tokio"
version = "1.38.0"
source = "${REGISTRY}"

[[package]]
name = "once_cell"
version = "1.19.0"
source = "${REGISTRY}"
`;

Deno.test("parseCargoLockPackages extracts name/version/source identities", () => {
  assertEquals(parseCargoLockPackages(LOCK_OLD), [
    { name: "grq-validation", version: "0.1.10", source: null },
    { name: "serde", version: "1.0.200", source: REGISTRY },
    { name: "tokio", version: "1.38.0", source: REGISTRY },
  ]);
});

Deno.test("diffCargoLock ignores the workspace's own crate version bump", () => {
  // Regression for Issue #822: grq-validation is a path package with no
  // `source`, so its release-automation version bump has no upstream publish
  // time and must not be treated as an external dependency bump.
  const bumps = diffCargoLock(LOCK_OLD, LOCK_NEW);
  assert(
    !bumps.some((b) => b.name === "grq-validation"),
    "workspace-local packages must not be reported as bumps",
  );
});

Deno.test("diffCargoLock ignores newly-added path dependencies", () => {
  const withPathDep = LOCK_OLD + `
[[package]]
name = "local-helper"
version = "0.1.0"
`;
  assertEquals(diffCargoLock(LOCK_OLD, withPathDep).length, 0);
});

Deno.test("diffCargoLock reports upgraded and newly-added crates", () => {
  const bumps = diffCargoLock(LOCK_OLD, LOCK_NEW);
  const byName = new Map(bumps.map((b) => [b.name, b.version]));
  // serde upgraded, once_cell added; tokio unchanged so excluded.
  assertEquals(byName.get("serde"), "1.0.210");
  assertEquals(byName.get("once_cell"), "1.19.0");
  assert(!byName.has("tokio"), "unchanged crates must not be reported");
  for (const b of bumps) assertEquals(b.ecosystem, "cargo");
});

Deno.test("diffCargoLock reports nothing when the lock is unchanged", () => {
  assertEquals(diffCargoLock(LOCK_OLD, LOCK_OLD).length, 0);
});

function cargoPackage(
  name: string,
  version: string,
  source: string | null = REGISTRY,
): string {
  return `[[package]]
name = "${name}"
version = "${version}"
${source === null ? "" : `source = "${source}"`}
`;
}

const GIT_REVISION = "a".repeat(40);
const GIT_SOURCE =
  `git+https://github.com/example/serde?rev=${GIT_REVISION}#${GIT_REVISION}`;
const CHANGED_GIT_SOURCE = GIT_SOURCE.replaceAll(GIT_REVISION, "b".repeat(40));
const OTHER_REGISTRY = "registry+https://example.com/index";

Deno.test("diffCargoLock detects source and git revision changes at the same version", () => {
  for (
    const [oldSource, source] of [
      [REGISTRY, GIT_SOURCE],
      [GIT_SOURCE, CHANGED_GIT_SOURCE],
      [REGISTRY, OTHER_REGISTRY],
      [OTHER_REGISTRY, REGISTRY],
      [null, REGISTRY],
    ] as const
  ) {
    const before = cargoPackage("serde", "1.0.0", oldSource);
    const after = cargoPackage("serde", "1.0.0", source);
    assertEquals(diffCargoLock(before, after), [{
      ecosystem: "cargo",
      name: "serde",
      version: "1.0.0",
      source,
      publishedAt: null,
    }]);
    assertEquals(diffCargoLock(after, after), []);
  }
});

Deno.test("diffCargoLock compares package identities regardless of names and ordering", () => {
  const packages = [
    cargoPackage("serde", "1.0.0"),
    cargoPackage("serde", "2.0.0"),
    cargoPackage("serde", "2.0.0", GIT_SOURCE),
  ];
  const before = packages.join("\n");
  const reordered = packages.toReversed().join("\n");
  assertEquals(diffCargoLock(before, reordered), []);
  assertEquals(diffCargoLock(reordered, before), []);
  assertEquals(diffCargoLock(before, packages[0]), []);
  const added = cargoPackage("serde", "2.0.0", OTHER_REGISTRY) +
    cargoPackage("serde", "3.0.0");
  assertEquals(diffCargoLock(before, reordered + added), [
    {
      ecosystem: "cargo",
      name: "serde",
      version: "2.0.0",
      source: OTHER_REGISTRY,
      publishedAt: null,
    },
    {
      ecosystem: "cargo",
      name: "serde",
      version: "3.0.0",
      source: REGISTRY,
      publishedAt: null,
    },
  ]);
});

// --- parseUses ------------------------------------------------------------

const WORKFLOW = `name: CI
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10
      - uses: denoland/setup-deno@667a34cdef165d8d2b2e98dde39547c9daac7282 # v2.0.4
      - run: echo hello
`;

Deno.test("parseUses extracts owner/repo@ref entries", () => {
  const uses = parseUses(WORKFLOW);
  assertEquals(
    uses.get("actions/checkout"),
    new Set(["df4cb1c069e1874edd31b4311f1884172cec0e10"]),
  );
  assertEquals(
    uses.get("denoland/setup-deno"),
    new Set(["667a34cdef165d8d2b2e98dde39547c9daac7282"]),
  );
  assertEquals(uses.size, 2);
});

Deno.test("parseUses ignores lines without a uses directive", () => {
  assertEquals(
    parseUses("jobs:\n  x:\n    steps:\n      - run: echo hi\n").size,
    0,
  );
});

// --- diffUses -------------------------------------------------------------

// Old snapshot: checkout pinned to one SHA, setup-deno present.
const USES_OLD = `name: CI
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10
      - uses: denoland/setup-deno@667a34cdef165d8d2b2e98dde39547c9daac7282
      - run: echo hello
`;

// New snapshot: checkout re-pinned to a different SHA, upload-artifact newly
// added, setup-deno unchanged.
const USES_NEW = `name: CI
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
      - uses: denoland/setup-deno@667a34cdef165d8d2b2e98dde39547c9daac7282
      - uses: actions/upload-artifact@65462800fd760344b1a7b4382951275a0abb4808
      - run: echo hello
`;

Deno.test("diffUses reports re-pinned and newly-added actions", () => {
  const bumps = diffUses(USES_OLD, USES_NEW);
  const byName = new Map(bumps.map((b) => [b.name, b.version]));
  // checkout re-pinned, upload-artifact added; setup-deno unchanged.
  assertEquals(
    byName.get("actions/checkout"),
    "11bd71901bbe5b1630ceea73d27597364c9af683",
  );
  assertEquals(
    byName.get("actions/upload-artifact"),
    "65462800fd760344b1a7b4382951275a0abb4808",
  );
  assert(
    !byName.has("denoland/setup-deno"),
    "unchanged actions must not be reported",
  );
  assertEquals(bumps.length, 2);
  for (const b of bumps) assertEquals(b.ecosystem, "github-actions");
});

Deno.test("diffUses reports nothing when the workflows are unchanged", () => {
  assertEquals(diffUses(USES_OLD, USES_OLD).length, 0);
});

Deno.test("diffUses reports every action as new against an empty old snapshot", () => {
  const bumps = diffUses("", USES_NEW);
  assertEquals(bumps.length, 3);
  for (const b of bumps) {
    assertEquals(b.ecosystem, "github-actions");
    assertEquals(b.publishedAt, null);
  }
});

// Minimal fields from GitHub's documented releases and Git refs responses.
const ACTION_SHA = "a".repeat(40);
const RELEASE = {
  tag_name: "v1.0.0",
  draft: false,
  immutable: true,
  created_at: "2026-05-01T00:00:00Z",
  published_at: "2026-06-17T23:00:00Z",
};

async function withApi(
  handler: (url: URL) => unknown,
  run: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = (input) => {
    const url = new URL(String(input));
    return Promise.resolve(Response.json(handler(url)));
  };
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

Deno.test("Cargo pipeline blocks unsupported sources despite an old matching crates.io release", async () => {
  for (const name of ["serde", "stsoftware-x"]) {
    const requests: string[] = [];
    const crateUrl = `https://crates.io/api/v1/crates/${name}/1.0.0`;
    await withApi((url) => {
      requests.push(url.href);
      if (url.href !== crateUrl) throw new Error(`Unexpected request: ${url}`);
      return { version: { created_at: "2026-06-16T00:00:00Z" } };
    }, async () => {
      for (
        const source of [
          GIT_SOURCE,
          CHANGED_GIT_SOURCE,
          OTHER_REGISTRY,
          `${REGISTRY}/other`,
          "sparse+https://index.crates.io/",
        ]
      ) {
        const oldSource = source === GIT_SOURCE ? REGISTRY : GIT_SOURCE;
        const resolved = await resolvePublishTimes(diffCargoLock(
          cargoPackage(name, "1.0.0", oldSource),
          cargoPackage(name, "1.0.0", source),
        ));
        assertEquals(resolved, [{
          ecosystem: "cargo",
          name,
          version: "1.0.0",
          source,
          publishedAt: null,
        }]);
        const evaluations = evaluateBumps(resolved, NOW, 24);
        assertEquals(evaluations[0].verdict, "unknown");
        assertEquals(evaluations[0].ageHours, null);
        assertEquals(
          evaluations[0].reason,
          "upstream publish time could not be resolved — failing closed",
        );
        assertEquals(violations(evaluations), evaluations);
        assertEquals(requests, []);
      }
      const allowed = await resolvePublishTimes(diffCargoLock(
        "",
        cargoPackage(name, "1.0.0"),
      ));
      const evaluations = evaluateBumps(allowed, NOW, 24);
      assertEquals(evaluations[0].verdict, "ok");
      assertEquals(evaluations[0].ageHours, 48);
      assertEquals(violations(evaluations), []);
      assertEquals(requests, [crateUrl]);
    });
  }
});

Deno.test("Cargo pipeline does not borrow crates.io age for a newly added git dependency", async () => {
  const requests: string[] = [];
  await withApi((url) => {
    requests.push(url.href);
    return { version: { created_at: "2026-06-16T00:00:00Z" } };
  }, async () => {
    const resolved = await resolvePublishTimes(diffCargoLock(
      "",
      cargoPackage("serde", "1.0.0", GIT_SOURCE),
    ));
    const evaluations = evaluateBumps(resolved, NOW, 24);
    assertEquals(evaluations.map((e) => e.verdict), ["unknown"]);
    assertEquals(evaluations[0].bump.publishedAt, null);
    assertEquals(violations(evaluations), evaluations);
    assertEquals(requests, []);
    const allowed = await resolvePublishTimes(diffCargoLock(
      "",
      cargoPackage("serde", "1.0.0"),
    ));
    assertEquals(evaluateBumps(allowed, NOW, 24)[0].verdict, "ok");
    assertEquals(requests, ["https://crates.io/api/v1/crates/serde/1.0.0"]);
  });
});

Deno.test("sourced stsoftware-x Cargo releases require verifiable quarantine age", async () => {
  const lock = `version = 4
[[package]]
name = "stsoftware-x"
version = "1.0.0"
source = "${REGISTRY}"
`;
  for (
    const [publishedAt, verdict, ageHours, reason] of [
      [
        "2026-06-17T23:30:00Z",
        "quarantined",
        0.5,
        "published 0.5h ago, under the 24h quarantine",
      ],
      [
        "2026-06-17T00:00:00Z",
        "ok",
        24,
        "published 24.0h ago, clears the 24h quarantine",
      ],
      [
        null,
        "unknown",
        null,
        "upstream publish time could not be resolved — failing closed",
      ],
    ] as const
  ) {
    await withApi((url) => {
      if (url.href !== "https://crates.io/api/v1/crates/stsoftware-x/1.0.0") {
        throw new Error(`Unexpected API request: ${url}`);
      }
      if (publishedAt === null) throw new Error("crates.io unavailable");
      return { version: { created_at: publishedAt } };
    }, async () => {
      const resolved = await resolvePublishTimes(diffCargoLock("", lock));
      assertEquals(resolved, [{
        ecosystem: "cargo",
        name: "stsoftware-x",
        version: "1.0.0",
        source: REGISTRY,
        publishedAt,
      }]);
      const evaluations = evaluateBumps(resolved, NOW, 24);
      assertEquals(evaluations[0].verdict, verdict);
      assertEquals(evaluations[0].ageHours, ageHours);
      assertEquals(evaluations[0].reason, reason);
      assertEquals(
        violations(evaluations),
        verdict === "ok" ? [] : evaluations,
      );
    });
  }
});

async function actionEvaluation() {
  const resolved = await resolvePublishTimes([bump({
    ecosystem: "github-actions",
    name: "example/action",
    version: ACTION_SHA,
  })]);
  return evaluateBumps(resolved, NOW, 24)[0];
}

Deno.test("resolvePublishTimes quarantines a fresh immutable release despite old commit dates", async () => {
  await withApi((url) => {
    if (url.pathname.includes("/commits/")) {
      return {
        commit: {
          committer: { date: "2026-05-01T00:00:00Z" },
          author: { date: "2026-05-01T00:00:00Z" },
        },
      };
    }
    if (url.pathname.endsWith("/releases")) return [RELEASE];
    if (url.pathname.endsWith("/git/ref/tags/v1.0.0")) {
      return {
        ref: "refs/tags/v1.0.0",
        object: { type: "commit", sha: ACTION_SHA },
      };
    }
    throw new Error(`Unexpected API request: ${url}`);
  }, async () => {
    const result = await actionEvaluation();
    assertEquals(result.verdict, "quarantined");
    assertEquals(result.ageHours, 1);
    assertEquals(result.bump.publishedAt, RELEASE.published_at);
  });
});

function releaseApi(releases: unknown, target: unknown = {
  ref: "refs/tags/v1.0.0",
  object: { type: "commit", sha: ACTION_SHA },
}) {
  return (url: URL) => {
    if (url.pathname.endsWith("/releases")) return releases;
    if (url.pathname.endsWith("/git/ref/tags/v1.0.0")) return target;
    throw new Error(`Unexpected API request: ${url}`);
  };
}

Deno.test("resolvePublishTimes accepts verified old releases and the exact 24h boundary", async () => {
  for (
    const [published_at, ageHours] of [
      ["2026-06-16T00:00:00Z", 48],
      ["2026-06-17T00:00:00Z", 24],
    ] as const
  ) {
    await withApi(releaseApi([{ ...RELEASE, published_at }]), async () => {
      const result = await actionEvaluation();
      assertEquals(result.verdict, "ok");
      assertEquals(result.ageHours, ageHours);
    });
  }
});

Deno.test("resolvePublishTimes blocks missing mutable draft and malformed release evidence", async () => {
  const missingImmutable = { ...RELEASE } as Record<string, unknown>;
  delete missingImmutable.immutable;
  for (
    const releases of [
      [],
      {},
      null,
      [null],
      [missingImmutable],
      [{ ...RELEASE, immutable: false }],
      [{ ...RELEASE, immutable: "true" }],
      [{ ...RELEASE, draft: true }],
      [{ ...RELEASE, draft: undefined }],
      [{ ...RELEASE, tag_name: null }],
      [{ ...RELEASE, published_at: null }],
      [{ ...RELEASE, published_at: "yesterday" }],
      [{ ...RELEASE, published_at: "2026-02-30T00:00:00Z" }],
      [{ ...RELEASE, published_at: "1".repeat(100000) + "!" }],
    ]
  ) {
    await withApi(releaseApi(releases), async () => {
      const result = await actionEvaluation();
      assertEquals(result.verdict, "unknown");
      assertEquals(result.bump.publishedAt, null);
      assertEquals(violations([result]).length, 1);
    });
  }
});

Deno.test("resolvePublishTimes blocks moved mismatched and malformed tag targets", async () => {
  for (
    const target of [
      {
        ref: "refs/tags/v1.0.0",
        object: { type: "commit", sha: "b".repeat(40) },
      },
      { ref: "refs/tags/other", object: { type: "commit", sha: ACTION_SHA } },
      { ref: "refs/tags/v1.0.0", object: { type: "tree", sha: ACTION_SHA } },
      {
        ref: "refs/tags/v1.0.0",
        object: { type: "commit", sha: "a".repeat(100000) + "!" },
      },
      { ref: "refs/tags/v1.0.0" },
      [],
      null,
    ]
  ) {
    await withApi(releaseApi([RELEASE], target), async () => {
      assertEquals((await actionEvaluation()).verdict, "unknown");
    });
  }
});

Deno.test("resolvePublishTimes follows paginated releases and annotated tags", async () => {
  const tagSha = "b".repeat(40);
  await withApi((url) => {
    if (url.pathname.endsWith("/releases")) {
      return url.searchParams.get("page") === "1"
        ? Array.from({ length: 100 }, () => ({ ...RELEASE, immutable: false }))
        : [{ ...RELEASE, published_at: "2026-06-16T00:00:00Z" }];
    }
    if (url.pathname.endsWith("/git/ref/tags/v1.0.0")) {
      return { ref: "refs/tags/v1.0.0", object: { type: "tag", sha: tagSha } };
    }
    if (url.pathname.endsWith(`/git/tags/${tagSha}`)) {
      return { sha: tagSha, object: { type: "commit", sha: ACTION_SHA } };
    }
    throw new Error(`Unexpected API request: ${url}`);
  }, async () => {
    const result = await actionEvaluation();
    assertEquals(result.verdict, "ok");
    assertEquals(result.ageHours, 48);
  });
});

Deno.test("resolvePublishTimes blocks cyclic and malformed annotated tags", async () => {
  for (
    const annotated of [
      { sha: ACTION_SHA, object: { type: "tag", sha: ACTION_SHA } },
      { sha: "b".repeat(40), object: { type: "commit", sha: ACTION_SHA } },
      {},
    ]
  ) {
    await withApi((url) => {
      if (url.pathname.includes("/git/tags/")) return annotated;
      return releaseApi([RELEASE], {
        ref: "refs/tags/v1.0.0",
        object: { type: "tag", sha: ACTION_SHA },
      })(url);
    }, async () => {
      assertEquals((await actionEvaluation()).verdict, "unknown");
    });
  }
});

Deno.test("resolvePublishTimes blocks HTTP JSON and network failures at each evidence request", async () => {
  for (
    const stage of ["releases", "git/ref/tags/v1.0.0", `git/tags/${ACTION_SHA}`]
  ) {
    for (const failure of ["http", "json", "network"]) {
      const original = globalThis.fetch;
      globalThis.fetch = (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith(`/${stage}`)) {
          if (failure === "network") {
            return Promise.reject(new Error("offline"));
          }
          return Promise.resolve(
            new Response("not JSON", {
              status: failure === "http" ? 503 : 200,
            }),
          );
        }
        return Promise.resolve(Response.json(
          releaseApi([RELEASE], {
            ref: "refs/tags/v1.0.0",
            object: { type: "tag", sha: ACTION_SHA },
          })(url),
        ));
      };
      try {
        assertEquals((await actionEvaluation()).verdict, "unknown");
      } finally {
        globalThis.fetch = original;
      }
    }
  }
});

Deno.test("resolvePublishTimes preserves Cargo timestamps and internal Action exemptions", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => {
    return Promise.resolve(
      Response.json({ version: { created_at: "2026-06-16T00:00:00Z" } }),
    );
  };
  try {
    const resolved = await resolvePublishTimes([
      bump({}),
      bump({ name: "stsoftware-core" }),
      bump({ ecosystem: "github-actions", name: "stSoftwareAU/action" }),
    ]);
    assertEquals(evaluateBumps(resolved, NOW, 24).map((e) => e.verdict), [
      "ok",
      "ok",
      "internal",
    ]);
    assertEquals(resolved[0].publishedAt, "2026-06-16T00:00:00Z");
    assertEquals(resolved[1].publishedAt, "2026-06-16T00:00:00Z");
    assertEquals(resolved[2].publishedAt, null);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("diffUses finds subpaths and every pin despite YAML layout and repeated repositories", () => {
  const old = `jobs:
  build:
    steps:
      - uses: Example/Action/path@${ACTION_SHA}
`;
  const changed = "b".repeat(40);
  for (
    const directive of [
      `uses: example/action/path@${changed}`,
      `uses: 'example/action/path@${changed}'`,
      `"uses": "example/action/path@${changed}"`,
      `uses: >-\n          example/action/path@${changed}`,
      `uses: |-\n          example/action/path@${changed}`,
      `uses:\n          example/action/path@${changed}`,
    ]
  ) {
    const head = `jobs:
  build:
    steps:
      # A multiline comment block precedes the named step.
      # Other refs must not overwrite its pin.
      - name: Changed action
        ${directive}
      - uses: example/action/other@${ACTION_SHA}
      - uses: example/action@${changed}
      - uses: ./local-action
      - uses: docker://alpine:3
      - run: |
          echo "uses: ignored/action@fake"
        with: {uses: ignored/input@fake}
# uses: ignored/comment@fake
`;
    assertEquals(diffUses(old, head), [{
      ecosystem: "github-actions",
      name: "example/action",
      version: changed,
      publishedAt: null,
    }]);
    assertEquals(diffUses(head, head), []);
  }
});

Deno.test("parseUses handles reusable workflows composite actions and aliases", () => {
  assertEquals([
    ...parseUses(`jobs:
  reuse:
    uses: example/repo/.github/workflows/ci.yml@${ACTION_SHA}
`).entries(),
  ], [["example/repo", new Set([ACTION_SHA])]]);
  assertEquals([
    ...parseUses(`runs:
  using: composite
  steps:
    - &action {uses: "example/repo/path@${ACTION_SHA}"}
    - *action
`).entries(),
  ], [["example/repo", new Set([ACTION_SHA])]]);
});

Deno.test("parseUses fails loudly on malformed YAML structures and remote references", () => {
  for (
    const text of [
      "jobs: [",
      "null",
      "jobs: []",
      "jobs: {x: null}",
      "jobs: {x: {steps: {}}}",
    ]
  ) {
    assertThrows(() => parseUses(text));
  }
  for (
    const value of ["null", "123", "bad-ref", '"' + "a".repeat(100000) + '!"']
  ) {
    assertThrows(
      () => parseUses(`jobs: {x: {steps: [{uses: ${value}}]}}`),
      Error,
      "uses reference",
    );
  }
  assertEquals(parseUses("jobs: {x: {steps: [{uses: ./local}]}}").size, 0);
});

Deno.test("release-less toolchain Actions receive an unverifiable blocking verdict", async () => {
  await withApi(releaseApi([]), async () => {
    const resolved = await resolvePublishTimes([bump({
      ecosystem: "github-actions",
      name: "dtolnay/rust-toolchain",
      version: ACTION_SHA,
    })]);
    const result = evaluateBumps(resolved, NOW, 24)[0];
    assertEquals(result.verdict, "unknown");
    assertEquals(
      result.reason,
      "no verified immutable release publish time for this Action SHA — failing closed",
    );
    assertEquals(violations([result]).length, 1);
  });
});

Deno.test("Action evidence blocks invalid repository names and non-SHA pins", async () => {
  await withApi(releaseApi([]), async () => {
    for (
      const [repo, ref] of [
        ["example/" + "a".repeat(100000) + "!", ACTION_SHA],
        ["../other/repo", ACTION_SHA],
        ["example/action", "v1"],
        ["example/action", "a".repeat(100000) + "!"],
      ]
    ) {
      assertEquals(await fetchActionPublishedAt(repo, ref), null);
      const resolved = await resolvePublishTimes([bump({
        ecosystem: "github-actions",
        name: repo,
        version: ref,
      })]);
      assertEquals(resolved[0].publishedAt, null);
      const result = evaluateBumps(resolved, NOW, 24)[0];
      assertEquals(result.verdict, "unknown");
      assertEquals(
        result.reason,
        "no verified immutable release publish time for this Action SHA — failing closed",
      );
      assertEquals(violations([result]), [result]);
    }
  });
});
