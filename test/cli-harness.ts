import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A literal copy of the Go tool's list (cairnlint README "Auto-detection via
 * environment variables"), kept apart from src/agent.ts so a name dropped
 * there fails the per-variable tests instead of vanishing from them too.
 */
export const agentVars = [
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

/** The fixture project most CLI tests run in. */
export const project = join(import.meta.dirname, "testdata", "project");

const src = join(project, "src");

/** What `--agent src` reports in the fixture project, one finding per rule. */
export const srcFindings = [
  `${src}/render.ts:5:17: [agent] function validate returns without doing the work its signature implies: a one-line function that can fail but never acts is usually an unfinished stub`,
  `${src}/render.ts:9:35: [agent] parameter strict of render receives true at all 2 call sites in this program; the choice it encodes is never made`,
  `${src}/store.ts:1:18: [agent] interface Store has exactly one implementing class in this program (FileStore); using FileStore directly removes the interface and the indirection at its call sites`,
  `${src}/store.ts:11:14: [agent] class LoggedStore wraps one field and its only method forwards; callers can hold the wrapped value directly`,
];

/** The outcome of one CLI run, with the private temp directory it was given. */
export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  tempDir: string;
}

/** How to start the CLI; every field has a default that suits most tests. */
export interface RunOptions {
  /** Script node runs in place of the built CLI, such as one that adds a test rule. */
  entry?: string;
  /** Working directory; the fixture project when unset. */
  cwd?: string;
  /** Variables set after every agent variable is cleared, so a test sees only its own. */
  env?: Record<string, string>;
  /**
   * Shell lines run first in the same process, which `exec` then hands to
   * the CLI, so `$$` in them is the PID the CLI names its findings file by.
   */
  before?: string;
  /** Fills the run's temp folder, the CLI's TMPDIR, before the CLI starts. */
  plant?: (tempDir: string) => void;
}

/** The variable test/build-once.ts sets to the dist/cli.js it built for this run. */
export const builtCliVar = "CAIRNLINT_TS_BUILT_CLI";

/** The variable test/build-once.ts sets to the run's temp folder, which its teardown removes. */
export const tempRootVar = "CAIRNLINT_TS_TEMP_ROOT";

/**
 * A value the run's global setup provides. A test file run without it, as a
 * bare `node --test`, fails here rather than test a stale dist/ or leave
 * temp folders behind.
 */
function fromSetup(name: string): string {
  const value = process.env[name];
  assert.ok(
    value,
    `${name} is unset: run the tests through npm test or npm run eval, which build dist/ first`,
  );

  return value;
}

/**
 * Makes a temp folder under the run's temp folder. The global teardown
 * removes it after the run, whether the test passed or failed, so a test can
 * still read it after the command returns.
 */
export function tempDir(prefix: string): string {
  return mkdtempSync(join(fromSetup(tempRootVar), prefix));
}

// The slowest run takes a few seconds, so a minute only ever catches a hang.
const runTimeoutMs = 60_000;

/**
 * Runs the built CLI with a private temp directory and none of the variables
 * that switch agent mode on, since the test itself may run under an AI
 * coding tool.
 */
export function runCli(args: readonly string[], options: RunOptions = {}): Run {
  const command = [process.execPath, options.entry ?? fromSetup(builtCliVar), ...args];
  const runTempDir = tempDir("cairnlint-ts-e2e-");
  options.plant?.(runTempDir);
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: runTempDir };
  for (const key of agentVars) {
    delete env[key];
  }
  Object.assign(env, options.env);

  const [file, ...argv] =
    options.before === undefined
      ? command
      : ["sh", "-c", `${options.before}\nexec "$@"`, "sh", ...command];
  const result = spawnSync(file ?? "", argv, {
    cwd: options.cwd ?? project,
    env,
    encoding: "utf8",
    // A run that hangs, such as one blocked opening a FIFO, fails its test
    // with a null status instead of stalling the suite.
    timeout: runTimeoutMs,
  });

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    tempDir: runTempDir,
  };
}

/** Pulls the findings file path out of the one stderr line agent mode prints. */
export function findingsPath(stderr: string): string {
  const match = /^\[agent\] heuristic findings written to (.+)$/m.exec(stderr);
  assert.ok(match?.[1], `no summary line in stderr:\n${stderr}`);

  return match[1];
}

/** Reads the lines of the findings file a run names on stderr. */
export function findingsIn(run: Run): string[] {
  return readFileSync(findingsPath(run.stderr), "utf8").trimEnd().split("\n");
}

/** Checks that a run exited cleanly and returns the lines of the findings file it names. */
export function writtenFindings(run: Run): string[] {
  assert.equal(run.status, 0, run.stderr);

  return findingsIn(run);
}

/** Lists the findings files a run left in its temp directory. */
export function findingsFiles(tempDir: string): string[] {
  return readdirSync(tempDir).filter((name) => name.startsWith("cairnlint-agent-"));
}
