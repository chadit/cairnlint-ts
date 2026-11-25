import {
  AST_NODE_TYPES,
  ESLintUtils,
  type TSESLint,
  type TSESTree,
} from "@typescript-eslint/utils";
import ts from "typescript";
import { declaresRequired, isTestFile, satisfiedInterfaces } from "../program.ts";
import { memberName } from "./member-name.ts";

type MessageId = "method" | "wrapper";

type ClassNode = TSESTree.ClassDeclaration | TSESTree.ClassExpression;

type FunctionValue = TSESTree.FunctionExpression | TSESTree.ArrowFunctionExpression;

interface Forward {
  name: string;
  target: string;
  receiver: TSESTree.Expression;
  reportAt: TSESTree.Node;
}

/** A type the class must match, and which of its members that type requires. */
interface Contract {
  type: ts.Type;
  requires: (name: string) => boolean;
}

type Context = Readonly<TSESLint.RuleContext<MessageId, []>>;

/**
 * Flags methods that only forward their arguments to another object, and
 * classes whose every method does so (Fowler's Middle Man). A method an
 * interface or abstract base requires is an adapter, not a forward, unless the
 * object it forwards to meets that contract too. It is agent-only because only
 * an LLM can weigh why the rest forward.
 */
export const agentPassthrough = ESLintUtils.RuleCreator.withoutDocs<[], MessageId>({
  meta: {
    type: "suggestion",
    docs: {
      description: "[agent] flags forward-only methods and classes whose every method forwards",
    },
    schema: [],
    messages: {
      method:
        "[agent] method {{className}}.{{name}} only forwards its arguments to {{target}} and adds no behavior of its own",
      wrapper:
        "[agent] class {{className}} wraps one field and {{forwarders}}; callers can hold the wrapped value directly",
    },
  },
  defaultOptions: [],
  create(context) {
    if (isTestFile(context.filename)) {
      return {};
    }

    return {
      ClassDeclaration: (node) => checkClass(context, node),
      ClassExpression: (node) => checkClass(context, node),
    };
  },
});

// Reporting the class or its methods, never both, keeps a wrapper with eight
// methods from producing eight findings that all say the same thing.
function checkClass(context: Context, node: ClassNode): void {
  const methods = node.body.body.filter(isCountedMember);
  const candidates = methods.flatMap((member) => forwardOf(context, member));
  if (candidates.length === 0) {
    return;
  }

  // Contracts cost an assignability check each, so they are built only for
  // a class that has forwards, and only for the forwards' names.
  const names = candidates.map((forward) => forward.name);
  const contracts = classContracts(context, node, names);
  const forwards = candidates.filter((forward) => !adaptsContract(context, contracts, forward));
  if (forwards.length === 0) {
    return;
  }

  const className = node.id?.name ?? "(anonymous)";
  if (forwards.length === methods.length && fieldCount(node) === 1) {
    context.report({
      node: node.id ?? node,
      messageId: "wrapper",
      data: {
        className,
        forwarders:
          methods.length === 1
            ? "its only method forwards"
            : `every one of its ${methods.length} methods forwards`,
      },
    });
    return;
  }

  for (const forward of forwards) {
    context.report({
      node: forward.reportAt,
      messageId: "method",
      data: { className, name: forward.name, target: forward.target },
    });
  }
}

type CountedMember = TSESTree.MethodDefinition | TSESTree.PropertyDefinition;

// Accessors count toward the total as members doing their own work, so a
// class with a real getter is never called a pure wrapper. A function-valued
// field is how TypeScript code often writes a bound method.
function isCountedMember(member: TSESTree.ClassElement): member is CountedMember {
  if (member.type === AST_NODE_TYPES.MethodDefinition) {
    return member.kind !== "constructor" && member.value.type === AST_NODE_TYPES.FunctionExpression;
  }

  return (
    member.type === AST_NODE_TYPES.PropertyDefinition &&
    !member.static &&
    isFunctionValue(member.value)
  );
}

function isFunctionValue(node: TSESTree.Node | null): node is FunctionValue {
  return (
    node?.type === AST_NODE_TYPES.FunctionExpression ||
    node?.type === AST_NODE_TYPES.ArrowFunctionExpression
  );
}

// A decorator is behavior the body does not show, such as a route binding on
// a controller method, so a decorated method is never a bare forward.
function forwardOf(context: Context, member: CountedMember): Forward[] {
  const fn = member.value;
  if (!isFunctionValue(fn) || hasDecorators(member, fn)) {
    return [];
  }

  if (member.type === AST_NODE_TYPES.MethodDefinition && member.kind !== "method") {
    return [];
  }

  const call = soleCall(fn);
  if (
    call === undefined ||
    call.callee.type !== AST_NODE_TYPES.MemberExpression ||
    !forwardsAllParams(fn, call)
  ) {
    return [];
  }

  return [
    {
      name: memberName(context.sourceCode, member),
      target: context.sourceCode.getText(call.callee),
      receiver: call.callee.object,
      reportAt: member.key,
    },
  ];
}

