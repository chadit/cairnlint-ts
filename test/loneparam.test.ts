import { agentLoneParam } from "../src/rules/loneparam.ts";
import { fixtureSource, runRuleTests } from "./rule-tester.ts";

const render =
  "function render(template: string, strict: boolean): string {\n  return strict ? template.trim() : template;\n}\n";

runRuleTests("agentloneparam", agentLoneParam, {
  valid: [
    {
      name: "a single call site proves nothing about variation",
      code: `${render}export const page = render("a", true);`,
    },
    {
      name: "the value varies across call sites",
      code: `${render}export const page = render("a", true);\nexport const loose = render("b", false);`,
    },
    {
      name: "a variable argument is not a constant",
      code: `${render}let mode = true;\nmode = Math.random() > 0.5;\nexport const page = render("a", mode);\nexport const footer = render("b", mode);`,
    },
    {
      name: "a callee passed as a value could be called with anything",
      code: `${render}export const page = render("a", true);\nexport const footer = render("b", true);\nexport const handlers = [render];`,
    },
    {
      name: "a function whose only parameter is a rest parameter has nothing to report",
      code: "function sum(...values: number[]): number {\n  return values.length;\n}\nexport const a = sum(1, 2);\nexport const b = sum(1, 2);",
    },
    {
      name: "an omitted optional argument leaves the value unknown",
      code: "function pad(text: string, width?: number): string {\n  return text.padStart(width ?? 2);\n}\nexport const a = pad('x');\nexport const b = pad('y');",
    },
    {
      name: "a spread argument hides the position",
      code: `${render}const pre: [string] = ["a"];\nexport const page = render(...pre, true);\nexport const footer = render("b", true);`,
    },
    {
      name: "a method that implements an interface is also called through it",
      code: "interface Sink { write(line: string, flush: boolean): void }\nclass Console implements Sink {\n  write(line: string, flush: boolean): void {\n    console.log(line, flush);\n  }\n}\nconst sink = new Console();\nsink.write('a', true);\nsink.write('b', true);",
    },
    {
      name: "a test file call that passes another value counts",
      ...fixtureSource("src/tax.ts"),
    },
    {
      name: "a renamed import hides calls under another name",
      ...fixtureSource("src/scale.ts"),
    },
    {
      name: "a callee declared in a test file is a test helper",
      code: `${render}export const page = render("a", true);\nexport const footer = render("b", true);`,
      filename: "file.test.ts",
    },
    {
      name: "an overloaded function maps arguments through its signatures",
      code: "function pick(key: string, strict: boolean): string;\nfunction pick(key: number, strict: boolean): string;\nfunction pick(key: string | number, strict: boolean): string {\n  return strict ? String(key) : '';\n}\nexport const a = pick('a', true);\nexport const b = pick(1, true);",
    },
    {
      name: "a destructured parameter has no name to report",
      code: "function measure({ length }: string, scale: number): number {\n  return length * scale;\n}\nexport const a = measure('ab', 1);\nexport const b = measure('ab', 2);",
    },
    {
      name: "a call through a string key hides its arguments",
      code: "class K {\n  m(a: string, b: boolean): string {\n    return b ? a : '';\n  }\n}\nconst k = new K();\nk.m('x', true);\nk.m('y', true);\nk['m']('z', false);",
    },
    {
      name: "a function an entry point exports is not reported",
      ...fixtureSource("surface/entry/src/index.ts"),
    },
    {
      name: "a function re-exported from an entry point is not reported",
      ...fixtureSource("surface/entry/src/pad.ts"),
    },
    {
      name: "an entry naming built output maps back to its source",
      ...fixtureSource("surface/built/src/index.ts"),
    },
    {
      name: "entries that map to no source file skip every exported function",
      ...fixtureSource("surface/unmappable/src/tool.ts"),
    },
    {
      name: "a default import under another local name hides its calls",
      ...fixtureSource("src/paint.ts"),
    },
    {
      name: "a default export renamed through an import specifier hides its calls",
      ...fixtureSource("src/tint.ts"),
    },
    {
      name: "a default export called as a namespace's default is counted",
      ...fixtureSource("src/glaze.ts"),
    },
    {
      name: "a default export renamed by a barrel hides its calls",
      ...fixtureSource("src/stain.ts"),
    },
    {
      name: "a function in a namespace an entry point re-exports is not reported",
      ...fixtureSource("surface/entry/src/units.ts"),
    },
    {
      name: "an entry built from a .tsx source maps back to it",
      ...fixtureSource("surface/tsx/src/widgets.tsx"),
    },
    {
      name: "a package.json that only sets the module type does not hide the package root",
      ...fixtureSource("surface/nested-type/src/index.ts"),
    },
    {
      name: "a subpath pattern leaves the surface unknown",
      ...fixtureSource("surface/pattern/src/extra.ts"),
    },
    {
      name: "a package.json that does not parse leaves the surface unknown",
      ...fixtureSource("surface/broken/src/tool.ts"),
    },
    {
      name: "a function in a namespace nested two deep under an entry point is not reported",
      ...fixtureSource("surface/entry/src/gauges.ts"),
    },
    {
      name: "a manifest with only a module field declares a package and its entry point",
      ...fixtureSource("surface/module-entry/src/index.ts"),
    },
  ],
  invalid: [
    {
      name: "the same boolean at every call site",
      code: `${render}export const page = render("a", true);\nexport const footer = render("b", true);`,
      errors: [
        {
          message:
            "[agent] parameter strict of render receives true at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 35,
        },
      ],
    },
    {
      name: "a const identifier and a literal with the same value",
      code: "const RETRIES = 3;\nfunction fetchAll(url: string, retries: number): string {\n  return url.repeat(retries);\n}\nexport const a = fetchAll('x', RETRIES);\nexport const b = fetchAll('y', 3);",
      errors: [
        {
          message:
            "[agent] parameter retries of fetchAll receives 3 at all 2 call sites in this program; the choice it encodes is never made",
          line: 2,
          column: 32,
        },
      ],
    },
    {
      name: "an enum member",
      code: "enum Level { Low, High }\nfunction log(text: string, level: Level): string {\n  return text + level;\n}\nexport const a = log('x', Level.High);\nexport const b = log('y', Level.High);",
      errors: [
        {
          message:
            "[agent] parameter level of log receives Level.High at all 2 call sites in this program; the choice it encodes is never made",
          line: 2,
          column: 28,
        },
      ],
    },
    {
      name: "null at every call site of a method called through this",
      code: "class Report {\n  run(): string {\n    return this.line('a', null) + this.line('b', null);\n  }\n  private line(text: string, suffix: string | null): string {\n    return text + (suffix ?? '');\n  }\n}",
      errors: [
        {
          message:
            "[agent] parameter suffix of line receives null at all 2 call sites in this program; the choice it encodes is never made",
          line: 5,
          column: 30,
        },
      ],
    },
    {
      name: "an arrow function assigned to a const",
      code: "const greet = (name: string, polite: boolean): string => (polite ? `Dear ${name}` : name);\nexport const a = greet('x', false);\nexport const b = greet('y', false);",
      errors: [
        {
          message:
            "[agent] parameter polite of greet receives false at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 30,
        },
      ],
    },
    {
      name: "call sites spread across files",
      ...fixtureSource("src/format.ts"),
      errors: [
        {
          message:
            '[agent] parameter currency of format receives "USD" at all 2 call sites in this program; the choice it encodes is never made',
          line: 1,
          column: 40,
        },
      ],
    },
    {
      name: "a this parameter is not a positional argument",
      code: "class Report {\n  run(): string {\n    return this.line('a', true) + this.line('b', true);\n  }\n  private line(this: Report, text: string, trim: boolean): string {\n    return trim ? text.trim() : text;\n  }\n}",
      errors: [
        {
          message:
            "[agent] parameter trim of line receives true at all 2 call sites in this program; the choice it encodes is never made",
          line: 5,
          column: 44,
        },
      ],
    },
    {
      name: "calls through a default import count",
      ...fixtureSource("src/draw.ts"),
      errors: [
        {
          message:
            "[agent] parameter filled of draw receives true at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 45,
        },
      ],
    },
    {
      name: "an exported function in an internal module is still reported",
      ...fixtureSource("surface/entry/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "an internal export stays reported when the entry names built output",
      ...fixtureSource("surface/built/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "private and #private methods of a public class are still reported, its public methods are not",
      ...fixtureSource("surface/entry/src/session.ts"),
      errors: [
        {
          message:
            "[agent] parameter level of log receives 2 at all 2 call sites in this program; the choice it encodes is never made",
          line: 10,
          column: 29,
        },
        {
          message:
            '[agent] parameter prefix of #stamp receives "@" at all 2 call sites in this program; the choice it encodes is never made',
          line: 14,
          column: 24,
        },
      ],
    },
    {
      name: "a method of an exported class in an internal module is still reported",
      ...fixtureSource("surface/entry/src/registry.ts"),
      errors: [
        {
          message:
            "[agent] parameter strict of add receives true at all 2 call sites in this program; the choice it encodes is never made",
          line: 2,
          column: 20,
        },
      ],
    },
    {
      name: "an unset rootDir maps built output through the input files' common directory",
      ...fixtureSource("surface/built-ts5/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "a default import that keeps the function's own name is counted",
      ...fixtureSource("src/hue.ts"),
      errors: [
        {
          message:
            "[agent] parameter warm of hue receives true at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 44,
        },
      ],
    },
    {
      name: "an unset rootDir maps built output through the tsconfig directory",
      ...fixtureSource("surface/built-ts6/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "a tsconfig.build.json maps built output when the lint tsconfig cannot",
      ...fixtureSource("surface/build-config/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "a tsconfig.build.json beside the lint tsconfig maps built output",
      ...fixtureSource("surface/build-config-beside-tsconfig/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "a tsconfig.build.json beside the manifest maps built output",
      ...fixtureSource("surface/build-config-beside-manifest/src/internal.ts"),
      errors: [
        {
          message:
            "[agent] parameter max of clamp receives 10 at all 2 call sites in this program; the choice it encodes is never made",
          line: 1,
          column: 38,
        },
      ],
    },
    {
      name: "a parameter before a rest parameter is reported, the rest parameter is not",
      code: "function join(sep: string, ...parts: string[]): string {\n  return parts.join(sep);\n}\nexport const a = join(',', 'x', 'y');\nexport const b = join(',', 'x', 'y');",
      errors: [
        {
          message:
            '[agent] parameter sep of join receives "," at all 2 call sites in this program; the choice it encodes is never made',
          line: 1,
          column: 15,
        },
      ],
    },
  ],
});
