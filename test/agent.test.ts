import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { writeAgentFindings } from "../src/agent.ts";

describe("writeAgentFindings", () => {
  const savedTmpdir = process.env["TMPDIR"];
  let dir = "";
  let findingsPath = "";

  // os.tmpdir() reads TMPDIR on every call, so each test gets its own directory.
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cairnlint-ts-agent-"));
    process.env["TMPDIR"] = dir;
    findingsPath = join(dir, `cairnlint-agent-${process.pid}.txt`);
  });

  // Assigning undefined to process.env stores the string "undefined".
  afterEach(() => {
    if (savedTmpdir === undefined) {
      delete process.env["TMPDIR"];
      return;
    }

    process.env["TMPDIR"] = savedTmpdir;
  });

  it("resets a leftover file to owner-only mode", () => {
    writeFileSync(findingsPath, "stale\n", { mode: 0o644 });

    assert.equal(writeAgentFindings(["a.ts:1:1: finding"]), findingsPath);
    assert.equal(statSync(findingsPath).mode & 0o777, 0o600);
    assert.equal(readFileSync(findingsPath, "utf8"), "a.ts:1:1: finding\n");
  });

  it("refuses to follow a symlink planted at the findings path", () => {
    const target = join(dir, "target.txt");
    writeFileSync(target, "untouched\n");
    symlinkSync(target, findingsPath);

    assert.throws(() => writeAgentFindings(["a.ts:1:1: finding"]), { code: "ELOOP" });
    assert.equal(readFileSync(target, "utf8"), "untouched\n");
  });
});
