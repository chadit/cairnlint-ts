import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ESLintUtils } from "@typescript-eslint/utils";
import ts from "typescript";
import {
  addFinding,
  commonAncestor,
  type FindingsByFile,
  isTestFile,
  perProgram,
  programFindingsListener,
  projectSourceFiles,
  resolveAlias,
  walk,
} from "../program.ts";

type CalleeDeclaration = ts.FunctionDeclaration | ts.MethodDeclaration | ts.VariableDeclaration;

interface Callee {
  name: string;
  params: readonly ts.ParameterDeclaration[];
  calls: (readonly ts.Expression[])[];
  escapes: boolean;
}

/** A literal type names exactly one value, so an argument of that type is a constant. */
const unitTypeFlags =
  ts.TypeFlags.StringLiteral |
  ts.TypeFlags.NumberLiteral |
  ts.TypeFlags.BigIntLiteral |
  ts.TypeFlags.BooleanLiteral |
  ts.TypeFlags.EnumLiteral |
  ts.TypeFlags.Null |
  ts.TypeFlags.Undefined;

const findingsFor = perProgram(scanProgram);

/**
 * Flags a parameter that receives the same constant at every call site in the
 * program. The branch it selects never varies, so the parameter and the dead
 * half of the body can go. A function the package's entry points export is
 * skipped, since its callers live outside the program, and so is a method
 * that is neither private nor #private on a class they export. When those
 * entries map to no source file, every exported function and those methods
 * of every exported class are skipped. It is agent-only because calls the
 * scan cannot see would change the answer.
 */
export const agentLoneParam = ESLintUtils.RuleCreator.withoutDocs<[], "loneParam">({
  meta: {
    type: "suggestion",
    docs: {
      description: "[agent] flags parameters that receive the same constant at every call site",
    },
    schema: [],
    messages: { loneParam: "{{message}}" },
  },
  defaultOptions: [],
  create: (context) => programFindingsListener(context, "loneParam", findingsFor),
});

function scanProgram(program: ts.Program): FindingsByFile {
  const checker = program.getTypeChecker();
  const files = projectSourceFiles(program);
  const callees = new Map<ts.Symbol, Callee>();
  for (const file of files.filter((source) => !isTestFile(source.fileName))) {
    walk(file, (node) => addCallee(checker, callees, node));
  }

  const isPublic = publicSurfaceTest(program, checker);
  for (const symbol of [...callees.keys()].filter(isPublic)) {
    callees.delete(symbol);
  }

  // Resolving only identifiers that share a callee's name keeps the checker
  // off the rest of the program, which is most of it. A default export is
  // also reached as `default`, in `import { default as x }`, a barrel's
  // `export { default as x }`, or `ns.default(...)`.
  const names = new Set([...callees.values()].map((callee) => callee.name));
  names.add("default");
  for (const file of files) {
    walk(file, (node) => recordReference(checker, callees, names, node));
  }

  const findings: FindingsByFile = new Map();
  for (const callee of callees.values()) {
    reportCallee(checker, callee, findings);
  }

  return findings;
}

function addCallee(checker: ts.TypeChecker, callees: Map<ts.Symbol, Callee>, node: ts.Node): void {
  const shape = calleeShape(node);
  if (shape === undefined || !isCountable(checker, node, shape.fn)) {
    return;
  }

  const symbol = checker.getSymbolAtLocation(shape.name);
  if (symbol === undefined || (symbol.declarations?.length ?? 0) > 1) {
    return;
  }

  callees.set(symbol, {
    name: shape.name.text,
    params: positionalParams(shape.fn),
    calls: [],
    escapes: false,
  });
}

interface CalleeShape {
  name: ts.Identifier | ts.PrivateIdentifier;
  fn: ts.SignatureDeclaration;
}

function calleeShape(node: ts.Node): CalleeShape | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body !== undefined) {
    return nameOf(node, node);
  }

  if (!ts.isVariableDeclaration(node) || node.initializer === undefined) {
    return undefined;
  }

  const init = node.initializer;

  return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? nameOf(node, init) : undefined;
}

