import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESLint,
  type TSESTree,
} from "@typescript-eslint/utils";
import ts from "typescript";
import { isTestFile } from "../program.ts";
import { memberName } from "./member-name.ts";

/**
 * Matches the canned messages a scaffold leaves behind. Kept broad on purpose:
 * agent mode favors recall, and an LLM dismisses the rare false hit.
 */
const notImplementedPattern =
  /\b(not[ _-]?implemented|unimplemented|to[ _-]?do|stub|placeholder|fixme)\b/i;

/** The same words run together, as they appear in a class name such as NotImplementedError. */
const notImplementedClassPattern = /(notimplemented|unimplemented|todo|stub|placeholder|fixme)/i;

/** Comments that steer a tool rather than describe the code, so they are never a doc. */
const directivePattern = /^\s*(eslint|@ts-|prettier-ignore|oxlint|istanbul|c8|global\s)/;

type FunctionNode =
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression
  | TSESTree.ArrowFunctionExpression;

type MessageId = "emptyBody" | "stub" | "cannotFail" | "canned";

interface Candidate {
  fn: FunctionNode;
  name: string;
  kind: "function" | "method";
  reportAt: TSESTree.Node;
  docAnchor: TSESTree.Node;
}

type Context = Readonly<TSESLint.RuleContext<MessageId, []>>;

/**
 * Flags functions whose body does nothing their name or doc claims: an empty
 * body under a doc, a lone canned return, or a "not implemented" throw. It is
 * agent-only because null objects and default hooks are legitimate no-ops the
 * heuristic cannot tell apart from a stub.
 */
export const agentStubBody = ESLintUtils.RuleCreator.withoutDocs<[], MessageId>({
  meta: {
    type: "problem",
    docs: {
      description: "[agent] flags functions whose body does nothing their name or doc claims",
    },
    schema: [],
    messages: {
      emptyBody:
        "[agent] {{kind}} {{name}} has an empty body but its doc describes behavior: implement it or drop the claim",
      stub: "[agent] {{kind}} {{name}} is a stub ({{text}}): wire up a real implementation before use",
      cannotFail:
        "[agent] {{kind}} {{name}} returns without doing the work its signature implies: a one-line {{kind}} that can fail but never acts is usually an unfinished stub",
      canned:
        "[agent] {{kind}} {{name}} returns a canned value; verify it does what its doc claims rather than standing in as a stub",
    },
  },
  defaultOptions: [],
  create(context) {
    if (isTestFile(context.filename)) {
      return {};
    }

    const check = (candidate: Candidate | undefined): void => {
      if (candidate !== undefined) {
        checkCandidate(context, candidate);
      }
    };

    return {
      FunctionDeclaration: (node) => check(declarationCandidate(node)),
      MethodDefinition: (node) => check(memberCandidate(context, node)),
      PropertyDefinition: (node) => check(memberCandidate(context, node)),
      Property: (node) => check(memberCandidate(context, node)),
      VariableDeclarator: (node) => check(variableCandidate(node)),
    };
  },
});

function declarationCandidate(node: TSESTree.FunctionDeclaration): Candidate {
  return {
    fn: node,
    name: node.id?.name ?? "default",
    kind: "function",
    reportAt: node.id ?? node,
    docAnchor: exportWrapper(node),
  };
}

// Constructors are left out because an empty one that only declares
// parameter properties is ordinary TypeScript. Overload signatures and
// abstract methods have no function body, so the type test drops them.
function memberCandidate(
  context: Context,
  node: TSESTree.MethodDefinition | TSESTree.PropertyDefinition | TSESTree.Property,
): Candidate | undefined {
  const fn = node.value;
  if (fn === null || !isFunctionNode(fn)) {
    return undefined;
  }

  if (node.type === AST_NODE_TYPES.MethodDefinition && node.kind === "constructor") {
    return undefined;
  }

  return {
    fn,
    name: memberName(context.sourceCode, node),
    kind: "method",
    reportAt: node.key,
    docAnchor: node,
  };
}

function variableCandidate(node: TSESTree.VariableDeclarator): Candidate | undefined {
  if (
    node.id.type !== AST_NODE_TYPES.Identifier ||
    node.init === null ||
    !isFunctionNode(node.init)
  ) {
    return undefined;
  }

  return {
    fn: node.init,
    name: node.id.name,
    kind: "function",
    reportAt: node.id,
    docAnchor: exportWrapper(node.parent),
  };
}

