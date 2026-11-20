import { ESLintUtils } from "@typescript-eslint/utils";
import ts from "typescript";
import {
  addFinding,
  type FindingsByFile,
  perProgram,
  programFindingsListener,
  projectSourceFiles,
  resolveAlias,
  walk,
} from "../program.ts";

interface Implementer {
  name: string;
  symbol: ts.Symbol;
}

interface ProgramTypes {
  heritage: Map<ts.Symbol, ts.Symbol[]>;
  concreteClasses: Implementer[];
  literalTargets: Set<ts.Symbol>;
  targets: Set<ts.Symbol>;
}

const findingsFor = perProgram(scanProgram);

/**
 * Flags an interface or abstract class that exactly one class in the program
 * implements. The class can go straight into the signatures, removing the
 * abstraction and its indirection. It is agent-only because the program is
 * whatever the nearest tsconfig includes: a consumer outside it, or a test
 * double the tsconfig leaves out, is invisible.
 */
export const agentLoneImpl = ESLintUtils.RuleCreator.withoutDocs<[], "loneImpl">({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "[agent] flags interfaces and abstract classes with exactly one implementing class",
    },
    schema: [],
    messages: { loneImpl: "{{message}}" },
  },
  defaultOptions: [],
  create: (context) => programFindingsListener(context, "loneImpl", findingsFor),
});

function scanProgram(program: ts.Program): FindingsByFile {
  const checker = program.getTypeChecker();
  const types: ProgramTypes = {
    heritage: new Map(),
    concreteClasses: [],
    literalTargets: new Set(),
    targets: new Set(),
  };
  for (const file of projectSourceFiles(program)) {
    walk(file, (node) => collect(checker, types, node));
  }

  const findings: FindingsByFile = new Map();
  for (const target of types.targets) {
    reportTarget(types, target, findings);
  }

  return findings;
}

function collect(checker: ts.TypeChecker, types: ProgramTypes, node: ts.Node): void {
  if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node)) {
    recordDeclaration(checker, types, node);
    return;
  }

  if (ts.isObjectLiteralExpression(node)) {
    recordLiteral(checker, types, node);
  }
}

function recordDeclaration(
  checker: ts.TypeChecker,
  types: ProgramTypes,
  node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration,
): void {
  const symbol = declaredSymbol(checker, node);
  if (symbol === undefined) {
    return;
  }

  // Merged interface declarations share one symbol, so their clauses add up.
  const known = types.heritage.get(symbol) ?? [];
  types.heritage.set(symbol, [...known, ...heritageSymbols(checker, node)]);
  if (isTarget(node)) {
    types.targets.add(symbol);
  }

  if (ts.isClassLike(node) && !isAbstract(node)) {
    types.concreteClasses.push({ name: implementerName(node, symbol), symbol });
  }
}

// An unnamed class expression carries the compiler's internal name
// `__class`, so the variable it initializes names it instead.
function implementerName(node: ts.ClassLikeDeclaration, symbol: ts.Symbol): string {
  if (node.name !== undefined) {
    return symbol.getName();
  }

  const parent = node.parent;

  return ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
    ? parent.name.text
    : "(anonymous class)";
}

function declaredSymbol(
  checker: ts.TypeChecker,
  node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration,
): ts.Symbol | undefined {
  if (node.name !== undefined) {
    return checker.getSymbolAtLocation(node.name);
  }

  return checker.getTypeAtLocation(node).getSymbol();
}

function heritageSymbols(
  checker: ts.TypeChecker,
  node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration,
): ts.Symbol[] {
  const clauses = node.heritageClauses ?? [];

  return clauses.flatMap((clause) =>
    clause.types.flatMap((type) => {
      const symbol = checker.getSymbolAtLocation(type.expression);

      return symbol === undefined ? [] : [resolveTypeAlias(checker, resolveAlias(checker, symbol))];
    }),
  );
}

// `implements Alias` with `type Alias = Store` names Store, so the count
// follows the alias to the type it stands for.
function resolveTypeAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  if (!(symbol.flags & ts.SymbolFlags.TypeAlias)) {
    return symbol;
  }

  return checker.getDeclaredTypeOfSymbol(symbol).getSymbol() ?? symbol;
}