function nameOf(node: CalleeDeclaration, fn: ts.SignatureDeclaration): CalleeShape | undefined {
  const name = node.name;
  if (name !== undefined && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name))) {
    return { name, fn };
  }

  return undefined;
}

// A method that overrides or implements a base member is also called through
// the base type, where its symbol never appears.
function isCountable(checker: ts.TypeChecker, node: ts.Node, fn: ts.SignatureDeclaration): boolean {
  if (positionalParams(fn).length === 0) {
    return false;
  }

  return !ts.isMethodDeclaration(node) || !overridesBase(checker, node);
}

function overridesBase(checker: ts.TypeChecker, method: ts.MethodDeclaration): boolean {
  const owner = method.parent;
  if (!ts.isClassLike(owner)) {
    return false;
  }

  const name = method.name.getText();
  const bases = (owner.heritageClauses ?? []).flatMap((clause) =>
    clause.types.map((type) => checker.getTypeAtLocation(type)),
  );

  return bases.some((base) => checker.getPropertyOfType(base, name) !== undefined);
}

// TypeScript's `this` parameter is a type annotation, never an argument. A
// rest parameter has no fixed position to compare across call sites, and as
// the last parameter it leaves the positions before it intact.
function positionalParams(fn: ts.SignatureDeclaration): readonly ts.ParameterDeclaration[] {
  return fn.parameters.filter(
    (param) =>
      !(ts.isIdentifier(param.name) && param.name.text === "this") &&
      param.dotDotDotToken === undefined,
  );
}

/**
 * Sorts one reference to a tracked callee into a call, a harmless import or
 * export, or an escape. A callee used as a value could be invoked with
 * anything, and a renamed import hides its calls under another name, so both
 * drop the callee from the count.
 */
function recordReference(
  checker: ts.TypeChecker,
  callees: Map<ts.Symbol, Callee>,
  names: Set<string>,
  node: ts.Node,
): void {
  if (ts.isImportClause(node)) {
    markRenamedDefault(checker, callees, node);
    return;
  }

  const name = referenceName(node);
  if (name === undefined || !names.has(name.text)) {
    return;
  }

  const symbol = checker.getSymbolAtLocation(name);
  const callee = symbol === undefined ? undefined : callees.get(resolveAlias(checker, symbol));
  if (callee === undefined || isDeclarationName(name)) {
    return;
  }

  const call = enclosingCall(name);
  if (call !== undefined) {
    callee.calls.push(call.arguments);
    return;
  }

  callee.escapes ||= !isPlainImportOrExport(name, callee.name);
}

// A default import under another local name, such as `import brush from
// "./paint.ts"`, calls the callee by a name the walk never looks for, so its
// calls cannot be counted and the callee is dropped.
function markRenamedDefault(
  checker: ts.TypeChecker,
  callees: Map<ts.Symbol, Callee>,
  clause: ts.ImportClause,
): void {
  const local = clause.name;
  const symbol = local === undefined ? undefined : checker.getSymbolAtLocation(local);
  const callee = symbol === undefined ? undefined : callees.get(resolveAlias(checker, symbol));
  if (callee !== undefined && callee.name !== local?.text) {
    callee.escapes = true;
  }
}

type ReferenceName = ts.Identifier | ts.PrivateIdentifier | ts.StringLiteral;

// `obj["name"]` reaches a method through a string key. The scan does not
// count calls written that way, so the key is kept as a reference and, being
// no plain call, marks the callee as escaped.
function referenceName(node: ts.Node): ReferenceName | undefined {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
    return node;
  }

  const parent = node.parent;

  return ts.isStringLiteral(node) &&
    ts.isElementAccessExpression(parent) &&
    parent.argumentExpression === node
    ? node
    : undefined;
}