function isFunctionNode(node: TSESTree.Node): node is FunctionNode {
  return (
    node.type === AST_NODE_TYPES.FunctionExpression ||
    node.type === AST_NODE_TYPES.ArrowFunctionExpression ||
    node.type === AST_NODE_TYPES.FunctionDeclaration
  );
}

// A doc comment sits above `export`, not above the declaration it exports.
function exportWrapper(node: TSESTree.Node): TSESTree.Node {
  const parent = node.parent;
  if (
    parent?.type === AST_NODE_TYPES.ExportNamedDeclaration ||
    parent?.type === AST_NODE_TYPES.ExportDefaultDeclaration
  ) {
    return parent;
  }

  return node;
}

// Only an empty body or a single statement can be a stub; anything longer
// is doing work.
function checkCandidate(context: Context, candidate: Candidate): void {
  const body = candidate.fn.body;
  if (body.type !== AST_NODE_TYPES.BlockStatement) {
    checkResult(context, candidate, body);
    return;
  }

  const [only, ...rest] = body.body;
  if (only === undefined) {
    reportEmptyBody(context, candidate);
    return;
  }

  if (rest.length > 0) {
    return;
  }

  if (only.type === AST_NODE_TYPES.ThrowStatement) {
    reportStubSentinel(context, candidate, thrownStubText(context, only.argument));
    return;
  }

  if (only.type === AST_NODE_TYPES.ReturnStatement) {
    checkResult(context, candidate, only.argument);
  }
}

// A function with an empty body and no doc is an intentional no-op.
function reportEmptyBody(context: Context, candidate: Candidate): void {
  if (!hasDoc(context, candidate.docAnchor) || hasInnerComment(context, candidate.fn.body)) {
    return;
  }

  context.report({ node: candidate.reportAt, messageId: "emptyBody", data: nameData(candidate) });
}

// A throw is the body's work unless it announces the body is unfinished, so
// only a throw that reads like a stub is reported.
function reportStubSentinel(
  context: Context,
  candidate: Candidate,
  text: string | undefined,
): boolean {
  if (text === undefined) {
    return false;
  }

  context.report({
    node: candidate.reportAt,
    messageId: "stub",
    data: { ...nameData(candidate), text: JSON.stringify(text) },
  });

  return true;
}

// A bare string throw such as `throw "not implemented"` announces a stub the
// way an error does. Only the throw path reads a bare string, because a
// returned "todo" can be an ordinary status value.
function thrownStubText(context: Context, thrown: TSESTree.Expression): string | undefined {
  const text = literalText(thrown);
  if (text !== undefined) {
    return notImplementedPattern.test(text) ? text : undefined;
  }

  return stubSentinel(context, thrown);
}

function checkResult(
  context: Context,
  candidate: Candidate,
  result: TSESTree.Expression | null,
): void {
  if (result !== null && reportStubSentinel(context, candidate, stubSentinel(context, result))) {
    return;
  }

  if (result !== null && !isTrivialResult(context, result)) {
    return;
  }

  const documented = hasDoc(context, candidate.docAnchor);
  const canFail = returnsError(context, candidate.fn);
  if (canFail && (candidate.fn.params.length > 0 || documented)) {
    context.report({
      node: candidate.reportAt,
      messageId: "cannotFail",
      data: nameData(candidate),
    });
    return;
  }

  if (documented && !canFail) {
    context.report({ node: candidate.reportAt, messageId: "canned", data: nameData(candidate) });
  }
}

function nameData(candidate: Candidate): Record<string, string> {
  return { kind: candidate.kind, name: candidate.name };
}

/**
 * Returns the stub text when expr builds an error that announces itself as
 * unfinished, by its message or by its class name.
 */
function stubSentinel(context: Context, expr: TSESTree.Expression): string | undefined {
  const construction = errorConstruction(context, expr);
  if (construction === undefined) {
    return undefined;
  }

  if (construction.message !== undefined && notImplementedPattern.test(construction.message)) {
    return construction.message;
  }

  return notImplementedClassPattern.test(construction.className)
    ? construction.className
    : undefined;
}

interface ErrorConstruction {
  className: string;
  message: string | undefined;
}

