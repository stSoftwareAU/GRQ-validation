// Shared assertions and parsing helpers for the GitHub Actions workflow tests
// (Issue #202).
//
// The workflow tests used to assert behaviour by regex-matching the command
// *text* inside `.github/workflows/*.yml` — e.g. `/\bdeno\s+fmt\s+--check\b/`
// on a joined blob of every step's `run` script. That is the
// grep-as-assertion anti-pattern: a behaviour-preserving edit (reordering
// flags, splitting a step, continuing a line with `\`) breaks the test even
// though CI does the same thing.
//
// These helpers replace the source-text greps with structured assertions on
// the parsed workflow: load the YAML once, look at steps as data, and decide
// whether a step *invokes a tool/subcommand* by tokenising the command rather
// than matching its exact spelling. The SHA-pinning supply-chain guard — the
// one genuine source-text invariant, since it is about the literal `uses:`
// ref — is deduplicated here so the fix lands in a single place.

import { assert, assertEquals } from "@std/assert";
import { parse as parseYaml } from "@std/yaml";

export interface WorkflowStep {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

export interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  environment?: string | { name: string; url?: string };
  outputs?: Record<string, string>;
  "runs-on"?: string;
  "timeout-minutes"?: number;
  container?: { image?: string } | string;
  env?: Record<string, string>;
  permissions?: Record<string, string>;
  steps?: WorkflowStep[];
}

export interface Workflow {
  name?: string;
  permissions?: Record<string, string>;
  concurrency?: Record<string, unknown>;
  jobs?: Record<string, WorkflowJob>;
}

/** Read and parse a workflow file, returning both the raw text and the doc. */
export async function loadWorkflow(
  path: string,
): Promise<{ text: string; doc: Workflow }> {
  const text = await Deno.readTextFile(path);
  return { text, doc: parseYaml(text) as Workflow };
}

/** Assert a named job binds to the required GitHub deployment Environment. */
export function assertJobEnvironment(
  doc: Workflow,
  jobName: string,
  expected: string,
): void {
  const job = doc.jobs?.[jobName];
  assert(job, `${jobName} job must exist`);
  const environment = typeof job.environment === "string"
    ? job.environment
    : job.environment?.name;
  assert(
    environment === expected,
    `${jobName} must bind to the ${expected} Environment`,
  );
}

/**
 * Return the workflow's `on` trigger map. YAML 1.1 parses a bare `on:` key as
 * the boolean `true`, so accept either spelling.
 */
export function workflowTriggers(
  doc: Workflow,
): Record<string, unknown> | undefined {
  const raw = doc as Record<string, unknown>;
  return (raw.on ?? raw["true"] ??
    raw[true as unknown as string]) as Record<string, unknown> | undefined;
}

/**
 * The `branches:` filter of a trigger, or `undefined` when the trigger is
 * present but unfiltered (a bare `pull_request:` runs on every base branch).
 * Returns `null` when the trigger itself is absent.
 */
export function triggerBranches(
  doc: Workflow,
  trigger: string,
): string[] | undefined | null {
  const on = workflowTriggers(doc);
  if (!on || !(trigger in on)) return null;
  const spec = on[trigger] as { branches?: string[] } | null | undefined;
  return spec?.branches;
}

interface FilterToken {
  /** A literal character, or `*` (no `/`) / `**` (anything) wildcards. */
  kind: "literal" | "star" | "globstar";
  char?: string;
  /** `?` (zero or one) or `+` (one or more) applied to this element. */
  quantifier?: "?" | "+";
}

function tokenizeFilterPattern(pattern: string): FilterToken[] {
  const tokens: FilterToken[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*") {
      const globstar = pattern[i + 1] === "*";
      if (globstar) i++;
      tokens.push({ kind: globstar ? "globstar" : "star" });
    } else if ((char === "?" || char === "+") && tokens.length > 0) {
      // Quantifiers apply to the preceding pattern element.
      tokens[tokens.length - 1].quantifier = char;
    } else {
      tokens.push({ kind: "literal", char });
    }
  }
  return tokens;
}

function tokenMatchesChar(token: FilterToken, char: string): boolean {
  if (token.kind === "globstar") return true;
  if (token.kind === "star") return char !== "/";
  return token.char === char;
}