function isDeclarationName(node: ReferenceName): boolean {
  const parent = node.parent;

  return (
    (ts.isFunctionDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isVariableDeclaration(parent)) &&
    parent.name === node
  );
}

function enclosingCall(node: ReferenceName): ts.CallExpression | undefined {
  const parent = node.parent;
  const callee = ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node;
  const call = callee.parent;

  return ts.isCallExpression(call) && call.expression === callee ? call : undefined;
}

// `import { default as paint }` keeps the callee's own name, so its calls stay
// visible, while `{ default as brush }` hides them under another name.
function isPlainImportOrExport(node: ReferenceName, calleeName: string): boolean {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) {
    const local = parent.name.getText();
    const imported = parent.propertyName?.getText() ?? local;

    return imported === local || (imported === "default" && local === calleeName);
  }

  return ts.isExportAssignment(parent) || ts.isImportClause(parent);
}

// A single call site proves nothing about variation, so two are the minimum
// before "always receives" means anything.
function reportCallee(checker: ts.TypeChecker, callee: Callee, findings: FindingsByFile): void {
  if (callee.escapes || callee.calls.length < 2) {
    return;
  }

  callee.params.forEach((param, index) => {
    const shared = ts.isIdentifier(param.name)
      ? sharedConstant(checker, callee.calls, index)
      : undefined;
    if (shared === undefined) {
      return;
    }

    addFinding(
      findings,
      param.name,
      `[agent] parameter ${param.name.getText()} of ${callee.name} receives ${shared} at all ${callee.calls.length} call sites in this program; the choice it encodes is never made`,
    );
  });
}

// An omitted argument or a spread at or before the position leaves the value
// unknown, so either one means the parameter is not fixed.
function sharedConstant(
  checker: ts.TypeChecker,
  calls: (readonly ts.Expression[])[],
  index: number,
): string | undefined {
  const values = new Set<string | undefined>();
  for (const args of calls) {
    const known = args.slice(0, index + 1).every((arg) => !ts.isSpreadElement(arg));
    values.add(known ? constantKey(checker, args[index]) : undefined);
  }

  const [only, ...others] = values;

  return others.length === 0 ? only : undefined;
}

function constantKey(checker: ts.TypeChecker, arg: ts.Expression | undefined): string | undefined {
  if (arg === undefined) {
    return undefined;
  }

  const type = checker.getTypeAtLocation(arg);
  if (type.isUnion() || !(type.flags & unitTypeFlags)) {
    return undefined;
  }

  return checker.typeToString(type);
}

/**
 * What the nearest package.json makes public. With no entry points nothing
 * is public. When none of the entries maps to a source file the surface is
 * unknown, and so it is with a subpath pattern, which names no single file.
 * An entry that maps to nothing beside one that does is ignored.
 */
type Surface =
  | { kind: "none" }
  | { kind: "unknown" }
  | { kind: "known"; symbols: ReadonlySet<ts.Symbol> };

/**
 * Returns a test for whether a callee belongs to its package's public
 * surface. Surfaces are cached per package.json, and the whole test lives
 * for one program scan, so each package is read once per program.
 */
function publicSurfaceTest(
  program: ts.Program,
  checker: ts.TypeChecker,
): (symbol: ts.Symbol) => boolean {
  const exportsOf = moduleExportsCache(checker);
  const surfaces = new Map<string, Surface>();
  const manifests = new Map<string, string | undefined>();

  return (callee) => {
    const symbol = surfaceSymbol(checker, callee);
    const file = symbol?.valueDeclaration?.getSourceFile();
    if (symbol === undefined || file === undefined || !exportsOf(file).has(symbol)) {
      return false;
    }

    const manifest = nearestManifest(manifests, dirname(file.fileName));
    if (manifest === undefined) {
      return false;
    }

    const surface = surfaces.get(manifest) ?? packageSurface(program, exportsOf, manifest);
    surfaces.set(manifest, surface);

    return surface.kind === "unknown" || (surface.kind === "known" && surface.symbols.has(symbol));
  };
}

