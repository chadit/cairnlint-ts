import assert from "node:assert/strict";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { findingsFiles, runCli, tempDir, type Run, type RunOptions } from "./cli-harness.ts";

/**
 * One directory per rule, named for it, holding flag.ts, which the rule
 * must report, and clean.ts, a near miss it must leave alone.
 * expected.txt records every finding with paths relative to this root.
 */
const corpus = join(import.meta.dirname, "testdata", "eval");

/** Every source file under root, absolute, as lint.sh hands files to the tool. */
function sourceFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .sort()
    .map((name) => join(root, name));
}

/** Reads finding lines, dropping blank ones and the root prefix, sorted. */
function findingLines(text: string, root: string): string[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.replace(`${root}/`, ""))
    .sort();
}

// Always-on findings name a file under the linted tree by its absolute path,
// which the agent pointer line and W: and E: diagnostics never start with.
function printedFindings(run: Run, root: string): string[] {
  return run.stderr.split("\n").filter((line) => line.startsWith(`${root}/`));
}

/**
 * Both tiers' findings: the agent findings file, which lint.sh finds by
 * globbing the temp directory rather than parsing the pointer line, and the
 * always-on finding lines on stderr.
 */
function reportedFindings(run: Run, root: string): string[] {
  const agentFiles = findingsFiles(run.tempDir).map((name) =>
    readFileSync(join(run.tempDir, name), "utf8"),
  );

  return findingLines([...agentFiles, ...printedFindings(run, root)].join("\n"), root);
}

function recordedFindings(): string[] {
  return findingLines(readFileSync(join(corpus, "expected.txt"), "utf8"), corpus);
}

/**
 * Checks the run warned about nothing and exited as the tool's contract
 * says: 3 when an always-on finding printed, 0 when none did, since agent
 * findings leave the exit code alone.
 */
function assertCleanExit(run: Run, root: string): void {
  const expectedStatus = printedFindings(run, root).length > 0 ? 3 : 0;
  assert.equal(run.status, expectedStatus, run.stderr);
  assert.doesNotMatch(run.stderr, /^[WE]: /m);
}

/** Runs the built command over root the way lint.sh runs the published one. */
function lintTree(root: string, start: Pick<RunOptions, "entry"> = {}): Run {
  return runCli(sourceFiles(root), { ...start, cwd: root, env: { CAIRNLINT_AGENT: "1" } });
}

/**
 * The rule names in the help text's Rules section, which src/cli.ts builds
 * from the plugin's own rule keys, so every rule the tool runs is listed.
 */
function listedRules(help: string): string[] {
  const section = help.slice(help.indexOf("Rules:"));

  return [...section.matchAll(/cairnlint\/(\w+)/g)].map((match) => match[1] ?? "");
}

/** Every way the corpus falls short of one must-flag and one near-miss case per rule. */
function caseGaps(rules: readonly string[], expected: readonly string[]): string[] {
  const recordedFor = (file: string): boolean =>
    expected.some((line) => line.startsWith(`${file}:`));
  const ruleGaps = rules.flatMap((rule) => [
    ...(recordedFor(`${rule}/flag.ts`) ? [] : [`${rule}: no recorded finding in flag.ts`]),
    ...(existsSync(join(corpus, rule, "clean.ts")) ? [] : [`${rule}: no near-miss clean.ts`]),
    ...(recordedFor(`${rule}/clean.ts`) ? [`${rule}: clean.ts has recorded findings`] : []),
  ]);
  const strayDirectories = readdirSync(corpus, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !rules.includes(entry.name))
    .map((entry) => `${entry.name}: names no rule the built tool lists`);

  return [...ruleGaps, ...strayDirectories];
}

/**
 * Copies the corpus with a disable comment for each directory's rule above
 * every recorded finding, so a finding another rule made survives the copy.
 */
function copyWithOwnRuleDisabled(findings: readonly string[]): string {
  const copy = tempDir("cairnlint-ts-eval-");
  cpSync(corpus, copy, { recursive: true });
  // Bottom up, so an inserted comment never moves a line still to be marked.
  const marks = findings
    .map((finding) => /^(([^/]+)\/[^:]+):(\d+):/.exec(finding))
    .filter((match) => match !== null)
    .sort((a, b) => Number(b[3]) - Number(a[3]));
  for (const [, file = "", rule = "", line = "0"] of marks) {
    const path = join(copy, file);
    const lines = readFileSync(path, "utf8").split("\n");
    lines.splice(Number(line) - 1, 0, `// eslint-disable-next-line cairnlint/${rule}`);
    writeFileSync(path, lines.join("\n"));
  }

  return copy;
}

describe("eval of the built command over the recorded corpus", () => {
  let help: Run;
  let lint: Run;

  before(() => {
    help = runCli(["--help"]);
    lint = lintTree(corpus);
  });

  it("starts, exits as its findings require and warns about nothing", () => {
    assertCleanExit(lint, corpus);
  });

  it("reports exactly the recorded findings", () => {
    assert.deepEqual(reportedFindings(lint, corpus), recordedFindings());
  });

  // The always-on tier ships empty, so test/always-on-cli.ts adds a rule to
  // it that reports at the top of every file. This proves the checks above
  // already read that tier for the day a real always-on rule lands.
  it("collects an always-on rule's findings from stderr and accepts its exit 3", () => {
    const run = lintTree(corpus, { entry: join(import.meta.dirname, "always-on-cli.ts") });
    const alwaysOn = sourceFiles(corpus).map(
      (file) => `${file}:1:1: always-on test rule linted this file`,
    );

    assertCleanExit(run, corpus);
    assert.deepEqual(
      reportedFindings(run, corpus),
      findingLines([...recordedFindings(), ...alwaysOn].join("\n"), corpus),
    );
  });

  it("has a must-flag and a near-miss case for every rule the built tool lists", () => {
    assert.equal(help.status, 0, help.stderr);
    const rules = listedRules(help.stdout);
    assert.ok(rules.length > 0, `no rules in the help text:\n${help.stdout}`);

    assert.deepEqual(caseGaps(rules, recordedFindings()), []);
  });

  it("makes every recorded finding with the rule its directory names", () => {
    const recorded = recordedFindings();
    const copy = copyWithOwnRuleDisabled(recorded);
    const run = lintTree(copy);

    assert.equal(run.status, 0, run.stderr);
    assert.ok(recorded.length > 0, "expected.txt records no findings");
    assert.deepEqual(reportedFindings(run, copy), []);
  });
});
