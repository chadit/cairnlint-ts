import { ESLintUtils, type TSESLint } from "@typescript-eslint/utils";
import { dirname, sep } from "node:path";
import ts from "typescript";

const testFilePattern = /(\.(test|spec)\.[cm]?tsx?$)|([\\/]__tests__[\\/])/;

/** Reports whether a file is a test, by the default test-file names Jest uses, which Vitest also matches. */
export function isTestFile(fileName: string): boolean {
  return testFilePattern.test(fileName);
}

/**
 * The files of the linted project itself. Declaration files and library code
 * are left out because nothing in them can be fixed from this project.
 */
export function projectSourceFiles(program: ts.Program): ts.SourceFile[] {
  return program
    .getSourceFiles()
    .filter(
      (file) =>
        !file.isDeclarationFile &&
        !program.isSourceFileFromExternalLibrary(file) &&
        !file.fileName.includes("/node_modules/"),
    );
}

/** Where a whole-program finding lands, in ESLint's line (1-based) and column (0-based) terms. */
export interface ProgramFinding {
  line: number;
  column: number;
  message: string;
}

/** Findings grouped by the absolute file name each one belongs to. */
export type FindingsByFile = Map<string, ProgramFinding[]>;

/**
 * Wraps a whole-program scan so it runs once per TypeScript program instead
 * of once per linted file. The program is the key because a new program can
 * hold different code, and a WeakMap lets a finished program be collected.
 */
export function perProgram(
  scan: (program: ts.Program) => FindingsByFile,
): (program: ts.Program, fileName: string) => ProgramFinding[] {
  const cache = new WeakMap<ts.Program, FindingsByFile>();

  return (program, fileName) => {
    let findings = cache.get(program);
    if (findings === undefined) {
      findings = scan(program);
      cache.set(program, findings);
    }

    return findings.get(fileName) ?? [];
  };
}

/**
 * Reports the whole-program findings that land in the file being linted. It
 * runs at Program:exit because the findings come from the type checker, not
 * from the ESLint traversal.
 */
export function programFindingsListener<MessageId extends string>(
  context: Readonly<TSESLint.RuleContext<MessageId, []>>,
  messageId: MessageId,
  findingsFor: (program: ts.Program, fileName: string) => ProgramFinding[],
): TSESLint.RuleListener {
  return {
    "Program:exit": () => {
      // The checker's file name, not context.filename: RuleTester passes a
      // relative name there, while the program holds absolute ones.
      const services = ESLintUtils.getParserServices(context);
      const fileName = services.esTreeNodeToTSNodeMap.get(context.sourceCode.ast).fileName;
      for (const finding of findingsFor(services.program, fileName)) {
        context.report({
          loc: { line: finding.line, column: finding.column },
          messageId,
          data: { message: finding.message },
        });
      }
    },
  };
}

/** Records a finding anchored at node's start. */
export function addFinding(findings: FindingsByFile, node: ts.Node, message: string): void {
  const file = node.getSourceFile();
  const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
  const list = findings.get(file.fileName) ?? [];
  list.push({ line: line + 1, column: character, message });
  findings.set(file.fileName, list);
}

export function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** Returns the deepest directory that holds every one of the files. */
export function commonAncestor(files: readonly string[]): string {
  const [first, ...rest] = files.map((file) => dirname(file).split(sep));
  let shared = first ?? [];
  for (const parts of rest) {
    const mismatch = shared.findIndex((part, index) => parts[index] !== part);
    shared = mismatch === -1 ? shared : shared.slice(0, mismatch);
  }

  return shared.length > 1 ? shared.join(sep) : sep;
}