// Matching on the Error type rather than constructor names catches custom
// error classes and skips delegating calls such as `return tx.commit()`.
function errorConstruction(
  context: Context,
  expr: TSESTree.Expression,
): ErrorConstruction | undefined {
  if (expr.type !== AST_NODE_TYPES.NewExpression && expr.type !== AST_NODE_TYPES.CallExpression) {
    return undefined;
  }

  const services = ESLintUtils.getParserServices(context);
  const type = services.getTypeAtLocation(expr);
  if (!isErrorType(services.program.getTypeChecker(), type)) {
    return undefined;
  }

  return {
    className: context.sourceCode.getText(expr.callee),
    message: literalText(expr.arguments[0]),
  };
}

function literalText(node: TSESTree.CallExpressionArgument | undefined): string | undefined {
  if (node?.type === AST_NODE_TYPES.Literal && typeof node.value === "string") {
    return node.value;
  }

  if (node?.type === AST_NODE_TYPES.TemplateLiteral && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }

  return undefined;
}

/**
 * Reports whether expr is a canned value: a literal, null or undefined, an
 * empty array or object, or an error built from a literal. A type assertion
 * around one is still canned; `null as unknown as T` is the classic stub.
 */
function isTrivialResult(context: Context, expr: TSESTree.Expression): boolean {
  switch (expr.type) {
    case AST_NODE_TYPES.Literal:
      return true;
    case AST_NODE_TYPES.Identifier:
      return expr.name === "undefined";
    case AST_NODE_TYPES.TemplateLiteral:
      return expr.expressions.length === 0;
    case AST_NODE_TYPES.UnaryExpression:
      return expr.argument.type === AST_NODE_TYPES.Literal;
    case AST_NODE_TYPES.ArrayExpression:
      return expr.elements.length === 0;
    case AST_NODE_TYPES.ObjectExpression:
      return expr.properties.length === 0;
    case AST_NODE_TYPES.TSAsExpression:
    case AST_NODE_TYPES.TSTypeAssertion:
    case AST_NODE_TYPES.TSSatisfiesExpression:
    case AST_NODE_TYPES.TSNonNullExpression:
      return isTrivialResult(context, expr.expression);
    case AST_NODE_TYPES.NewExpression:
    case AST_NODE_TYPES.CallExpression:
      return errorConstruction(context, expr)?.message !== undefined;
    default:
      return false;
  }
}

// The TypeScript form of Go's `error` result: a declared or inferred return
// type with an Error in it, looking through the Promise of an async function.
function returnsError(context: Context, fn: FunctionNode): boolean {
  const services = ESLintUtils.getParserServices(context);
  const checker = services.program.getTypeChecker();
  const signature = checker.getSignatureFromDeclaration(services.esTreeNodeToTSNodeMap.get(fn));
  if (signature === undefined) {
    return false;
  }

  const returned = checker.getReturnTypeOfSignature(signature);
  const settled = checker.getAwaitedType(returned) ?? returned;
  const members = settled.isUnion() ? settled.types : [settled];

  return members.some((member) => isErrorType(checker, member));
}

function isErrorType(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.getSymbol()?.getName() === "Error") {
    return true;
  }

  if (
    !(type.flags & ts.TypeFlags.Object) ||
    !((type as ts.ObjectType).objectFlags & ts.ObjectFlags.ClassOrInterface)
  ) {
    return false;
  }

  return checker.getBaseTypes(type as ts.InterfaceType).some((base) => isErrorType(checker, base));
}

/**
 * Reports whether a comment that is not a tool directive sits directly above
 * node, the way Go attaches a doc comment to a declaration.
 */
function hasDoc(context: Context, node: TSESTree.Node): boolean {
  let nextLine = node.loc.start.line;
  for (const comment of context.sourceCode.getCommentsBefore(node).toReversed()) {
    if (comment.loc.end.line < nextLine - 1) {
      return false;
    }

    if (!directivePattern.test(comment.value.replace(/^\*/, ""))) {
      return true;
    }

    nextLine = comment.loc.start.line;
  }

  return false;
}

// A comment inside an empty body, such as `/* no-op */`, marks it as empty on
// purpose, the same signal ESLint's no-empty-function accepts.
function hasInnerComment(context: Context, body: TSESTree.Node): boolean {
  return context.sourceCode.getCommentsInside(body).length > 0;
}
