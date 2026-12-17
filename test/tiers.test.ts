import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  findingsFiles,
  findingsIn,
  findingsPath,
  project,
  runCli,
  srcFindings,
} from "./cli-harness.ts";

// The real command with a test rule in the always-on tier that reports once
// at the top of every file. runCli clears every agent variable first.
const entry = join(import.meta.dirname, "always-on-cli.ts");

const alwaysOnFindings = ["render.ts", "store.ts"].map(
  (file) => `${project}/src/${file}:1:1: always-on test rule linted this file`,
);

function printed(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}

describe("rule tiers", () => {
  it("runs an always-on rule outside agent mode, prints its findings and exits 3", () => {
    const run = runCli(["src"], { entry });

    assert.equal(run.status, 3, run.stderr);
    assert.equal(run.stdout, "");
    // Exactly the always-on lines: the agent-only rules, which flag src, did not run.
    assert.equal(run.stderr, printed(alwaysOnFindings));
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  for (const mode of [
    { name: "--agent", args: ["--agent"], env: {} },
    { name: "CAIRNLINT_AGENT=1", args: [], env: { CAIRNLINT_AGENT: "1" } },
  ]) {
    it(`runs both tiers under ${mode.name}, each delivered its own way`, () => {
      const run = runCli([...mode.args, "src"], { entry, env: mode.env });

      assert.equal(run.status, 3, run.stderr);
      assert.equal(
        run.stderr,
        `${printed(alwaysOnFindings)}[agent] heuristic findings written to ${findingsPath(run.stderr)}\n`,
      );
      assert.deepEqual(findingsIn(run), srcFindings);
    });
  }

  // As in the Go tool, a failed run's exit 1 outranks the findings' exit 3.
  it("prints always-on findings in a run that fails and exits 1", () => {
    const run = runCli(["broken", "src"], { entry });

    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      `E: ${project}/broken/syntax.ts:1:40: Parsing error: ',' expected.\n${printed(alwaysOnFindings)}`,
    );
  });

  // The agent-only rules are off outside agent mode but still known, so a
  // disable comment naming one is not an unknown rule that fails the run.
  it("accepts disable comments naming agent-only rules outside agent mode", () => {
    const run = runCli(["suppressed"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
  });
});
