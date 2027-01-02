#!/usr/bin/env -S deno run --allow-read --allow-run --allow-net --allow-env
//
// Supply-chain quarantine gate for the Cargo and GitHub Actions ecosystems
// (Issue #193).
//
// Dependabot's `cooldown` keyword is an in-preview, non-native release-age
// gate. The audit policy treats a "Dependabot-only" ecosystem with no
// compensating CI gate as having a *missing* quarantine: if the keyword is
// silently ignored, renamed, or changes behaviour, a freshly-hijacked crate
// or Action release could be auto-proposed inside the 24h window the project
// intends to enforce.
//
// This script is the deterministic, native-Deno backstop. It mirrors the Deno
// ecosystem's `--minimum-dependency-age=P1D` gate: on a dependency-bump PR it
// computes which external Cargo crates and GitHub Actions changed, fetches
// recognised crates.io publish timestamps and verified immutable releases for
// Actions, and *fails closed* when a bump is younger than VIBE_BUMP_QUARANTINE_HOURS (default 24h) or its age cannot be
// verified. Internal stSoftwareAU/* Actions bypass the quarantine and update
// immediately. Sourced Cargo crates have no name-based exemption; unsupported
// Cargo sources have no verified release age and block without a lookup.
//
// The cooldown block in .github/dependabot.yml is retained as defence in
// depth — this gate does not replace it, it backs it with a primitive that
// does not depend on a preview keyword taking effect.
//
// Pure decision logic (parsing, age maths, verdicts) is exported and unit
// tested in tests/bump_quarantine_gate_test.ts. Network and git glue runs
// only when the file is invoked directly.

import { parse as parseYaml } from "@std/yaml";

export type Ecosystem = "cargo" | "github-actions";

export type Bump =
  & {
    /** Crate name, or `owner/repo` for an Action. */
    name: string;
    /** New version, or the Action ref/SHA. */
    version: string;
    /** Upstream publish time (ISO-8601), or null when it could not be resolved. */
    publishedAt: string | null;
  }
  & (
    | {
      ecosystem: "cargo";
      /** Cargo.lock source identity, including the revision for git packages. */
      source: string;
    }
    | { ecosystem: "github-actions" }
  );

/** A blocking verdict ("quarantined"/"unknown") fails the gate. */
export type Verdict = "ok" | "quarantined" | "internal" | "unknown";

export interface Evaluation {
  bump: Bump;
  verdict: Verdict;
  ageHours: number | null;
  reason: string;
}

const DEFAULT_QUARANTINE_HOURS = 24;
const CRATES_IO_SOURCE =
  "registry+https://github.com/rust-lang/crates.io-index";

/**
 * Resolve the quarantine window in hours from the raw env value. Defaults to
 * 24h when unset/empty; throws on a non-positive or non-numeric override so a
 * misconfigured gate fails loudly rather than silently disabling itself.
 */
export function parseQuarantineHours(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_QUARANTINE_HOURS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `VIBE_BUMP_QUARANTINE_HOURS must be a positive number, got '${raw}'`,
    );
  }
  return value;
}

/**
 * Only Actions owned by stSoftwareAU bypass the quarantine (case-insensitive).
 * Cargo crate names do not establish ownership and grant no exemption.
 */
export function isInternal(ecosystem: Ecosystem, name: string): boolean {
  return ecosystem === "github-actions" &&
    name.toLowerCase().startsWith("stsoftwareau/");
}

/** Whole-and-fractional hours between `publishedAt` and `now`, or null. */
export function ageInHours(publishedAt: string, now: string): number | null {
  const published = Date.parse(publishedAt);
  const ref = Date.parse(now);
  if (Number.isNaN(published) || Number.isNaN(ref)) return null;
  return (ref - published) / 3_600_000;
}

