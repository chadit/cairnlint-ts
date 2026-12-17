import parser from "@typescript-eslint/parser";
import { existsSync } from "node:fs";
import { dirname, parse, resolve } from "node:path";
import { TSESLint } from "@typescript-eslint/utils";
import ts from "typescript";
import { detectAgentCaller, sweepOldAgentFiles, writeAgentFindings } from "./agent.ts";
import { commonAncestor } from "./program.ts";

/**
 * Leveled diagnostics about the run. They go to stderr so stdout stays free
 * of anything but the help text, the way the Go tool keeps its streams apart.
 */
const log = {
  warn: (message: string): void => {
    process.stderr.write(`W: ${message}\n`);
  },
  error: (message: string): void => {
    process.stderr.write(`E: ${message}\n`);
  },
};

/** ESLint rules keyed by name, without the `cairnlint/` prefix. */
export type Rules = Record<string, TSESLint.RuleModule<string, unknown[]>>;

/**
 * The two tiers every rule belongs to, as in the Go tool's All and AgentOnly.
 * Always-on rules run for every caller and fail the run with their findings.
 * Agent-only rules run only in agent mode and write their findings to a file.
 */
export interface RuleTiers {
  alwaysOn: Rules;
  agentOnly: Rules;
}

/**
 * The ESLint plugin. Rule names match the Go analyzer names so a suppression
 * reads the same in both tools, as `cairnlint/agentstubbody` here. It holds
 * both tiers in every run, so a disable comment naming an agent-only rule
 * still resolves outside agent mode instead of failing as an unknown rule.
 */
function lintPlugin(tiers: RuleTiers): TSESLint.FlatConfig.Plugin {
  return { meta: { name: "cairnlint" }, rules: { ...tiers.alwaysOn, ...tiers.agentOnly } };
}

/**
 * Exit codes follow the Go tool's multichecker: 1 for a failed run, 2 for bad
 * usage, 3 for findings printed on stderr, which are always-on findings and
 * agent findings the findings file could not take.
 */
const exitFailure = 1;
const exitUsage = 2;
const exitFindings = 3;

function ruleList(rules: Rules): string {
  const names = Object.keys(rules).map((name) => `cairnlint/${name}`);

  return names.length > 0 ? names.join(", ") : "none";
}

function usage(tiers: RuleTiers): string {
  return `Usage: cairnlint-ts [--agent] <path>...

Lints the TypeScript files under each path with cairnlint's rules.
Type information comes from the tsconfig.json nearest each file.

Options:
  --agent, -agent  Turn on agent mode, which adds the agent-only rules. It
                   also turns on when an AI coding tool's variable is set,
                   such as CLAUDECODE, or CAIRNLINT_AGENT=1.
  --help, -h       Print this help.

Always-on rules run for every caller. Each finding prints on stderr as
file:line:column: message, and the run exits 3.

Agent-only rules run only in agent mode. Their findings go to a temp file,
one stderr line names it, and they leave the exit code alone:
  [agent] heuristic findings written to <file>

Suppress a finding with an ESLint comment naming the rule:
  // eslint-disable-next-line cairnlint/agentstubbody -- reason

Rules:
  Always on:        ${ruleList(tiers.alwaysOn)}
  Agent mode only:  ${ruleList(tiers.agentOnly)}
`;
}

interface Invocation {
  agent: boolean;
  help: boolean;
  paths: string[];
  unknown: string[];
}

function parseArgs(args: readonly string[]): Invocation {
  const invocation: Invocation = { agent: false, help: false, paths: [], unknown: [] };
  for (const arg of args) {
    if (arg === "--agent" || arg === "-agent") {
      invocation.agent = true;
    } else if (arg === "--help" || arg === "-h") {
      invocation.help = true;
    } else if (arg.startsWith("-")) {
      invocation.unknown.push(arg);
    } else {
      invocation.paths.push(arg);
    }
  }

  return invocation;
}

/**
 * Builds the config the tool lints with. The linted project's own ESLint
 * config is never read: its plugins are not installed here, and its rules
 * are not this tool's business.
 */
function lintConfig(
  cwd: string,
  plugin: TSESLint.FlatConfig.Plugin,
  enabled: Rules,
): TSESLint.FlatConfig.ConfigArray {
  return [
    // ESLint lints JavaScript files by default; this tool has nothing to say about them.
    { ignores: ["**/*.d.{ts,mts,cts}", "**/*.{js,cjs,mjs,jsx}"] },
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      // The project service looks for a tsconfig.json no higher than
      // tsconfigRootDir. The filesystem root lets a package directory in a
      // monorepo find the tsconfig.json at the repository root, as tsc does.
      languageOptions: {
        parser,
        parserOptions: {
          projectService: true,
          tsconfigRootDir: parse(cwd).root,
          // CI=true would switch on the parser's single-run mode, which builds
          // its own Program per tsconfig.json and fails on configs the project
          // service lints, so a CI machine would get different results.
          disallowAutomaticSingleRunInference: true,
        },
      },
      plugins: { cairnlint: plugin },
      // The project's disable comments name rules this tool does not run,
      // so reporting them as unused would be noise on every file.
      linterOptions: { reportUnusedDisableDirectives: "off", reportUnusedInlineConfigs: "off" },
      rules: Object.fromEntries(Object.keys(enabled).map((name) => [`cairnlint/${name}`, "error"])),
    },
  ];
}