/**
 * The symbol whose export decides whether a callee is public. A method that
 * is neither private nor #private can be called wherever its class reaches,
 * so its class decides. A private method, or a method on an object literal
 * or an unnamed class, never counts as public.
 */
function surfaceSymbol(checker: ts.TypeChecker, callee: ts.Symbol): ts.Symbol | undefined {
  const declaration = callee.valueDeclaration;
  if (declaration === undefined || !ts.isMethodDeclaration(declaration)) {
    return callee;
  }

  const owner = declaration.parent;
  if (isPrivateMember(declaration) || !ts.isClassDeclaration(owner) || owner.name === undefined) {
    return undefined;
  }

  return checker.getSymbolAtLocation(owner.name);
}

function isPrivateMember(method: ts.MethodDeclaration): boolean {
  const modifiers = ts.getModifiers(method) ?? [];

  return (
    ts.isPrivateIdentifier(method.name) ||
    modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword)
  );
}

// The checker's module exports already follow `export *` and
// `export { x } from`, so resolving each alias gives the declared symbols.
function moduleExportsCache(checker: ts.TypeChecker): (file: ts.SourceFile) => Set<ts.Symbol> {
  const cache = new Map<ts.Symbol, Set<ts.Symbol>>();

  const membersOf = (moduleSymbol: ts.Symbol): Set<ts.Symbol> => {
    const known = cache.get(moduleSymbol);
    if (known !== undefined) {
      return known;
    }

    // Cached before recursing, so a module that re-exports itself ends the walk.
    const symbols = new Set<ts.Symbol>();
    cache.set(moduleSymbol, symbols);
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      const resolved = resolveAlias(checker, symbol);
      symbols.add(resolved);
      // `export * as units from "./units.ts"` exports the module itself, so
      // its exports are reachable too, as `units.toUnit`, at any depth.
      if (resolved.flags & ts.SymbolFlags.ValueModule) {
        membersOf(resolved).forEach((member) => symbols.add(member));
      }
    }

    return symbols;
  };

  return (file) => {
    const moduleSymbol = checker.getSymbolAtLocation(file);

    return moduleSymbol === undefined ? new Set() : membersOf(moduleSymbol);
  };
}

function nearestManifest(cache: Map<string, string | undefined>, dir: string): string | undefined {
  if (cache.has(dir)) {
    return cache.get(dir);
  }

  const candidate = join(dir, "package.json");
  const parent = dirname(dir);
  let found: string | undefined;
  if (existsSync(candidate) && declaresPackage(candidate)) {
    found = candidate;
  } else if (parent !== dir) {
    found = nearestManifest(cache, parent);
  }

  cache.set(dir, found);

  return found;
}

// A package.json holding only a field such as "type" sets the module format
// for its directory and is not a package root, so the walk goes on past it.
// One that does not parse still stops the walk and leaves the surface unknown.
const entryFields = ["exports", "main", "module", "bin"];

function declaresPackage(manifest: string): boolean {
  const fields = readManifest(manifest);
  if (typeof fields !== "object" || fields === null) {
    return true;
  }

  return ["name", ...entryFields].some((field) => field in fields);
}

function packageSurface(
  program: ts.Program,
  exportsOf: (file: ts.SourceFile) => Set<ts.Symbol>,
  manifest: string,
): Surface {
  const entries = entryPaths(readManifest(manifest));
  if (entries === undefined || entries.some((entry) => entry.includes("*"))) {
    return { kind: "unknown" };
  }

  if (entries.length === 0) {
    return { kind: "none" };
  }

  const layouts = buildLayouts(program, manifest);
  const files = entries.flatMap((entry) => {
    const file = entrySourceFile(program, layouts, resolve(dirname(manifest), entry));

    return file === undefined ? [] : [file];
  });
  if (files.length === 0) {
    return { kind: "unknown" };
  }

  return { kind: "known", symbols: new Set(files.flatMap((file) => [...exportsOf(file)])) };
}