function matchTokens(
  tokens: FilterToken[],
  ti: number,
  text: string,
  si: number,
): boolean {
  if (ti === tokens.length) return si === text.length;
  const token = tokens[ti];
  const repeats = token.kind !== "literal" || token.quantifier === "+";
  const min = token.kind !== "literal" || token.quantifier === "?" ? 0 : 1;
  let count = 0;
  let pos = si;
  while (true) {
    if (count >= min && matchTokens(tokens, ti + 1, text, pos)) return true;
    if (pos >= text.length || !tokenMatchesChar(token, text[pos])) return false;
    if (!repeats && count === 1) return false;
    count++;
    pos++;
  }
}

/**
 * True when `text` matches one GitHub Actions filter pattern.
 *
 * Follows the documented filter-pattern semantics: `*` matches any character
 * except `/`, `**` matches any character including `/`, `?` matches zero or
 * one of the preceding character, `+` matches one or more of the preceding
 * character, and every other character is literal. This is why `["*"]` does
 * *not* match a `milestone/<slug>` base branch (Issue #788). Matching walks
 * the pattern directly rather than compiling it into a regular expression.
 */
function filterPatternMatches(pattern: string, text: string): boolean {
  return matchTokens(tokenizeFilterPattern(pattern), 0, text, 0);
}

/**
 * True when a workflow's `branches:` filter runs for a pull request against
 * `branch`. An absent filter (`undefined`) means "every branch". A leading
 * `!` marks an exclusion: the branch must match at least one positive pattern
 * and no negative one.
 */
export function branchFilterMatches(
  branches: string[] | undefined,
  branch: string,
): boolean {
  if (branches === undefined) return true;
  const positive = branches.filter((p) => !p.startsWith("!"));
  const negative = branches.filter((p) => p.startsWith("!")).map((p) =>
    p.slice(1)
  );
  if (negative.some((p) => filterPatternMatches(p, branch))) return false;
  return positive.some((p) => filterPatternMatches(p, branch));
}

/** Representative milestone integration branch used by the gate assertions. */
export const MILESTONE_BRANCH = "milestone/star-filter-controls";

/**
 * Assert a workflow's `pull_request` trigger runs for a milestone integration
 * PR. Milestone sub-issue PRs target a shared `milestone/<slug>` branch, and a
 * `branches: ["*"]` filter skips them because `*` does not match `/` — so the
 * gate would be silently absent from every sub-issue PR (Issue #788).
 */
export function assertPullRequestRunsOnMilestone(doc: Workflow): void {
  const branches = triggerBranches(doc, "pull_request");
  assert(branches !== null, "workflow must trigger on pull_request");
  assert(
    branchFilterMatches(branches, MILESTONE_BRANCH),
    `pull_request filter ${
      JSON.stringify(branches)
    } does not match ${MILESTONE_BRANCH} — the gate would be skipped`,
  );
}

/**
 * Every step across every job, or just the named job's steps when `jobName`
 * is given (empty array when the job or its steps are absent).
 */
export function workflowSteps(
  doc: Workflow,
  jobName?: string,
): WorkflowStep[] {
  const jobs = doc.jobs ?? {};
  if (jobName !== undefined) return jobs[jobName]?.steps ?? [];
  return Object.values(jobs).flatMap((job) => job.steps ?? []);
}

/** Require each Codecov action in a coverage job to name this repository. */
export function assertCodecovRepository(doc: Workflow, jobName: string): void {
  const uploads = workflowSteps(doc, jobName).filter((step) =>
    step.uses?.startsWith("codecov/codecov-action@")
  );
  assert(uploads.length > 0, `${jobName} must upload to Codecov`);
  for (const upload of uploads) {
    assertEquals(
      upload.with?.slug,
      "stSoftwareAU/GRQ-validation",
      `${jobName}: Codecov slug must target stSoftwareAU/GRQ-validation`,
    );
  }
}

/**
 * Split a shell script into individual command segments. Line continuations
 * (`\` at end-of-line) are joined first, then the script is split on newlines
 * and the common shell separators so each segment is a single invocation.
 */