interface Sorted {
  findings: string[];
  agentFindings: string[];
  failures: string[];
  skipped: string[];
}

type LintMessage = TSESLint.ESLint.LintResult["messages"][number];

function sortMessages(results: readonly TSESLint.ESLint.LintResult[], agentOnly: Rules): Sorted {
  const sorted: Sorted = { findings: [], agentFindings: [], failures: [], skipped: [] };
  const agentRuleIds = new Set(Object.keys(agentOnly).map((name) => `cairnlint/${name}`));
  const located = results.flatMap((result) =>
    result.messages.map((message) => ({ filePath: result.filePath, message })),
  );
  for (const { filePath, message } of located) {
    if (isProjectSetupMessage(message)) {
      continue;
    }

    if (isOutsideProject(message)) {
      sorted.skipped.push(filePath);
      continue;
    }

    sortedList(sorted, message, agentRuleIds).push(formatMessage(filePath, message));
  }

  return sorted;
}

// Each tier delivers its findings its own way, so a finding goes to its rule's tier.
function sortedList(sorted: Sorted, message: LintMessage, agentRuleIds: Set<string>): string[] {
  if (!isFinding(message)) {
    return sorted.failures;
  }

  return agentRuleIds.has(message.ruleId ?? "") ? sorted.agentFindings : sorted.findings;
}

// The line format is the Go tool's `file:line:column: message`, so a caller
// that already reads cairnlint's agent file reads this one unchanged. A
// parser failure can carry no position, despite the type saying otherwise.
function formatMessage(filePath: string, message: LintMessage): string {
  const position = Number.isInteger(message.line)
    ? `${filePath}:${message.line}:${message.column}`
    : filePath;

  return `${position}: ${message.message}`;
}

// typescript-eslint reports a file no tsconfig.json includes, such as a
// vite.config.ts a project leaves out, as a parse failure. The rules need
// type information that file lacks, so it is skipped with a warning instead.
function isOutsideProject(message: LintMessage): boolean {
  return message.fatal === true && message.message.includes("was not found by the project service");
}

function isOwnRule(ruleId: string | null): boolean {
  return ruleId?.startsWith("cairnlint/") === true;
}

// A cairnlint rule's lookup failure is a misspelled name in a disable
// comment, not a finding, so it fails the run instead.
function isFinding(message: LintMessage): boolean {
  return isOwnRule(message.ruleId) && !isRuleLookup(message);
}

function isRuleLookup(message: LintMessage): boolean {
  return message.message === `Definition for rule '${message.ruleId}' was not found.`;
}

/**
 * Messages about the project's own ESLint setup, which this tool leaves
 * alone: a disable comment naming a rule from a plugin it never loads, such
 * as `react/jsx-key`, and an `eslint-env` comment that ESLint 10 rejects.
 * The rules still run on a file that holds either one.
 */
function isProjectSetupMessage(message: LintMessage): boolean {
  if (message.ruleId === null) {
    return message.message.startsWith("/* eslint-env */ comments are no longer supported");
  }

  return !isOwnRule(message.ruleId) && isRuleLookup(message);
}

// A finding the file cannot take falls back to stderr, where the Go tool
// prints its own fallback, because losing it would be worse.
function deliverFindings(findings: readonly string[]): boolean {
  try {
    const path = writeAgentFindings(findings);
    // This exact line is the contract callers parse, so it skips the logger's level prefix.
    process.stderr.write(`[agent] heuristic findings written to ${path}\n`);
    return false;
  } catch (error) {
    log.warn(`cannot write the agent findings file, printing findings instead: ${String(error)}`);
    process.stderr.write(findings.map((line) => `${line}\n`).join(""));
    return true;
  }
}

/**
 * Runs the command with the given rule tiers and returns its exit code. The
 * tiers are a parameter so a test can run the real command with a rule of
 * its own in either tier.
 */
export async function main(args: readonly string[], tiers: RuleTiers): Promise<number> {
  try {
    return await run(args, tiers);
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return exitFailure;
  }
}

