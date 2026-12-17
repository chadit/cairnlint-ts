/**
 * Moves the Makefile's NCU_VERSION and PINACT_VERSION pins to the newest
 * release public for at least the given number of days, so a hijacked release
 * of either tool never runs. A newer release is skipped for the newest one
 * before the cutoff, and a pinact release with no publish time is held. The
 * moved pins take effect on the next `make update-deps`.
 *
 * Usage: node scripts/bump-tool-pins.ts <makefile> <min-age-days>
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
// One page reaches months past three days: pinact publishes a few releases a month.
const PINACT_RELEASES = "repos/suzuki-shunsuke/pinact/releases?per_page=100";
// A full page runs to megabytes of release notes, past spawnSync's 1 MiB
// default buffer, so gh keeps only the fields this script reads.
const RELEASE_FIELDS = "map({tag_name, draft, prerelease, published_at})";

/** The fields of a GitHub release this script reads; GitHub's answer is not trusted to have them. */
interface Release {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  published_at?: unknown;
}

function info(message: string): void {
  process.stderr.write(`I: ${message}\n`);
}

function warn(message: string): void {
  process.stderr.write(`W: ${message}\n`);
}

function die(message: string): never {
  process.stderr.write(`E: ${message}\n`);
  process.exit(1);
}

/** Runs a command and returns its stdout; its stderr passes through, and any failure ends the script. */
function run(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error !== undefined) die(`${command} did not start: ${result.error.message}`);
  if (result.status !== 0) die(`${command} ${args.join(" ")} exited with status ${result.status}`);
  return result.stdout;
}

function parseJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return die(`${source} did not print JSON`);
  }
}

/**
 * Asks npm-check-updates at the current pin for its own newest release past
 * the cutoff, the same fallback it applies to package.json.
 */
function nextNcu(current: string, cutoffMs: number): string {
  const dir = mkdtempSync(join(tmpdir(), "ncu-pin-"));
  try {
    const manifest = join(dir, "package.json");
    writeFileSync(manifest, JSON.stringify({ dependencies: { "npm-check-updates": current } }));
    // ncu counts its cooldown back from its own clock, which runs later than
    // the cutoff was taken, so rounding up keeps its window from starting after the cutoff.
    const cooldown = `${Math.ceil((Date.now() - cutoffMs) / MINUTE_MS)}m`;
    const args = ["--yes", `npm-check-updates@${current}`, "--packageFile", manifest];
    const upgraded = parseJson(
      run("npx", [...args, "--cooldown", cooldown, "--jsonUpgraded"]),
      "npm-check-updates",
    );
    if (typeof upgraded !== "object" || upgraded === null)
      die("npm-check-updates printed no JSON object");
    const next: unknown = (upgraded as Record<string, unknown>)["npm-check-updates"];
    if (next === undefined) return current;
    if (typeof next !== "string" || !/^\d+\.\d+\.\d+$/.test(next)) {
      die(`npm-check-updates offered ${String(next)}, which is not an exact release`);
    }
    return next;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The release's tag and publish time when it may be pinned; otherwise logs why it may not. */
function pinnable(
  release: Release,
  cutoffMs: number,
): { tag: string; published: number } | undefined {
  if (release.draft !== false || release.prerelease !== false) return undefined;
  const tag = String(release.tag_name);
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) {
    warn(`held pinact ${tag}: its tag is not an exact vMAJOR.MINOR.PATCH release`);
    return undefined;
  }
  const published =
    typeof release.published_at === "string" ? Date.parse(release.published_at) : Number.NaN;
  if (Number.isNaN(published)) {
    warn(`held pinact ${tag}: GitHub gives it no publish time`);
    return undefined;
  }
  if (published >= cutoffMs) {
    info(`skipped pinact ${tag}: published ${String(release.published_at)}, after the cutoff`);
    return undefined;
  }
  return { tag, published };
}

/**
 * The pinact release of any major that GitHub published last before the
 * cutoff, or the current pin when there is none. The Makefile takes the Go
 * import path's major from the pin, so a new major runs without other edits.
 */
function nextPinact(current: string, cutoffMs: number): string {
  const releases = parseJson(run("gh", ["api", PINACT_RELEASES, "--jq", RELEASE_FIELDS]), "gh api");
  if (!Array.isArray(releases)) die("gh api did not return a list of releases");
  let newest: { tag: string; published: number } | undefined;
  for (const release of releases as Release[]) {
    const candidate = pinnable(release, cutoffMs);
    if (
      candidate !== undefined &&
      (newest === undefined || candidate.published > newest.published)
    ) {
      newest = candidate;
    }
  }
  if (newest === undefined) {
    warn(`no pinact release was published before ${new Date(cutoffMs).toISOString()}`);
    return current;
  }
  return newest.tag;
}

/** Rewrites the `<name> := <version>` line of the Makefile text to the version `next` picks. */
function movePin(
  text: string,
  name: string,
  cutoffMs: number,
  next: (current: string, cutoffMs: number) => string,
): string {
  const line = new RegExp(`^${name} := (\\S+)$`, "m");
  const current = line.exec(text)?.[1];
  if (current === undefined) die(`the Makefile has no "${name} := <version>" line`);
  const version = next(current, cutoffMs);
  if (version === current) {
    info(`${name} stays at ${current}`);
    return text;
  }
  info(`moved ${name} from ${current} to ${version}`);
  return text.replace(line, `${name} := ${version}`);
}

const [makefile, days] = process.argv.slice(2);
if (makefile === undefined || days === undefined || !/^\d+$/.test(days)) {
  die("usage: node scripts/bump-tool-pins.ts <makefile> <min-age-days>");
}
const cutoffMs = Date.now() - Number(days) * DAY_MS;
info(`taking tool releases published before ${new Date(cutoffMs).toISOString()}`);
const before = readFileSync(makefile, "utf8");
const after = movePin(
  movePin(before, "NCU_VERSION", cutoffMs, nextNcu),
  "PINACT_VERSION",
  cutoffMs,
  nextPinact,
);
if (after !== before) writeFileSync(makefile, after);