export function commandSegments(script: string): string[] {
  return script
    .replace(/\s*\\\r?\n\s*/g, " ")
    .split(/\r?\n|&&|\|\||[;|&]/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

export interface ToolInvocation {
  /** Expected first non-flag token after the tool (its subcommand). */
  subcommand?: string;
  /**
   * Tokens (flags or operands) that must all appear after the tool token. A
   * required arg matches a token exactly or as the name part of `name=value`,
   * so `--coverage` matches `--coverage=cov_profile`.
   */
  args?: string[];
}

function segmentInvokes(
  segment: string,
  tool: string,
  opts: ToolInvocation,
): boolean {
  const tokens = segment.split(/\s+/).filter(Boolean);
  const toolIdx = tokens.indexOf(tool);
  if (toolIdx === -1) return false;
  const after = tokens.slice(toolIdx + 1);
  if (opts.subcommand !== undefined) {
    const firstOperand = after.find((token) => !token.startsWith("-"));
    if (firstOperand !== opts.subcommand) return false;
  }
  if (opts.args) {
    const matchesArg = (arg: string) =>
      after.some((token) => token === arg || token.startsWith(`${arg}=`));
    if (!opts.args.every(matchesArg)) return false;
  }
  return true;
}

/**
 * True when any step's `run` invokes `tool` with the optional `subcommand`
 * and all required `args`. Operates on the parsed steps and tokenises each
 * command, so flag reordering, extra flags, and `\`-continued lines are all
 * tolerated — only the semantic invariant (which tool/subcommand runs) is
 * asserted, never the exact source-text spelling.
 */
export function invokesTool(
  steps: WorkflowStep[],
  tool: string,
  opts: ToolInvocation = {},
): boolean {
  return steps.some((step) =>
    commandSegments(step.run ?? "").some((segment) =>
      segmentInvokes(segment, tool, opts)
    )
  );
}

/** Index of the first step whose `run` invokes `tool` (or -1 if none). */
export function stepIndexInvoking(
  steps: WorkflowStep[],
  tool: string,
  opts: ToolInvocation = {},
): number {
  return steps.findIndex((step) => invokesTool([step], tool, opts));
}

/** Index of the first step that uses an action whose ref starts with `prefix`. */
export function stepIndexUsing(
  steps: WorkflowStep[],
  prefix: string,
): number {
  return steps.findIndex((step) =>
    typeof step.uses === "string" && step.uses.startsWith(prefix)
  );
}

/** A `uses: <action>@<40-char-sha>` line, capturing the action reference. */
const SHA_PINNED_USES_RE = /^\s*-?\s*uses:\s*([^\s@]+)@[0-9a-f]{40}/;

/**
 * The `vMAJOR` from the first `<actionPrefix>@vN` token in `line`, or `NaN`
 * when none is present. Plain string search keeps the action name out of any
 * regular expression source.
 */
function annotatedMajorIn(line: string, actionPrefix: string): number {
  const needle = `${actionPrefix}@v`;
  let at = line.indexOf(needle);
  while (at !== -1) {
    const digits = line.slice(at + needle.length).match(/^\d+/);
    if (digits) return Number(digits[0]);
    at = line.indexOf(needle, at + 1);
  }
  return NaN;
}

/**
 * The `vMAJOR` recorded in the version-annotation comment directly above each
 * SHA-pinned `uses: <actionPrefix>@<40-char-sha>` line, in source order.
 *
 * A GitHub Actions pin is an opaque 40-char SHA, so the adjacent
 * `# owner/action@vX.Y.Z` comment is the only human-readable record of which
 * release the SHA points at — and the record an audit reads to judge the
 * runtime the action ships (Issue #789). When that comment drifts from the SHA
 * it labels, the audit misjudges the runtime. Each returned entry is the major
 * version parsed from the nearest preceding comment (blank lines skipped), or
 * `NaN` when no `@vN` annotation precedes the pin. Empty when the action is
 * unused.
 */
export function annotatedActionMajors(
  text: string,
  actionPrefix: string,
): number[] {
  const lines = text.split("\n");
  const majors: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].match(SHA_PINNED_USES_RE)?.[1] !== actionPrefix) continue;
    // Walk up through the contiguous comment block above the pin (skipping a
    // blank gap), so a multi-line annotation is matched wherever the `@vN`
    // token sits within it.
    let j = i - 1;
    while (j >= 0 && lines[j].trim() === "") j--;
    let major = NaN;
    while (j >= 0 && lines[j].trim().startsWith("#")) {
      major = annotatedMajorIn(lines[j], actionPrefix);
      if (!Number.isNaN(major)) break;
      j--;
    }
    majors.push(major);
  }
  return majors;
}

