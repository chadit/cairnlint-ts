import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Variables AI coding tools set in the shells they spawn. The list and its
 * order mirror cairnlint's DetectAgentCaller so both tools switch modes on the
 * same signal; CAIRNLINT_AGENT is the opt-in for tools that set nothing.
 */
const agentEnvVars = [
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

/** Reports whether an AI coding tool is the caller, judged by the variables it sets. */
export function detectAgentCaller(env: NodeJS.ProcessEnv): boolean {
  return agentEnvVars.some((key) => (env[key] ?? "") !== "");
}

/**
 * Writes agent findings to a per-process temp file, keeping them out of the
 * stdout stream humans and CI read, and returns its path. The name matches
 * the Go tool's, so a caller's glob for that file finds this one too. The
 * file is written whole and truncated, so a stale file from a reused PID
 * carries nothing into this run.
 */
export function writeAgentFindings(lines: readonly string[]): string {
  const path = join(tmpdir(), `cairnlint-agent-${process.pid}.txt`);
  // The path is predictable, so O_NOFOLLOW refuses a symlink planted there,
  // O_NONBLOCK keeps a planted FIFO from hanging the open, and only a regular
  // file is written. fchmod resets a leftover file's mode, which open leaves alone.
  const flags =
    constants.O_WRONLY |
    constants.O_CREAT |
    constants.O_TRUNC |
    constants.O_NOFOLLOW |
    constants.O_NONBLOCK;
  const fd = openSync(path, flags, 0o600);
  try {
    if (!fstatSync(fd).isFile()) {
      throw new Error(`${path} is not a regular file`);
    }

    fchmodSync(fd, 0o600);
    writeFileSync(fd, lines.map((line) => `${line}\n`).join(""));
  } finally {
    closeSync(fd);
  }

  return path;
}

const agentFileName = /^cairnlint-agent-\d+\.txt$/;

/** An agent file older than this is a leftover from a run its caller finished reading. */
const agentFileMaxAgeMs = 24 * 60 * 60 * 1000;

/**
 * Removes agent files more than a day old from the temp directory. A run
 * cannot remove its own file, since its caller reads it after the run exits.
 * Anything that cannot be listed or removed, such as another user's file in a
 * shared /tmp, is skipped silently, because the sweep must never fail the run.
 */
export function sweepOldAgentFiles(): void {
  const dir = tmpdir();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }

  const cutoff = Date.now() - agentFileMaxAgeMs;
  for (const name of names.filter((fileName) => agentFileName.test(fileName))) {
    removeIfOlder(join(dir, name), cutoff);
  }
}

// lstat, so a symlink with a matching name is never followed or removed.
function removeIfOlder(path: string, cutoff: number): void {
  try {
    const stats = lstatSync(path);
    if (stats.isFile() && stats.mtimeMs < cutoff) {
      unlinkSync(path);
    }
  } catch {
    // Skipped on purpose: see sweepOldAgentFiles.
  }
}