/** Classify a single bump against the quarantine window. */
export function evaluateBump(
  bump: Bump,
  now: string,
  thresholdHours: number,
): Evaluation {
  if (isInternal(bump.ecosystem, bump.name)) {
    return {
      bump,
      verdict: "internal",
      ageHours: null,
      reason: "internal stSoftwareAU dependency — quarantine bypassed",
    };
  }
  if (bump.publishedAt === null) {
    return {
      bump,
      verdict: "unknown",
      ageHours: null,
      reason: bump.ecosystem === "github-actions"
        ? "no verified immutable release publish time for this Action SHA — failing closed"
        : "upstream publish time could not be resolved — failing closed",
    };
  }
  const age = ageInHours(bump.publishedAt, now);
  if (age === null) {
    return {
      bump,
      verdict: "unknown",
      ageHours: null,
      reason: `unparseable publish time '${bump.publishedAt}' — failing closed`,
    };
  }
  if (age < thresholdHours) {
    return {
      bump,
      verdict: "quarantined",
      ageHours: age,
      reason: `published ${
        age.toFixed(1)
      }h ago, under the ${thresholdHours}h quarantine`,
    };
  }
  return {
    bump,
    verdict: "ok",
    ageHours: age,
    reason: `published ${
      age.toFixed(1)
    }h ago, clears the ${thresholdHours}h quarantine`,
  };
}

/** Classify every bump. */
export function evaluateBumps(
  bumps: Bump[],
  now: string,
  thresholdHours: number,
): Evaluation[] {
  return bumps.map((b) => evaluateBump(b, now, thresholdHours));
}

/** The blocking subset of evaluations (too-fresh or unverifiable). */
export function violations(evaluations: Evaluation[]): Evaluation[] {
  return evaluations.filter(
    (e) => e.verdict === "quarantined" || e.verdict === "unknown",
  );
}

export interface LockPackage {
  name: string;
  version: string;
  /** Cargo `source` (registry/git URI), or null for workspace-local crates. */
  source: string | null;
}

/** Parse a Cargo.lock into its package entries. */
export function parseCargoLockPackages(text: string): LockPackage[] {
  const packages: LockPackage[] = [];
  // Split on the package table header; each chunk holds one package's keys.
  for (const chunk of text.split(/\[\[package\]\]/)) {
    const name = chunk.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
    const version = chunk.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];
    const source = chunk.match(/^\s*source\s*=\s*"([^"]+)"/m)?.[1] ?? null;
    if (name && version) packages.push({ name, version, source });
  }
  return packages;
}

/**
 * New name/version/source identities between two Cargo.lock revisions,
 * including source replacements and git revision changes at the same version.
 *
 * Packages with no `source` are workspace-local (this repo's own crate and any
 * path dependency), not upstream releases (Issue #822). Their versions are set
 * by our own release automation and have no crates.io publish time, so
 * including them would fail the gate closed on every version bump. Only
 * sourced (registry/git) packages are real supply-chain surface.
 */
export function diffCargoLock(oldText: string, newText: string): Bump[] {
  const identity = ({ name, version, source }: LockPackage) =>
    JSON.stringify([name, version, source]);
  const before = new Set(parseCargoLockPackages(oldText).map(identity));
  const bumps: Bump[] = [];
  for (const { name, version, source } of parseCargoLockPackages(newText)) {
    if (source === null) continue;
    if (!before.has(identity({ name, version, source }))) {
      bumps.push({
        ecosystem: "cargo",
        name,
        version,
        source,
        publishedAt: null,
      });
    }
  }
  return bumps;
}

/** Parse workflow/job/composite step references, retaining every repository/ref. */
export function parseUses(text: string): Map<string, Set<string>> {
  const refs = new Map<string, Set<string>>();
  if (!text.trim()) return refs;
  const doc = parseYaml(text);
  const record = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Invalid workflow/action YAML object");
    }
    return value as Record<string, unknown>;
  };
  const add = (value: unknown) => {
    if (typeof value !== "string") throw new Error("Invalid uses reference");
    const use = value.trim();
    if (use.startsWith("./") || use.startsWith("docker://")) return;
    const match = /^([\w.-]+\/[\w.-]+)(?:\/[\w.-]+)*@([^\s@]+)$/.exec(use);
    if (!match) throw new Error("Unverifiable remote uses reference");
    const name = match[1].toLowerCase();
    const versions = refs.get(name) ?? new Set<string>();
    versions.add(match[2]);
    refs.set(name, versions);
  };
  const steps = (value: unknown) => {
    if (!Array.isArray(value)) throw new Error("Invalid workflow/action steps");
    for (const valueStep of value) {
      const step = record(valueStep);
      if ("uses" in step) add(step.uses);
    }
  };
  const root = record(doc);
  if ("jobs" in root) {
    for (const value of Object.values(record(root.jobs))) {
      const job = record(value);
      if ("uses" in job) add(job.uses);
      if ("steps" in job) steps(job.steps);
    }
  }
  if ("runs" in root) {
    const runs = record(root.runs);
    if ("steps" in runs) steps(runs.steps);
  }
  return refs;
}

