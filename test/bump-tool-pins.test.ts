import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const script = join(import.meta.dirname, "..", "scripts", "bump-tool-pins.ts");
const DAY_MS = 86_400_000;

/** An ISO time the given number of days before now. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

/** What the stand-ins for the npm registry and GitHub answer in one run. */
interface Answers {
  /** What npm-check-updates prints for its own package. */
  ncu: Record<string, string>;
  /** The release list GitHub returns for pinact. */
  releases: Record<string, unknown>[];
}

/** The Makefile the script rewrote, what it logged, and the arguments npx was given. */
interface Run {
  status: number | null;
  makefile: string;
  stderr: string;
  npxArgs: string[];
}

/**
 * Runs the script against a Makefile holding the given pins, with `gh` and
 * `npx` on PATH replaced by stand-ins that print the canned answers.
 */
function runScript(answers: Answers, ncu = "23.0.2", pinact = "v3.10.0"): Run {
  const dir = mkdtempSync(join(tmpdir(), "bump-tool-pins-"));
  const makefile = join(dir, "Makefile");
  writeFileSync(
    makefile,
    `MIN_AGE_DAYS := 3\nNCU_VERSION := ${ncu}\nPINACT_VERSION := ${pinact}\n`,
  );
  writeFileSync(join(dir, "ncu.json"), JSON.stringify(answers.ncu));
  writeFileSync(join(dir, "releases.json"), JSON.stringify(answers.releases));
  writeFileSync(join(dir, "gh"), `#!/bin/sh\ncat '${dir}/releases.json'\n`, { mode: 0o755 });
  writeFileSync(
    join(dir, "npx"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${dir}/npx-args'\ncat '${dir}/ncu.json'\n`,
    { mode: 0o755 },
  );
  const result = spawnSync(process.execPath, [script, makefile, "3"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env["PATH"] ?? ""}` },
  });
  return {
    status: result.status,
    makefile: readFileSync(makefile, "utf8"),
    stderr: result.stderr,
    npxArgs: readFileSync(join(dir, "npx-args"), "utf8").trimEnd().split("\n"),
  };
}

function release(tag: string, publishedAt: string | null, extra: Record<string, boolean> = {}) {
  return { tag_name: tag, draft: false, prerelease: false, published_at: publishedAt, ...extra };
}

describe("scripts/bump-tool-pins.ts", () => {
  it("moves NCU_VERSION to the release npm-check-updates offers past the cooldown", () => {
    const run = runScript({ ncu: { "npm-check-updates": "23.1.1" }, releases: [] });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.makefile, /^NCU_VERSION := 23\.1\.1$/m);
    assert.match(run.stderr, /I: moved NCU_VERSION from 23\.0\.2 to 23\.1\.1/);
  });

  it("asks the pinned npm-check-updates with a cooldown that reaches back to the cutoff", () => {
    const run = runScript({ ncu: {}, releases: [] });

    assert.equal(run.npxArgs[1], "npm-check-updates@23.0.2");
    const cooldown = run.npxArgs[run.npxArgs.indexOf("--cooldown") + 1] ?? "";
    assert.match(cooldown, /^\d+m$/);
    assert.ok(
      Number.parseInt(cooldown, 10) >= 3 * 24 * 60,
      `${cooldown} is shorter than three days`,
    );
  });

  it("keeps NCU_VERSION when npm-check-updates offers no upgrade", () => {
    const run = runScript({ ncu: {}, releases: [] });

    assert.match(run.makefile, /^NCU_VERSION := 23\.0\.2$/m);
    assert.match(run.stderr, /I: NCU_VERSION stays at 23\.0\.2/);
  });

  it("skips a pinact release younger than the cutoff for the newest one before it", () => {
    const run = runScript({
      ncu: {},
      releases: [
        release("v3.11.0", daysAgo(1)),
        release("v3.10.1", daysAgo(10)),
        release("v3.10.0", daysAgo(20)),
      ],
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.makefile, /^PINACT_VERSION := v3\.10\.1$/m);
    assert.match(run.stderr, /I: skipped pinact v3\.11\.0: published .*, after the cutoff/);
    assert.match(run.stderr, /I: moved PINACT_VERSION from v3\.10\.0 to v3\.10\.1/);
  });

  it("takes a newer major once it is older than the cutoff", () => {
    const run = runScript({
      ncu: {},
      releases: [release("v5.0.2", daysAgo(10)), release("v3.10.1", daysAgo(30))],
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.makefile, /^PINACT_VERSION := v5\.0\.2$/m);
  });

  it("skips a too-young new major for the newest release of the major before it", () => {
    const run = runScript({
      ncu: {},
      releases: [release("v5.0.0", daysAgo(1)), release("v3.10.1", daysAgo(30))],
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.makefile, /^PINACT_VERSION := v3\.10\.1$/m);
    assert.match(run.stderr, /I: skipped pinact v5\.0\.0: published .*, after the cutoff/);
  });

  it("leaves out drafts and pre-releases", () => {
    const run = runScript({
      ncu: {},
      releases: [
        release("v3.12.0", daysAgo(5), { draft: true }),
        release("v3.11.0", daysAgo(5), { prerelease: true }),
        release("v3.10.1", daysAgo(10)),
      ],
    });

    assert.match(run.makefile, /^PINACT_VERSION := v3\.10\.1$/m);
  });

  it("holds a pinact release with no publish time", () => {
    const run = runScript({
      ncu: {},
      releases: [release("v3.11.0", null), release("v3.10.1", daysAgo(10))],
    });

    assert.match(run.makefile, /^PINACT_VERSION := v3\.10\.1$/m);
    assert.match(run.stderr, /W: held pinact v3\.11\.0: GitHub gives it no publish time/);
  });

  it("keeps PINACT_VERSION and says so when no release is older than the cutoff", () => {
    const run = runScript({ ncu: {}, releases: [release("v3.11.0", daysAgo(1))] });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.makefile, /^PINACT_VERSION := v3\.10\.0$/m);
    assert.match(run.stderr, /W: no pinact release was published before /);
    assert.match(run.stderr, /I: PINACT_VERSION stays at v3\.10\.0/);
  });
});
