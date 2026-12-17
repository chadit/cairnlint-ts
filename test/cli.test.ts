import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  agentVars,
  findingsFiles,
  findingsIn,
  findingsPath,
  project,
  runCli,
  srcFindings,
  tempDir,
  writtenFindings,
} from "./cli-harness.ts";

const testdata = join(import.meta.dirname, "testdata");
const badconfig = join(testdata, "badconfig");
const badconfigFinding = `${badconfig}/index.ts:2:17: [agent] function save has an empty body but its doc describes behavior: implement it or drop the claim`;
const monorepoFinding = `${testdata}/monorepo/packages/foo/src/size.ts:1:31: [agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made`;

/** The summary line a run prints when its findings file was written and nothing else went wrong. */
function onlySummaryLine(stderr: string): string {
  return `[agent] heuristic findings written to ${findingsPath(stderr)}\n`;
}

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

  it("takes the single-dash -agent alias", () => {
    assert.deepEqual(writtenFindings(runCli(["-agent", "src"])), srcFindings);
  });

  it("reports only the findings in a file passed by name", () => {
    const run = runCli(["--agent", "src/store.ts"]);

    assert.deepEqual(
      writtenFindings(run),
      srcFindings.filter((line) => line.startsWith(`${project}/src/store.ts:`)),
    );
  });

  it("lints a relative path that climbs out of the working directory", () => {
    const run = runCli(["--agent", "../src"], { cwd: join(project, "clean") });

    assert.deepEqual(writtenFindings(run), srcFindings);
  });

  it("lints a package directory whose only tsconfig.json is at the monorepo root", () => {
    const run = runCli(["--agent", "packages/foo/src"], { cwd: join(testdata, "monorepo") });

    assert.deepEqual(writtenFindings(run), [monorepoFinding]);
  });

  it("lints paths from two projects in one run, each with its own tsconfig.json", () => {
    const run = runCli(["--agent", "project/src", "monorepo/packages/foo/src"], { cwd: testdata });

    assert.deepEqual(writtenFindings(run), [...srcFindings, monorepoFinding]);
  });

  it("fails the run for a tsconfig.json that does not parse, naming the file and the problem", () => {
    const run = runCli(["--agent", "."], { cwd: badconfig });

    assert.equal(run.status, 1);
    assert.deepEqual(findingsIn(run), [badconfigFinding]);
    assert.equal(
      run.stderr,
      `E: ${badconfig}/tsconfig.json:4:1: '}' expected.\n${onlySummaryLine(run.stderr)}`,
    );
  });

  it("still reports the other projects in a run with a tsconfig.json that does not parse", () => {
    const run = runCli(["--agent", "badconfig", "project/src"], { cwd: testdata });

    assert.equal(run.status, 1);
    assert.match(run.stderr, /^E: \S+\/badconfig\/tsconfig\.json:4:1: '}' expected\.$/m);
    assert.deepEqual(findingsIn(run), [badconfigFinding, ...srcFindings]);
  });

  // CI=true switches typescript-eslint into its single-run mode unless the
  // tool opts out, and that mode fails on these configs, so each case also
  // runs with CI=true and must give the same result.
  for (const ci of [
    { suffix: "", env: {} },
    { suffix: " with CI=true", env: { CI: "true" } },
  ]) {
    it(`fails the run for a syntax error in a config the tsconfig.json extends, naming that file${ci.suffix}`, () => {
      const badbase = join(testdata, "badbase");
      const run = runCli(["--agent", "."], { cwd: badbase, env: ci.env });

      assert.equal(run.status, 1);
      assert.deepEqual(findingsIn(run), [
        `${badbase}/index.ts:2:17: [agent] function save has an empty body but its doc describes behavior: implement it or drop the claim`,
      ]);
      assert.equal(
        run.stderr,
        `E: ${badbase}/base.json:4:1: '}' expected.\n${onlySummaryLine(run.stderr)}`,
      );
    });

    // pkg/tsconfig.json includes nothing, but the root config that includes pkg
    // lints its files, so no file is skipped and nothing went wrong.
    it(`passes a run whose nearest tsconfig.json includes nothing when an outer one lints the file${ci.suffix}`, () => {
      const nestedempty = join(testdata, "nestedempty");
      const run = runCli(["--agent", "."], { cwd: nestedempty, env: ci.env });

      assert.deepEqual(writtenFindings(run), [
        `${nestedempty}/pkg/src/index.ts:2:17: [agent] function save has an empty body but its doc describes behavior: implement it or drop the claim`,
      ]);
      assert.equal(run.stderr, onlySummaryLine(run.stderr));
    });

    // The tool bundles its own TypeScript, so an option a newer release added is
    // the project's business, not a reason to fail the lint.
    it(`lints a tsconfig.json with a compiler option this TypeScript does not know as before${ci.suffix}`, () => {
      const newoption = join(testdata, "newoption");
      const run = runCli(["--agent", "."], { cwd: newoption, env: ci.env });

      assert.deepEqual(writtenFindings(run), [
        `${newoption}/index.ts:2:17: [agent] function save has an empty body but its doc describes behavior: implement it or drop the claim`,
      ]);
      assert.equal(run.stderr, onlySummaryLine(run.stderr));
    });

    // TypeScript reads an include entry whose last path component holds a dot
    // as a file name, so "." in a directory named dotted.dir matches nothing.
    it(`fails the run with tsc's error for a tsconfig.json whose include matches nothing${ci.suffix}`, () => {
      const dotted = join(testdata, "dotted.dir");
      const run = runCli(["--agent", "."], { cwd: dotted, env: ci.env });

      assert.equal(run.status, 1);
      assert.equal(
        run.stderr,
        `W: ${dotted}/index.ts: no tsconfig.json includes this file, skipped\nE: ${dotted}/tsconfig.json: No inputs were found in config file '${dotted}/tsconfig.json'. Specified 'include' paths were '["."]' and 'exclude' paths were '[]'.\n`,
      );
      assert.deepEqual(findingsFiles(run.tempDir), []);
    });
  }

  it("lints an absolute path outside the working directory", () => {
    const run = runCli(["--agent", join(project, "src")], { cwd: tmpdir() });

    assert.deepEqual(writtenFindings(run), srcFindings);
  });

  it("prints findings to stderr with exit 3 when the findings file cannot be written", () => {
    const readOnly = tempDir("cairnlint-ts-ro-");
    chmodSync(readOnly, 0o500);
    const run = runCli(["--agent", "src"], { env: { TMPDIR: readOnly } });

    assert.equal(run.status, 3, run.stderr);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /^W: cannot write the agent findings file/m);
    for (const line of srcFindings) {
      assert.ok(run.stderr.includes(`${line}\n`), `missing from stderr: ${line}`);
    }
    assert.deepEqual(readdirSync(readOnly), []);
  });

  // Every shipped rule is agent-only, so a person's run over src, which they
  // flag, prints nothing; test/tiers.test.ts runs a rule in the always-on tier.
  it("runs no agent-only rule outside agent mode and writes no file", () => {
    const run = runCli(["src"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("stays out of agent mode when every agent variable is set but empty", () => {
    const run = runCli(["src"], { env: Object.fromEntries(agentVars.map((key) => [key, ""])) });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  // A run with no findings cannot show that the rules ran; the src cases do.
  it("writes no file when the paths hold no findings", () => {
    const run = runCli(["--agent", "clean"]);

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  // twin.ts repeats each suppressed shape in timer.ts without its comment.
  it("honors a disable comment for every rule and reports each shape without one", () => {
    const twin = join(project, "suppressed", "twin.ts");
    const run = runCli(["--agent", "suppressed"]);

    assert.deepEqual(writtenFindings(run), [
      `${twin}:1:18: [agent] interface Stopwatch has exactly one implementing class in this program (SystemStopwatch); using SystemStopwatch directly removes the interface and the indirection at its call sites`,
      `${twin}:17:3: [agent] method Lap.now only forwards its arguments to this.stopwatch.now and adds no behavior of its own`,
      `${twin}:26:31: [agent] parameter width of indent receives 4 at all 2 call sites in this program; the choice it encodes is never made`,
      `${twin}:34:17: [agent] function stopLap has an empty body but its doc describes behavior: implement it or drop the claim`,
    ]);
    assert.equal(run.stderr, onlySummaryLine(run.stderr));
  });

  it("reads .mts, .cts and .tsx files and skips .js, .jsx, .mjs and .cjs ones", () => {
    const emptyBody = (file: string, name: string): string =>
      `${project}/extensions/${file}:2:17: [agent] function ${name} has an empty body but its doc describes behavior: implement it or drop the claim`;
    const run = runCli(["--agent", "extensions"]);

    assert.deepEqual(writtenFindings(run), [
      emptyBody("stub.cts", "saveCommon"),
      emptyBody("stub.mts", "saveModule"),
      emptyBody("stub.tsx", "saveView"),
    ]);
    assert.equal(run.stderr, onlySummaryLine(run.stderr));
  });

  it("skips a JavaScript-only directory while linting the other paths", () => {
    const run = runCli(["--agent", "jsonly", "src"]);

    assert.deepEqual(writtenFindings(run), srcFindings);
    assert.equal(run.stderr, onlySummaryLine(run.stderr));
  });

  it("skips .d.ts, .d.mts and .d.cts files passed by name while linting the other paths", () => {
    const run = runCli([
      "--agent",
      "types/shape.d.ts",
      "types/shape.d.mts",
      "types/shape.d.cts",
      "src",
    ]);

    assert.deepEqual(writtenFindings(run), srcFindings);
    assert.equal(run.stderr, onlySummaryLine(run.stderr));
  });

  it("fails the run for a path that does not exist", () => {
    const run = runCli(["--agent", "missing"]);

    assert.equal(run.status, 1);
    assert.equal(run.stderr, `E: ${join(project, "missing")}: no such file or directory\n`);
  });

  it("names every missing path, fails the run and still reports the paths that exist", () => {
    const run = runCli(["--agent", "missing", "src", "gone"]);

    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      `E: ${join(project, "missing")}: no such file or directory\nE: ${join(project, "gone")}: no such file or directory\n${onlySummaryLine(run.stderr)}`,
    );
    assert.deepEqual(findingsIn(run), srcFindings);
  });

  it("fails the run for a file with a syntax error", () => {
    const run = runCli(["--agent", "broken"]);

    assert.equal(run.status, 1);
    assert.equal(
      run.stderr,
      `E: ${join(project, "broken", "syntax.ts")}:1:40: Parsing error: ',' expected.\n`,
    );
    assert.deepEqual(findingsFiles(run.tempDir), []);
  });

  it("still writes the findings of a run that fails on a syntax error elsewhere", () => {
    const run = runCli(["--agent", "broken", "src"]);

    assert.equal(run.status, 1);
    assert.match(run.stderr, /^E: \S+\/broken\/syntax\.ts:1:40: Parsing error/m);
    assert.deepEqual(findingsIn(run), srcFindings);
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

  for (const flag of ["--help", "-h"]) {
    it(`prints help on stdout for ${flag}`, () => {
      const run = runCli([flag]);

      assert.equal(run.status, 0);
      assert.match(run.stdout, /^Usage: cairnlint-ts \[--agent\] <path>\.\.\./);
    });
  }

  for (const key of agentVars) {
    it(`turns agent mode on from ${key} alone`, () => {
      assert.deepEqual(writtenFindings(runCli(["src"], { env: { [key]: "1" } })), srcFindings);
    });
  }
});