/**
 * Assert every SHA-pinned `actions/setup-node` step is annotated with a
 * node24-era major (v5 or newer). setup-node v4 and older ship the `node20`
 * Actions runtime, which GitHub removes on 2026-09-16; an annotation still
 * claiming v4 either pins the removed runtime or misrecords the release the SHA
 * points at, misleading the runtime audit (Issue #789).
 */
export function assertSetupNodeRuntimeSupported(text: string): void {
  const majors = annotatedActionMajors(text, "actions/setup-node");
  assert(majors.length > 0, "workflow must pin actions/setup-node");
  for (const major of majors) {
    assert(
      Number.isFinite(major),
      "each actions/setup-node pin must carry a `# actions/setup-node@vX.Y.Z` version annotation recording the release it points at",
    );
    assert(
      major >= 5,
      `actions/setup-node must be annotated with a node24-era major (v5+); found v${major}, which maps to the removed node20 runtime`,
    );
  }
}

/**
 * Assert every SHA-pinned `actions/cache` step is annotated with a node24-era
 * major (v5 or newer). actions/cache v4 and older ship the `node20` Actions
 * runtime, which GitHub removes on 2026-09-16; an annotation still claiming v4
 * either pins the removed runtime or misrecords the release the SHA points at,
 * misleading the runtime audit (Issue #790).
 */
export function assertCacheRuntimeSupported(text: string): void {
  const majors = annotatedActionMajors(text, "actions/cache");
  assert(majors.length > 0, "workflow must pin actions/cache");
  for (const major of majors) {
    assert(
      Number.isFinite(major),
      "each actions/cache pin must carry a `# actions/cache@vX.Y.Z` version annotation recording the release it points at",
    );
    assert(
      major >= 5,
      `actions/cache must be annotated with a node24-era major (v5+); found v${major}, which maps to the removed node20 runtime`,
    );
  }
}

/**
 * Assert every `uses:` action in the workflow source is pinned to a 40-char
 * commit SHA, not a mutable tag/branch. SHA pinning is a genuine source-text
 * invariant (the literal ref is what runs), so this is the one grep we keep —
 * deduplicated here per Issue #202 so the supply-chain guard lands once.
 */
export function assertActionsPinnedToSha(text: string): void {
  const usesLines = text.split("\n").filter((line) =>
    /^\s*-?\s*uses:/.test(line)
  );
  assert(usesLines.length > 0, "workflow must use at least one action");
  for (const line of usesLines) {
    assert(
      /@[0-9a-f]{40}\s*$/.test(line.trim()),
      `action not pinned to 40-char SHA: ${line.trim()}`,
    );
  }
}

/** The file every `denoland/setup-deno` step reads its Deno version from. */
export const DENO_VERSION_FILE = ".deno-version";

/**
 * Assert every `denoland/setup-deno` step in the workflow installs the Deno
 * pinned in `.deno-version` (`deno-version-file: .deno-version`) and none
 * names its own version with `deno-version:`. Hosts and CI read the same file,
 * so moving to a new Deno is a one-line change in one place (Deno migration
 * phase 0). Returns how many setup-deno steps were checked.
 */
export function assertSetupDenoReadsVersionFile(
  doc: Workflow,
  label = "workflow",
): number {
  const steps = workflowSteps(doc).filter((step) =>
    typeof step.uses === "string" &&
    step.uses.startsWith("denoland/setup-deno@")
  );
  for (const step of steps) {
    const input = step.with ?? {};
    assert(
      !("deno-version" in input),
      `${label}: setup-deno must not set deno-version (found ${
        JSON.stringify(input["deno-version"])
      }); read it from ${DENO_VERSION_FILE} instead`,
    );
    assert(
      input["deno-version-file"] === DENO_VERSION_FILE,
      `${label}: setup-deno must set deno-version-file: ${DENO_VERSION_FILE}`,
    );
  }
  return steps.length;
}

