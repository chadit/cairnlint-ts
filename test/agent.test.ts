import assert from "node:assert/strict";
import {
  lstatSync,
  lutimesSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  findingsFiles,
  findingsPath,
  runCli,
  type Run,
  srcFindings,
  tempDir,
  writtenFindings,
} from "./cli-harness.ts";

/**
 * Checks that a run whose findings file could not be taken printed exactly
 * one warning naming the reason, then the src findings, and exited 3.
 */
function assertPrintedInstead(run: Run, reason: RegExp): void {
  assert.equal(run.status, 3, run.stderr);
  assert.equal(run.stdout, "");
  const [warning = "", ...printed] = run.stderr.trimEnd().split("\n");
  assert.match(warning, /^W: cannot write the agent findings file, printing findings instead: /);
  assert.match(warning, reason);
  assert.deepEqual(printed, srcFindings);
}

// The findings file is named for the CLI's PID, so these plant files from a
// shell that then execs the CLI and keeps its PID, `$$` in the shell lines.
describe("agent findings file", () => {
  it("rewrites a leftover file at the findings path whole, owner-only", () => {
    // Longer than the findings, so a write that skipped truncation leaves a tail.
    const run = runCli(["--agent", "src"], {
      before: `printf '%05000d\\n' 0 > "$TMPDIR/cairnlint-agent-$$.txt"
chmod 644 "$TMPDIR/cairnlint-agent-$$.txt"`,
    });

    assert.deepEqual(writtenFindings(run), srcFindings);
    assert.equal(findingsFiles(run.tempDir).length, 1, "the run wrote a second file");
    assert.equal(statSync(findingsPath(run.stderr)).mode & 0o777, 0o600);
  });

  it("refuses to follow a symlink planted at the findings path and prints the findings", () => {
    const run = runCli(["--agent", "src"], {
      before: `printf 'untouched\\n' > "$TMPDIR/target.txt"
ln -s "$TMPDIR/target.txt" "$TMPDIR/cairnlint-agent-$$.txt"`,
    });

    assert.equal(run.status, 3, run.stderr);
    assert.match(run.stderr, /^W: cannot write the agent findings file.*ELOOP/m);
    for (const line of srcFindings) {
      assert.ok(run.stderr.includes(`${line}\n`), `missing from stderr: ${line}`);
    }
    assert.equal(readFileSync(join(run.tempDir, "target.txt"), "utf8"), "untouched\n");
  });

  // With no reader the open itself fails; with a reader held open across the
  // exec on descriptor 3 the open succeeds and the regular-file check refuses it.
  for (const fifoCase of [
    { name: "a FIFO", reader: "", reason: /ENXIO/ },
    {
      name: "a FIFO that already has a reader",
      reader: `\nexec 3<>"$TMPDIR/cairnlint-agent-$$.txt"`,
      reason: /is not a regular file/,
    },
  ]) {
    it(`refuses ${fifoCase.name} planted at the findings path without blocking and prints the findings`, () => {
      const run = runCli(["--agent", "src"], {
        before: `mkfifo "$TMPDIR/cairnlint-agent-$$.txt"${fifoCase.reader}`,
      });

      assertPrintedInstead(run, fifoCase.reason);
      const [fifo = ""] = findingsFiles(run.tempDir);
      assert.ok(lstatSync(join(run.tempDir, fifo)).isFIFO(), `${fifo} is no longer a FIFO`);
    });
  }
});

// An hour either side of the tool's 24-hour limit pins the limit itself.
const hourMs = 60 * 60 * 1000;
const keptAgeMs = 23 * hourMs;
const removedAgeMs = 25 * hourMs;

/** Writes a file in dir whose times are ageMs in the past. */
function plantFile(dir: string, name: string, ageMs: number): void {
  const path = join(dir, name);
  writeFileSync(path, "left by an earlier run\n");
  const then = new Date(Date.now() - ageMs);
  utimesSync(path, then, then);
}

/** Lists the entries of dir that are still there, without following symlinks. */
function remaining(dir: string, names: readonly string[]): string[] {
  return names.filter((name) => {
    try {
      lstatSync(join(dir, name));
      return true;
    } catch {
      return false;
    }
  });
}

// PIDs 1 to 4 name the planted files because a CLI run never gets one of them.
describe("sweep of old agent files", () => {
  it("removes an agent file more than a day old in a run that has findings", () => {
    const run = runCli(["--agent", "src"], {
      plant: (dir) => plantFile(dir, "cairnlint-agent-1.txt", removedAgeMs),
    });

    assert.deepEqual(writtenFindings(run), srcFindings);
    assert.deepEqual(remaining(run.tempDir, ["cairnlint-agent-1.txt"]), []);
  });

  it("removes an agent file more than a day old in a run with no findings", () => {
    const run = runCli(["--agent", "clean"], {
      plant: (dir) => plantFile(dir, "cairnlint-agent-1.txt", removedAgeMs),
    });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(remaining(run.tempDir, ["cairnlint-agent-1.txt"]), []);
  });

  it("keeps an agent file less than a day old", () => {
    const run = runCli(["--agent", "clean"], {
      plant: (dir) => plantFile(dir, "cairnlint-agent-2.txt", keptAgeMs),
    });

    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(remaining(run.tempDir, ["cairnlint-agent-2.txt"]), ["cairnlint-agent-2.txt"]);
  });

  it("keeps old entries that are not agent files: another name, a directory, a symlink", () => {
    const kept = [
      "cairnlint-agent-notes.txt",
      "cairnlint-agent-2.txt.bak",
      "cairnlint-agent-.txt",
      "cairnlint-agent-3.txt",
      "cairnlint-agent-4.txt",
    ];
    const run = runCli(["--agent", "clean"], {
      plant: (dir) => {
        const then = new Date(Date.now() - removedAgeMs);
        plantFile(dir, "cairnlint-agent-notes.txt", removedAgeMs);
        plantFile(dir, "cairnlint-agent-2.txt.bak", removedAgeMs);
        plantFile(dir, "cairnlint-agent-.txt", removedAgeMs);
        mkdirSync(join(dir, "cairnlint-agent-3.txt"));
        utimesSync(join(dir, "cairnlint-agent-3.txt"), then, then);
        // The target is an old file too, so a sweep that followed the link would remove it.
        plantFile(dir, "old-target.txt", removedAgeMs);
        symlinkSync(join(dir, "old-target.txt"), join(dir, "cairnlint-agent-4.txt"));
        lutimesSync(join(dir, "cairnlint-agent-4.txt"), then, then);
      },
    });

    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(remaining(run.tempDir, kept), kept);
  });

  it("leaves old agent files alone outside agent mode", () => {
    const run = runCli(["clean"], {
      plant: (dir) => plantFile(dir, "cairnlint-agent-1.txt", removedAgeMs),
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /^W: no rules run outside agent mode/);
    assert.deepEqual(remaining(run.tempDir, ["cairnlint-agent-1.txt"]), ["cairnlint-agent-1.txt"]);
  });

  // A temp directory the sweep cannot list is skipped, so the run ends as one
  // whose findings file cannot be written always has: findings on stderr, exit 3.
  it("leaves a run whose temp directory cannot be listed as it was", () => {
    const missing = join(tempDir("cairnlint-ts-gone-"), "missing");
    const run = runCli(["--agent", "src"], { env: { TMPDIR: missing } });

    assertPrintedInstead(run, /ENOENT/);
  });
});