/** Actions added or re-pinned between two sets of workflow file contents. */
export function diffUses(oldText: string, newText: string): Bump[] {
  const before = parseUses(oldText);
  const bumps: Bump[] = [];
  for (const [name, versions] of parseUses(newText)) {
    for (const version of versions) {
      if (!before.get(name)?.has(version)) {
        bumps.push({
          ecosystem: "github-actions",
          name,
          version,
          publishedAt: null,
        });
      }
    }
  }
  return bumps;
}

// --------------------------------------------------------------------------
// Network + git glue (timestamp resolution uses mocked HTTP in unit tests).
// --------------------------------------------------------------------------

const USER_AGENT = "GRQ-validation-quarantine-gate (github.com/stSoftwareAU)";

/** Resolve a crate version's crates.io `created_at` timestamp. */
export async function fetchCratePublishedAt(
  name: string,
  version: string,
): Promise<string | null> {
  const url = `https://crates.io/api/v1/crates/${encodeURIComponent(name)}/${
    encodeURIComponent(version)
  }`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return null;
    const body = await res.json() as { version?: { created_at?: string } };
    return body.version?.created_at ?? null;
  } catch {
    return null;
  }
}

/**
 * Use GitHub's published_at only for an immutable release whose tag peels to
 * the exact SHA pin. Mutable/release-less Actions are unverifiable; commit and
 * release created_at dates are publisher-controlled and never a fallback.
 */
export async function fetchActionPublishedAt(
  repo: string,
  ref: string,
): Promise<string | null> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[a-f0-9]{40}$/i.test(ref)) {
    return null;
  }
  const token = Deno.env.get("GITHUB_TOKEN");
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2026-03-10",
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const api = async (path: string): Promise<unknown> => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (!res.ok) {
      throw new Error(`GitHub evidence request failed: ${res.status}`);
    }
    return await res.json();
  };
  const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Malformed GitHub evidence object");
    }
    return value as Record<string, unknown>;
  };
  try {
    // Bound API work; reaching either bound without evidence fails closed.
    for (let page = 1; page <= 100; page++) {
      const releases = await api(`releases?per_page=100&page=${page}`);
      if (!Array.isArray(releases)) return null;
      for (const entry of releases) {
        const release = object(entry);
        if (
          typeof release.immutable !== "boolean" ||
          typeof release.draft !== "boolean"
        ) return null;
        if (!release.immutable || release.draft) continue;
        const tag = release.tag_name;
        const published = release.published_at;
        if (
          typeof tag !== "string" || !tag || typeof published !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(published) ||
          !Number.isFinite(Date.parse(published)) ||
          new Date(published).toISOString() !== published.replace("Z", ".000Z")
        ) return null;
        const tagRef = object(
          await api(`git/ref/tags/${encodeURIComponent(tag)}`),
        );
        if (tagRef.ref !== `refs/tags/${tag}`) return null;
        let target = object(tagRef.object);
        const seen = new Set<string>();
        for (let depth = 0; depth < 20; depth++) {
          if (
            typeof target.sha !== "string" ||
            !/^[a-f0-9]{40}$/i.test(target.sha)
          ) return null;
          if (target.type === "commit") {
            if (target.sha.toLowerCase() === ref.toLowerCase()) {
              return published;
            }
            break;
          }
          if (target.type !== "tag" || seen.has(target.sha)) return null;
          seen.add(target.sha);
          const annotated = object(await api(`git/tags/${target.sha}`));
          if (annotated.sha !== target.sha) return null;
          target = object(annotated.object);
        }
      }
      if (releases.length < 100) return null;
    }
    return null;
  } catch {
    // An unavailable or malformed evidence chain produces a blocking verdict.
    return null;
  }
}

/** Run a git command and return stdout, or null on failure. */
async function git(...args: string[]): Promise<string | null> {
  try {
    const cmd = new Deno.Command("git", {
      args,
      stdout: "piped",
      stderr: "null",
    });
    const { success, stdout } = await cmd.output();
    if (!success) return null;
    return new TextDecoder().decode(stdout);
  } catch {
    return null;
  }
}