/**
 * Assert `.deno-version` text holds exactly one exact Deno 2.9.x version
 * (no range, no `v` prefix, no extra lines) followed by a newline.
 */
export function assertDenoVersionFilePin(text: string): void {
  assert(
    /^2\.9\.\d+\n$/.test(text),
    `${DENO_VERSION_FILE} must hold one exact 2.9.x version and a newline, got: ${
      JSON.stringify(text)
    }`,
  );
}

/**
 * The first patched release of each Node line CI may run (Issue #927): the
 * 9 December 2026 security releases for 22 and 24, and the V8 `JSON.parse` fix
 * for 26.
 */
const NODE_PATCHED_FLOORS: Record<number, [number, number]> = {
  22: [24, 0],
  24: [24, 0],
  26: [15, 1],
};

/**
 * Assert every `actions/setup-node` step pins one exact Node release at or
 * above its line's patched floor, and that the very next step fails the job
 * unless that release is the one running (Issue #927). Returns how many
 * setup-node steps were checked.
 */
export function assertSetupNodePinned(
  doc: Workflow,
  label = "workflow",
): number {
  let checked = 0;
  for (const job of Object.keys(doc.jobs ?? {})) {
    const steps = workflowSteps(doc, job);
    steps.forEach((step, index) => {
      if (!step.uses?.startsWith("actions/setup-node@")) return;
      const pin = String(step.with?.["node-version"]);
      const match = pin.match(/^(\d+)\.(\d+)\.(\d+)$/);
      assert(
        match,
        `${label}: job '${job}' must pin an exact Node release, got: ${pin}`,
      );
      const [major, minor, patch] = match.slice(1).map(Number);
      const floor = NODE_PATCHED_FLOORS[major];
      assert(floor, `${label}: no patched floor is recorded for Node ${major}`);
      assert(
        minor > floor[0] || (minor === floor[0] && patch >= floor[1]),
        `${label}: Node ${pin} is below the patched floor for Node ${major}`,
      );
      assert(
        steps[index + 1]?.run?.trim() ===
          `test "$(node --version)" = "v${pin}"`,
        `${label}: job '${job}' must assert Node v${pin} directly after setup-node`,
      );
      checked++;
    });
  }
  return checked;
}

/** Require a lockfile-keyed Deno cache before the named job's Deno commands. */
export function assertDenoDependencyCache(
  doc: Workflow,
  jobName: string,
): void {
  const job = doc.jobs?.[jobName];
  assert(job, `${jobName}: job must exist`);
  assertEquals(
    job.env?.DENO_DIR,
    "${{ github.workspace }}/.deno-cache",
    "job DENO_DIR",
  );
  const steps = job.steps ?? [];
  const setup = stepIndexUsing(steps, "denoland/setup-deno@");
  assert(setup >= 0, "setup-deno must exist");
  const cacheIndex = stepIndexUsing(steps, "actions/cache@");
  assert(cacheIndex >= 0, "Deno cache must exist");
  assertEquals(
    cacheIndex,
    setup + 1,
    "cache must immediately follow setup-deno",
  );
  const cache = steps[cacheIndex];
  assertEquals(cache.if, undefined, "cache must be unconditional");
  assertEquals(
    cache.with?.path,
    "${{ env.DENO_DIR }}",
    "cache path must use DENO_DIR",
  );
  assertEquals(
    cache.with?.key,
    "deno-${{ runner.os }}-${{ hashFiles('deno.lock') }}",
    "cache key must hash deno.lock",
  );
  assertEquals(
    String(cache.with?.["restore-keys"]).trim(),
    "deno-${{ runner.os }}-",
    "cache restore prefix",
  );
  assert(
    steps.some((step) => invokesTool([step], "deno")),
    "job must invoke Deno",
  );
  steps.forEach((step, index) => {
    if (index === cacheIndex || invokesTool([step], "deno")) {
      assertEquals(
        step.env?.DENO_DIR ?? job.env?.DENO_DIR,
        job.env?.DENO_DIR,
        "effective DENO_DIR must match cache",
      );
    }
    if (invokesTool([step], "deno")) {
      assert(index > cacheIndex, "cache must precede Deno commands");
    }
  });
}