function classContracts(
  context: Context,
  node: ClassNode,
  memberNames: readonly string[],
): Contract[] {
  const services = ESLintUtils.getParserServices(context);
  const checker = services.program.getTypeChecker();
  const classNode = services.esTreeNodeToTSNodeMap.get(node);
  const interfaces = satisfiedInterfaces(services.program, classNode, memberNames).map((type) => ({
    type,
    requires: (name: string) => declaresRequired(checker, type, name),
  }));
  const bases = (classNode.heritageClauses ?? [])
    .filter((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
    .flatMap((clause) => clause.types.map((type) => checker.getTypeAtLocation(type)))
    .map((type) => ({
      type,
      requires: (name: string) => isAbstractMember(checker.getPropertyOfType(type, name)),
    }));

  return [...interfaces, ...bases];
}

function isAbstractMember(member: ts.Symbol | undefined): boolean {
  return (member?.declarations ?? []).some(
    (declaration) => (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Abstract) !== 0,
  );
}

// A target that meets every contract requiring the method could stand in
// for the class, so only then is the method still a removable forward.
function adaptsContract(
  context: Context,
  contracts: readonly Contract[],
  forward: Forward,
): boolean {
  const requiring = contracts.filter((contract) => contract.requires(forward.name));
  if (requiring.length === 0) {
    return false;
  }

  const services = ESLintUtils.getParserServices(context);
  const checker = services.program.getTypeChecker();
  const target = services.getTypeAtLocation(forward.receiver);

  return !requiring.every((contract) => checker.isTypeAssignableTo(target, contract.type));
}

function hasDecorators(member: CountedMember, fn: FunctionValue): boolean {
  return (
    member.decorators.length > 0 ||
    fn.params.some((param) => "decorators" in param && param.decorators.length > 0)
  );
}

// A body that branches, reshapes an argument, or handles an error is doing
// work, so only a bare single call counts as a forward. An awaited call is
// still one call.
function soleCall(fn: FunctionValue): TSESTree.CallExpression | undefined {
  if (fn.body.type !== AST_NODE_TYPES.BlockStatement) {
    return unwrapCall(fn.body);
  }

  const [only, ...rest] = fn.body.body;
  if (only === undefined || rest.length > 0) {
    return undefined;
  }

  if (only.type === AST_NODE_TYPES.ExpressionStatement) {
    return unwrapCall(only.expression);
  }

  if (only.type === AST_NODE_TYPES.ReturnStatement && only.argument !== null) {
    return unwrapCall(only.argument);
  }

  return undefined;
}

function unwrapCall(expr: TSESTree.Expression): TSESTree.CallExpression | undefined {
  const inner = expr.type === AST_NODE_TYPES.AwaitExpression ? expr.argument : expr;

  return inner.type === AST_NODE_TYPES.CallExpression ? inner : undefined;
}

// A destructured or defaulted parameter cannot be forwarded by name, so it
// fails the match rather than producing a short list that matches the wrong
// call. A rest parameter forwards as a spread of the same name.
function forwardsAllParams(fn: FunctionValue, call: TSESTree.CallExpression): boolean {
  const params = fn.params.filter(
    (param) => !(param.type === AST_NODE_TYPES.Identifier && param.name === "this"),
  );
  if (params.length !== call.arguments.length) {
    return false;
  }

  return params.every((param, index) => argumentForwards(param, call.arguments[index]));
}

function argumentForwards(
  param: TSESTree.Parameter,
  arg: TSESTree.CallExpressionArgument | undefined,
): boolean {
  if (param.type === AST_NODE_TYPES.Identifier) {
    return arg?.type === AST_NODE_TYPES.Identifier && arg.name === param.name;
  }

  if (
    param.type !== AST_NODE_TYPES.RestElement ||
    param.argument.type !== AST_NODE_TYPES.Identifier
  ) {
    return false;
  }

  const restName = param.argument.name;

  return (
    arg?.type === AST_NODE_TYPES.SpreadElement &&
    arg.argument.type === AST_NODE_TYPES.Identifier &&
    arg.argument.name === restName
  );
}

// Instance state a wrapper holds: plain fields plus constructor parameter
// properties such as `constructor(private readonly inner: Store)`.
function fieldCount(node: ClassNode): number {
  let count = 0;
  for (const member of node.body.body) {
    count += memberFieldCount(member);
  }

  return count;
}

function memberFieldCount(member: TSESTree.ClassElement): number {
  if (member.type === AST_NODE_TYPES.PropertyDefinition) {
    return member.static || isFunctionValue(member.value) ? 0 : 1;
  }

  if (member.type !== AST_NODE_TYPES.MethodDefinition || member.kind !== "constructor") {
    return 0;
  }

  return member.value.params.filter((param) => param.type === AST_NODE_TYPES.TSParameterProperty)
    .length;
}