/** List repository files under a directory at a given git ref. */
async function lsFiles(ref: string, dir: string): Promise<string[]> {
  const out = await git("ls-tree", "-r", "--name-only", ref, "--", dir);
  if (!out) return [];
  return out.split("\n").filter((l) =>
    l.endsWith(".yml") || l.endsWith(".yaml")
  );
}

/** Read a file's contents at a git ref (empty string when absent). */
async function showAt(ref: string, path: string): Promise<string> {
  return (await git("show", `${ref}:${path}`)) ?? "";
}

/** Collect the Cargo + Actions bumps between `baseRef` and the working tree. */
export async function collectBumps(baseRef: string): Promise<Bump[]> {
  const bumps: Bump[] = [];

  // Cargo: diff the committed lock at base against the working tree.
  const oldLock = await showAt(baseRef, "Cargo.lock");
  let newLock = "";
  try {
    newLock = await Deno.readTextFile("Cargo.lock");
  } catch {
    newLock = "";
  }
  if (oldLock || newLock) bumps.push(...diffCargoLock(oldLock, newLock));

  // Actions: diff every workflow/action file's `uses:` refs.
  const dirs = [".github/workflows", ".github/actions"];
  const seen = new Set<string>();
  for (const dir of dirs) {
    const baseFiles = await lsFiles(baseRef, dir);
    const headFiles = await lsFiles("HEAD", dir);
    for (const path of new Set([...baseFiles, ...headFiles])) {
      if (seen.has(path)) continue;
      seen.add(path);
      const oldText = await showAt(baseRef, path);
      let newText = "";
      try {
        newText = await Deno.readTextFile(path);
      } catch {
        newText = oldText; // file deleted in working tree — no new refs
      }
      bumps.push(...diffUses(oldText, newText));
    }
  }
  return bumps;
}

/**
 * Resolve recognised crates.io sources and Actions. Other Cargo sources keep
 * an unknown age: a matching crates.io name/version is not release evidence.
 */
export async function resolvePublishTimes(bumps: Bump[]): Promise<Bump[]> {
  return await Promise.all(bumps.map(async (b) => {
    if (isInternal(b.ecosystem, b.name)) return b; // skip lookup; bypassed anyway
    const publishedAt = b.ecosystem === "cargo"
      ? b.source === CRATES_IO_SOURCE
        ? await fetchCratePublishedAt(b.name, b.version)
        : null
      : await fetchActionPublishedAt(b.name, b.version);
    return { ...b, publishedAt };
  }));
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Entry point: evaluate the current PR's bumps and exit non-zero on a breach. */
export async function main(): Promise<number> {
  const thresholdHours = parseQuarantineHours(
    Deno.env.get("VIBE_BUMP_QUARANTINE_HOURS"),
  );
  const baseRef = Deno.args[0] ??
    (Deno.env.get("GITHUB_BASE_REF")
      ? `origin/${Deno.env.get("GITHUB_BASE_REF")}`
      : "origin/main");

  const raw = await collectBumps(baseRef);
  if (raw.length === 0) {
    console.log(
      `✅ No Cargo or GitHub Actions bumps detected against ${baseRef}.`,
    );
    return 0;
  }

  const resolved = await resolvePublishTimes(raw);
  const evaluations = evaluateBumps(resolved, nowIso(), thresholdHours);

  console.log(
    `🔍 Quarantine gate: ${thresholdHours}h window, base ${baseRef}\n`,
  );
  for (const e of evaluations) {
    const icon = e.verdict === "ok"
      ? "✅"
      : e.verdict === "internal"
      ? "➡️ "
      : "⛔";
    console.log(
      `${icon} [${e.bump.ecosystem}] ${e.bump.name}@${e.bump.version} — ${e.reason}`,
    );
  }

  const blocked = violations(evaluations);
  if (blocked.length > 0) {
    console.error(
      `\n❌ ${blocked.length} dependency bump(s) violate the ${thresholdHours}h quarantine.`,
    );
    return 1;
  }
  console.log(
    `\n✅ All external bumps clear the ${thresholdHours}h quarantine.`,
  );
  return 0;
}

if (import.meta.main) {
  Deno.exit(await main());
}
