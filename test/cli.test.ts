import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { agentEnvVars } from "../src/agent.ts";

const cli = join(import.meta.dirname, "..", "src", "cli.ts");
const project = join(import.meta.dirname, "testdata", "project");

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  tempDir: string;
}

/**
 * Runs the CLI, in the fixture project unless told otherwise, with a private
 * temp directory and none of the variables that switch agent mode on, since
 * the test itself may run under an AI coding tool.
 */
function runCli(args: string[], extraEnv: Record<string, string> = {}, cwd = project): Run {
  const tempDir = mkdtempSync(join(tmpdir(), "cairnlint-ts-e2e-"));
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: tempDir, ...extraEnv };
  for (const key of agentEnvVars) {
    if (!(key in extraEnv)) {
      delete env[key];
    }
  }

  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });

  return { status: result.status, stdout: result.stdout, stderr: result.stderr, tempDir };
}

/** Pulls the findings file path out of the one stderr line agent mode prints. */
function findingsPath(stderr: string): string {
  const match = /^\[agent\] heuristic findings written to (.+)$/m.exec(stderr);
  assert.ok(match?.[1], `no summary line in stderr:\n${stderr}`);

  return match[1];
}

/** Checks that a run exited cleanly and returns the lines of the findings file it names. */
function writtenFindings(run: Run): string[] {
  assert.equal(run.status, 0, run.stderr);

  return readFileSync(findingsPath(run.stderr), "utf8").trimEnd().split("\n");
}

/** Lists the findings files a run left in its temp directory. */
function findingsFiles(tempDir: string): string[] {
  return readdirSync(tempDir).filter((name) => name.startsWith("cairnlint-agent-"));
}

const src = join(project, "src");

const srcFindings = [
  `${src}/render.ts:5:17: [agent] function validate returns without doing the work its signature implies: a one-line function that can fail but never acts is usually an unfinished stub`,
  `${src}/render.ts:9:35: [agent] parameter strict of render receives true at all 2 call sites in this program; the choice it encodes is never made`,
  `${src}/store.ts:1:18: [agent] interface Store has exactly one implementing class in this program (FileStore); using FileStore directly removes the interface and the indirection at its call sites`,
  `${src}/store.ts:11:14: [agent] class LoggedStore wraps one field and every one of its 1 methods forwards; callers can hold the wrapped value directly`,
];

describe("cairnlint-ts CLI", () => {
  it("writes agent findings to the temp file in the Go line format", () => {
    const run = runCli(["--agent", "src"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "");
    const path = findingsPath(run.stderr);
    assert.ok(path.startsWith(run.tempDir), `${path} is not under ${run.tempDir}`);
    assert.match(path, /cairnlint-agent-\d+\.txt$/);
    assert.deepEqual(readFileSync(path, "utf8").trimEnd().split("\n"), srcFindings);
  });

  it("lints a relative path that climbs out of the working directory", () => {
    const run = runCli(["--agent", "../src"], {}, join(project, "clean"));

    assert.deepEqual(writtenFindings(run), srcFindings);
  });

  it("lints a package directory whose only tsconfig.json is at the monorepo root", () => {
    const monorepo = join(import.meta.dirname, "testdata", "monorepo");
    const run = runCli(["--agent", "packages/foo/src"], {}, monorepo);

    assert.deepEqual(writtenFindings(run), [
      `${monorepo}/packages/foo/src/size.ts:1:31: [agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made`,
    ]);
  });

  it("lints an absolute path outside the working directory", () => {
    const run = runCli(["--agent", src], {}, tmpdir());

    assert.deepEqual(writtenFindings(run), srcFindings);
  });

  it("prints findings to stderr with exit 3 when the findings file cannot be written", () => {
    const readOnly = mkdtempSync(join(tmpdir(), "cairnlint-ts-ro-"));
    chmodSync(readOnly, 0o500);
    const run = runCli(["--agent", "src"], { TMPDIR: readOnly });

    assert.equal(run.status, 3, run.stderr);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^W: cannot write the agent findings file/m);
    for (const line of srcFindings) {
      assert.ok(run.stderr.includes(`${line}\n`), `missing from stderr: ${line}`);
    }
    assert.deepEqual(readdirSync(readOnly), []);
  });

  it("runs nothing outside agent mode and writes no file", () => {
    const run = runCli(["src"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^W: no rules run outside agent mode/);
    assert.doesNotMatch(run.stderr, /heuristic findings written/);
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("writes no file when the paths hold no findings", () => {
    const run = runCli(["--agent", "clean"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("honors disable comments for the whole-program rules and passthrough", () => {
    const run = runCli(["--agent", "suppressed"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("finds nothing to lint in a JavaScript-only directory", () => {
    const run = runCli(["--agent", "jsonly"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("finds nothing to lint in a declaration file passed by name", () => {
    const run = runCli(["--agent", "types/shape.d.ts"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("fails the run for a path that does not exist", () => {
    const run = runCli(["--agent", "missing"]);

    assert.equal(run.status, 1);
    assert.equal(run.stderr, `E: ${join(project, "missing")}: no such file or directory\n`);
  });

  it("fails the run for a misspelled cairnlint rule in a disable comment", () => {
    const run = runCli(["--agent", "typo"]);

    assert.equal(run.status, 1);
    assert.match(
      run.stderr,
      /^E: \S+\/typo\/misspelled\.ts:1:1: Definition for rule 'cairnlint\/agentstubody' was not found\.$/m,
    );
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("warns about a file outside every tsconfig and skips it", () => {
    const run = runCli(["--agent", "outside"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      run.stderr,
      `W: ${join(project, "outside", "loose.ts")}: no tsconfig.json includes this file, skipped\n`,
    );
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("keeps checking the other paths after skipping a file outside every tsconfig", () => {
    const run = runCli(["--agent", "outside", "src"]);

    assert.match(run.stderr, /^W: \S+\/outside\/loose\.ts: no tsconfig\.json includes this file/m);
    assert.deepEqual(writtenFindings(run), srcFindings);
  });

  it("rejects an unknown flag as a usage error", () => {
    const run = runCli(["--fix", "src"]);

    assert.equal(run.status, 2);
    assert.match(run.stderr, /^E: unknown flag --fix/);
  });

  it("rejects a run with no paths as a usage error", () => {
    const run = runCli(["--agent"]);

    assert.equal(run.status, 2);
    assert.match(run.stderr, /^E: no paths given/);
  });

  it("prints help on stdout", () => {
    const run = runCli(["--help"]);

    assert.equal(run.status, 0);
    assert.match(run.stdout, /^Usage: cairnlint-ts \[--agent\] <path>\.\.\./);
  });

  // A literal copy of the Go tool's list (cairnlint README "Auto-detection via
  // environment variables"), so a name dropped from src/agent.ts fails here.
  const goAgentVars = [
    "AI_AGENT",
    "AGENT",
    "CLAUDECODE",
    "CODEX_SANDBOX",
    "CODEX_THREAD_ID",
    "GEMINI_CLI",
    "CURSOR_AGENT",
    "QWEN_CODE",
    "GOOSE_TERMINAL",
    "CLINE_ACTIVE",
    "AUGMENT_AGENT",
    "TRAE_AI_SHELL_ID",
    "OPENCODE_CLIENT",
    "CAIRNLINT_AGENT",
  ];
  for (const key of goAgentVars) {
    it(`turns agent mode on from ${key}`, () => {
      const run = runCli(["clean"], { [key]: "1" });

      assert.equal(run.status, 0, run.stderr);
      assert.doesNotMatch(run.stderr, /no rules run outside agent mode/);
    });
  }
});