/**
 * An interface counts when it declares behavior: an interface of plain data
 * fields is a record shape, which is the TypeScript counterpart of Go's empty
 * interface for this purpose. Ambient declarations describe code this program
 * does not own.
 */
function isTarget(node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration): boolean {
  if (isAmbient(node)) {
    return false;
  }

  if (ts.isInterfaceDeclaration(node)) {
    return node.members.some(isBehaviorMember);
  }

  return ts.isClassDeclaration(node) && isAbstract(node);
}

function isBehaviorMember(member: ts.TypeElement): boolean {
  if (ts.isMethodSignature(member) || ts.isCallSignatureDeclaration(member)) {
    return true;
  }

  return (
    ts.isPropertySignature(member) &&
    member.type !== undefined &&
    ts.isFunctionTypeNode(member.type)
  );
}

function isAmbient(node: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current !== undefined; current = current.parent) {
    if (ts.isModuleDeclaration(current) && hasModifier(current, ts.SyntaxKind.DeclareKeyword)) {
      return true;
    }
  }

  return false;
}

function isAbstract(node: ts.ClassLikeDeclaration): boolean {
  return hasModifier(node, ts.SyntaxKind.AbstractKeyword);
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
  );
}

/**
 * An object literal that supplies a method under a contextual type such as
 * `const store: Store = { load() {} }` is an implementation too, and factory
 * functions written that way are common TypeScript. Literals without a
 * function member cannot implement a behavior interface and are skipped
 * before the checker is asked.
 */
function recordLiteral(
  checker: ts.TypeChecker,
  types: ProgramTypes,
  node: ts.ObjectLiteralExpression,
): void {
  if (!node.properties.some((property) => isFunctionProperty(checker, property))) {
    return;
  }

  const symbol = checker.getContextualType(node)?.getSymbol();
  if (symbol !== undefined) {
    types.literalTargets.add(symbol);
  }
}

function isFunctionProperty(
  checker: ts.TypeChecker,
  property: ts.ObjectLiteralElementLike,
): boolean {
  if (ts.isMethodDeclaration(property)) {
    return true;
  }

  if (ts.isShorthandPropertyAssignment(property)) {
    return isCallableShorthand(checker, property);
  }

  return (
    ts.isPropertyAssignment(property) &&
    (ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer))
  );
}

// `{ now }` supplies a method when the variable it names holds a function.
function isCallableShorthand(
  checker: ts.TypeChecker,
  property: ts.ShorthandPropertyAssignment,
): boolean {
  const value = checker.getShorthandAssignmentValueSymbol(property);

  return (
    value !== undefined &&
    checker.getTypeOfSymbolAtLocation(value, property).getCallSignatures().length > 0
  );
}

function reportTarget(types: ProgramTypes, target: ts.Symbol, findings: FindingsByFile): void {
  if (types.literalTargets.has(target)) {
    return;
  }

  const implementers = types.concreteClasses.filter((cls) => inherits(types, cls.symbol, target));
  const [sole, ...others] = implementers;
  if (sole === undefined || others.length > 0) {
    return;
  }

  const declaration = target.declarations?.find(
    (decl) => ts.isInterfaceDeclaration(decl) || ts.isClassDeclaration(decl),
  );
  if (declaration?.name === undefined) {
    return;
  }

  const name = target.getName();
  const message = ts.isInterfaceDeclaration(declaration)
    ? `[agent] interface ${name} has exactly one implementing class in this program (${sole.name}); using ${sole.name} directly removes the interface and the indirection at its call sites`
    : `[agent] abstract class ${name} has exactly one concrete subclass in this program (${sole.name}); folding it into ${sole.name} removes the base class and the indirection at its call sites`;
  addFinding(findings, declaration.name, message);
}

// Walks implements and extends clauses transitively, so a class implementing
// a sub-interface, or extending a class that implements the target, counts.
function inherits(types: ProgramTypes, start: ts.Symbol, target: ts.Symbol): boolean {
  const seen = new Set<ts.Symbol>();
  const pending = [...(types.heritage.get(start) ?? [])];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    if (current === target) {
      return true;
    }

    if (!seen.has(current)) {
      seen.add(current);
      pending.push(...(types.heritage.get(current) ?? []));
    }
  }

  return false;
}