async function run(args: readonly string[], tiers: RuleTiers): Promise<number> {
  const invocation = parseArgs(args);
  if (invocation.help) {
    process.stdout.write(usage(tiers));
    return 0;
  }

  if (invocation.unknown.length > 0 || invocation.paths.length === 0) {
    const problem =
      invocation.unknown.length > 0
        ? `unknown flag ${invocation.unknown.join(", ")}`
        : "no paths given";
    log.error(`${problem}\n${usage(tiers)}`);
    return exitUsage;
  }

  const agentMode = invocation.agent || detectAgentCaller(process.env);
  if (agentMode) {
    // Only agent mode writes agent files, so only agent mode clears old ones,
    // and it does so before linting, whether or not this run finds anything.
    sweepOldAgentFiles();
  }

  // A missing path fails the run but does not hide the findings in the rest,
  // the way a syntax error in one file does not.
  const paths = invocation.paths.map((path) => resolve(path));
  const present = paths.filter((path) => existsSync(path));
  const missing = paths
    .filter((path) => !present.includes(path))
    .map((path) => `${path}: no such file or directory`);
  const enabled = agentMode ? { ...tiers.alwaysOn, ...tiers.agentOnly } : tiers.alwaysOn;
  const { findings, agentFindings, failures, skipped } =
    present.length > 0
      ? await lintPaths(present, tiers, enabled)
      : { findings: [], agentFindings: [], failures: [], skipped: [] };
  for (const file of skipped) {
    log.warn(`${file}: no tsconfig.json includes this file, skipped`);
  }

  for (const failure of [...missing, ...failures]) {
    log.error(failure);
  }

  // The finding line is the result the command exists to print, so it
  // carries no level prefix, as the Go tool prints its own.
  process.stderr.write(findings.map((line) => `${line}\n`).join(""));
  const printedAgent = agentFindings.length > 0 && deliverFindings(agentFindings);
  if (missing.length > 0 || failures.length > 0) {
    return exitFailure;
  }

  return findings.length > 0 || printedAgent ? exitFindings : 0;
}

async function lintPaths(
  paths: readonly string[],
  tiers: RuleTiers,
  enabled: Rules,
): Promise<Sorted> {
  // ESLint refuses files outside its cwd, so the lint runs from the deepest
  // directory that holds every path. One root keeps one TypeScript project
  // service, so paths in the same project share one program.
  const root = commonAncestor(paths);
  const eslint = new TSESLint.ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: lintConfig(root, lintPlugin(tiers), enabled),
    // A path holding no TypeScript, such as a JavaScript-only directory or a
    // declaration file, has nothing to report rather than being an error.
    errorOnUnmatchedPattern: false,
    warnIgnored: false,
    // A project's inline `/* eslint no-console: "error" */` would otherwise switch on a core rule here.
    ruleFilter: ({ ruleId }) => isOwnRule(ruleId),
  });
  const results = await eslint.lintFiles([...paths]);
  const sorted = sortMessages(results, tiers.agentOnly);

  return {
    ...sorted,
    failures: [
      ...configProblems(
        results.map((result) => result.filePath),
        sorted.skipped,
      ),
      ...sorted.failures,
    ],
  };
}

/**
 * The two config problems that change what gets linted, as tsc reports them.
 * The project service lints on past a syntax error in a config or in one it
 * extends, and skips every file of one whose include matches nothing, such as
 * `"."` in a directory whose name holds a dot. An include that matches nothing
 * counts only when it left a file skipped, since an outer config may still
 * lint that file. Other diagnostics, such as an option a newer TypeScript
 * added, stay the project's business, since this tool bundles its own
 * TypeScript.
 */
function configProblems(files: readonly string[], skipped: readonly string[]): string[] {
  const skippedConfigs = nearestConfigs(skipped);

  return [...nearestConfigs(files)].flatMap((config) =>
    configDiagnostics(config, skippedConfigs.has(config)).map((diagnostic) =>
      formatDiagnostic(config, diagnostic),
    ),
  );
}

function nearestConfigs(files: readonly string[]): Set<string> {
  return new Set(
    files.flatMap((file) => ts.findConfigFile(dirname(file), ts.sys.fileExists) ?? []),
  );
}

// TS18003, "No inputs were found in config file".
const noInputsCode = 18003;

// TypeScript numbers its parser diagnostics from 1000 to 1999, so in a JSON
// config these are the syntax errors, and option errors fall outside them.
function isSyntaxError(diagnostic: ts.Diagnostic): boolean {
  return diagnostic.code >= 1000 && diagnostic.code < 2000;
}

function configDiagnostics(config: string, leftFilesSkipped: boolean): ts.Diagnostic[] {
  const read = ts.readConfigFile(config, ts.sys.readFile);
  if (read.error !== undefined) {
    return [read.error];
  }

  // An extended config's syntax errors land here, unlike the leaf's own.
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    dirname(config),
    undefined,
    config,
  );

  return parsed.errors.filter(
    (diagnostic) =>
      isSyntaxError(diagnostic) || (leftFilesSkipped && diagnostic.code === noInputsCode),
  );
}

// An extended config's error names its own file, not the tsconfig.json that extends it.
function formatDiagnostic(config: string, diagnostic: ts.Diagnostic): string {
  const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  if (diagnostic.file === undefined || diagnostic.start === undefined) {
    return `${config}: ${text}`;
  }

  const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);

  return `${diagnostic.file.fileName}:${line + 1}:${character + 1}: ${text}`;
}