// A package.json that does not parse leaves its entry points unknown.
function readManifest(manifest: string): unknown {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
    return parsed;
  } catch {
    return undefined;
  }
}

function entryPaths(manifest: unknown): string[] | undefined {
  if (typeof manifest !== "object" || manifest === null) {
    return undefined;
  }

  const fields = new Map(Object.entries(manifest));

  return entryFields.flatMap((field) => stringLeaves(fields.get(field)));
}

// `exports` nests condition objects and subpath maps to any depth, and `bin`
// can be a string or a map of names, so every string leaf is an entry.
function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (typeof value !== "object" || value === null) {
    return [];
  }

  return Object.values(value).flatMap(stringLeaves);
}

/** The compiler options and input files of one way the package is built. */
interface BuildLayout {
  options: ts.CompilerOptions;
  inputs: readonly string[];
}

/**
 * The program's own tsconfig, then a tsconfig.build.json beside the manifest
 * or that tsconfig. A project often lints with one config and builds with
 * the other, so an entry under the build's outDir only maps through it.
 */
function buildLayouts(program: ts.Program, manifest: string): BuildLayout[] {
  const options = program.getCompilerOptions();
  const configFile = options["configFilePath"];
  const dirs = [
    dirname(manifest),
    ...(typeof configFile === "string" ? [dirname(configFile)] : []),
  ];
  const buildConfigs = [...new Set(dirs.map((dir) => join(dir, "tsconfig.build.json")))];

  return [
    { options, inputs: program.getRootFileNames() },
    ...buildConfigs.filter((config) => existsSync(config)).flatMap(parseBuildConfig),
  ];
}

// A build config TypeScript cannot read adds nothing, and a malformed one
// adds whatever TypeScript recovers from it. The program's own layout
// applies either way.
function parseBuildConfig(config: string): BuildLayout[] {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, undefined, host);

  return parsed === undefined ? [] : [{ options: parsed.options, inputs: parsed.fileNames }];
}

function entrySourceFile(
  program: ts.Program,
  layouts: readonly BuildLayout[],
  entry: string,
): ts.SourceFile | undefined {
  const direct = program.getSourceFile(entry);
  if (direct !== undefined && !direct.isDeclarationFile) {
    return direct;
  }

  return layouts
    .flatMap((layout) => builtToSource(layout, entry))
    .map((source) => program.getSourceFile(source))
    .find((file) => file !== undefined);
}

const builtExtensions: readonly (readonly [string, readonly string[]])[] = [
  [".d.ts", [".ts", ".tsx"]],
  [".d.mts", [".mts"]],
  [".d.cts", [".cts"]],
  [".js", [".ts", ".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
];

// Lists the source files an entry under outDir could have been built from,
// most likely first. The caller keeps the first one the program holds.
function builtToSource(layout: BuildLayout, entry: string): string[] {
  const outDir = layout.options.outDir;
  if (outDir === undefined) {
    return [];
  }

  const fromOutDir = relative(outDir, entry);
  const swap = builtExtensions.find(([built]) => fromOutDir.endsWith(built));
  if (fromOutDir.startsWith("..") || isAbsolute(fromOutDir) || swap === undefined) {
    return [];
  }

  const [built, sources] = swap;
  const stem = fromOutDir.slice(0, -built.length);

  return rootDirs(layout).flatMap((root) => sources.map((source) => join(root, stem + source)));
}

// An unset rootDir defaults to the tsconfig's directory in TypeScript 6 and
// to the common directory of the input files before it, so both are tried.
function rootDirs({ options, inputs: allInputs }: BuildLayout): string[] {
  if (options.rootDir !== undefined) {
    return [options.rootDir];
  }

  const configFile = options["configFilePath"];
  const inputs = allInputs.filter((file) => !file.endsWith(".d.ts"));
  const fromConfig = typeof configFile === "string" ? [dirname(configFile)] : [];

  return [...fromConfig, commonAncestor(inputs)];
}
