import { agentStubBody } from "../src/rules/stubbody.ts";
import { runRuleTests } from "./rule-tester.ts";

runRuleTests("agentstubbody", agentStubBody, {
  valid: [
    {
      name: "empty body without a doc is an intentional no-op",
      code: "export function onClose(): void {}",
    },
    {
      name: "a comment inside an empty body marks it empty on purpose",
      code: "class Parser {\n  /** Subclasses override this hook. */\n  parseType(): void {\n    /* no-op */\n  }\n}",
    },
    {
      name: "a tool directive above the function is not a doc",
      code: "// oxlint-disable-next-line no-empty-function\nexport function onClose(): void {}",
    },
    {
      name: "a doc separated by a blank line is not attached",
      code: "/** Saves the record. */\n\nexport function save(): void {}",
    },
    {
      name: "empty constructor that only declares parameter properties",
      code: "class Repo {\n  /** Holds the connection. */\n  constructor(private readonly url: string) {}\n}",
    },
    {
      name: "abstract method has no body",
      code: "abstract class Shape {\n  /** Computes the area. */\n  abstract area(): number;\n}",
    },
    {
      name: "overload signatures with a working implementation",
      code: [
        "/** Parses a value. */",
        "export function parse(input: string): number;",
        "export function parse(input: number): number;",
        "export function parse(input: string | number): number {",
        "  return Number(input) * 2;",
        "}",
      ].join("\n"),
    },
    {
      name: "method overloads inside a class",
      code: [
        "class Codec {",
        "  /** Encodes a value. */",
        "  encode(input: string): string;",
        "  encode(input: number): string;",
        "  encode(input: string | number): string {",
        "    return String(input).toUpperCase();",
        "  }",
        "}",
      ].join("\n"),
    },
    {
      name: "interface members are signatures, not bodies",
      code: "interface Store {\n  /** Loads a record. */\n  load(id: string): string;\n}",
    },
    {
      name: "declaration file functions have no bodies",
      code: "/** Loads a record. */\nexport declare function load(id: string): string;",
      filename: "file.d.ts",
    },
    {
      name: "test files hold doubles that are stubs on purpose",
      code: "/** Loads a record. */\nexport function load(id: string): string {\n  return 'fixed';\n}",
      filename: "file.test.ts",
    },
    {
      name: "a throw that does not announce a stub is the body's work",
      code: "/** Fails on an impossible value. */\nexport function assertNever(value: never): never {\n  throw new Error(`unexpected ${String(value)}`);\n}",
    },
    {
      name: "a computed return is real work",
      code: "/** Doubles the input. */\nexport function double(n: number): number {\n  return n * 2;\n}",
    },
    {
      name: "a body with more than one statement is doing work",
      code: "/** Returns null, then logs. */\nexport function noop(): null {\n  return null;\n  console.log('noop');\n}",
    },
    {
      name: "error result with no params and no doc is left alone",
      code: "export function check(): Error | undefined {\n  return undefined;\n}",
    },
    {
      name: "canned return without a doc and without an error result",
      code: "export function zero(): number {\n  return 0;\n}",
    },
    {
      name: "a thrown string that does not announce a stub is the body's work",
      code: "export function fail(): never {\n  throw 'bad input';\n}",
    },
  ],
  invalid: [
    {
      name: "empty function body under a doc",
      code: "/** Saves the record to disk. */\nexport function save(): void {}",
      errors: [
        {
          message:
            "[agent] function save has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 2,
          column: 17,
        },
      ],
    },
    {
      name: "empty method body under a line comment",
      code: "class Repo {\n  // Flushes pending writes.\n  flush(): void {}\n}",
      errors: [
        {
          message:
            "[agent] method flush has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 3,
          column: 3,
        },
      ],
    },
    {
      name: "empty arrow function assigned to a const",
      code: "/** Sends the event. */\nexport const send = (): void => {};",
      errors: [
        {
          message:
            "[agent] function send has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 2,
          column: 14,
        },
      ],
    },
    {
      name: "doc above a directive above the function still counts",
      code: "/** Sends the event. */\n// oxlint-disable-next-line no-empty-function\nexport function send(): void {}",
      errors: [
        {
          message:
            "[agent] function send has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 3,
          column: 17,
        },
      ],
    },
    {
      name: "not implemented throw",
      code: "export function load(id: string): string {\n  throw new Error('not implemented');\n}",
      errors: [
        {
          message:
            '[agent] function load is a stub ("not implemented"): wire up a real implementation before use',
          line: 1,
          column: 17,
        },
      ],
    },
    {
      name: "TODO message on a TypeError",
      code: "class Repo {\n  load(): string {\n    throw new TypeError(`TODO: wire up storage`);\n  }\n}",
      errors: [
        {
          message:
            '[agent] method load is a stub ("TODO: wire up storage"): wire up a real implementation before use',
          line: 2,
          column: 3,
        },
      ],
    },
    {
      name: "custom error class named for the stub",
      code: "class NotImplementedError extends Error {}\nexport function load(): string {\n  throw new NotImplementedError();\n}",
      errors: [
        {
          message:
            '[agent] function load is a stub ("NotImplementedError"): wire up a real implementation before use',
          line: 2,
          column: 17,
        },
      ],
    },
    {
      name: "returned not implemented error",
      code: "export function validate(input: string): Error | undefined {\n  return new Error('unimplemented');\n}",
      errors: [
        {
          message:
            '[agent] function validate is a stub ("unimplemented"): wire up a real implementation before use',
          line: 1,
          column: 17,
        },
      ],
    },
    {
      name: "abstract-looking base method that throws a stub",
      code: "abstract class Shape {\n  area(): number {\n    throw new Error('stub');\n  }\n}",
      errors: [
        {
          message:
            '[agent] method area is a stub ("stub"): wire up a real implementation before use',
          line: 2,
          column: 3,
        },
      ],
    },
    {
      name: "error result with a param but nothing done",
      code: "export function validate(input: string): Error | undefined {\n  return undefined;\n}",
      errors: [
        {
          message:
            "[agent] function validate returns without doing the work its signature implies: a one-line function that can fail but never acts is usually an unfinished stub",
          line: 1,
          column: 17,
        },
      ],
    },
    {
      name: "async error result under a doc",
      code: "/** Checks the schema. */\nexport async function check(): Promise<Error | null> {\n  return null;\n}",
      errors: [
        {
          message:
            "[agent] function check returns without doing the work its signature implies: a one-line function that can fail but never acts is usually an unfinished stub",
          line: 2,
          column: 23,
        },
      ],
    },
    {
      name: "canned literal under a doc",
      code: "/** Counts the open sessions. */\nexport function openSessions(): number {\n  return 0;\n}",
      errors: [
        {
          message:
            "[agent] function openSessions returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 2,
          column: 17,
        },
      ],
    },
    {
      name: "double assertion around null is the classic stub",
      code: "interface User { id: string }\n/** Loads the user. */\nexport function loadUser(): User {\n  return null as unknown as User;\n}",
      errors: [
        {
          message:
            "[agent] function loadUser returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 3,
          column: 17,
        },
      ],
    },
    {
      name: "arrow expression body returning an empty array",
      code: "/** Lists the active jobs. */\nexport const activeJobs = (): string[] => [];",
      errors: [
        {
          message:
            "[agent] function activeJobs returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 2,
          column: 14,
        },
      ],
    },
    {
      name: "private method returning an empty object",
      code: "class Cache {\n  /** Builds the index. */\n  #index(): Record<string, number> {\n    return {};\n  }\n}",
      errors: [
        {
          message:
            "[agent] method #index returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 3,
          column: 3,
        },
      ],
    },
    {
      name: "anonymous default export",
      code: "/** Handles the request. */\nexport default function (): void {}",
      errors: [
        {
          message:
            "[agent] function default has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 2,
          column: 16,
        },
      ],
    },
    {
      name: "empty object-literal method under a doc",
      code: "export const repo = {\n  /** Saves the record. */\n  save(): void {},\n};",
      errors: [
        {
          message:
            "[agent] method save has an empty body but its doc describes behavior: implement it or drop the claim",
          line: 3,
          column: 3,
        },
      ],
    },
    {
      name: "function-valued object-literal property under a doc",
      code: "export const repo = {\n  /** Counts the records. */\n  count: (): number => 0,\n};",
      errors: [
        {
          message:
            "[agent] method count returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 3,
          column: 3,
        },
      ],
    },
    {
      name: "a bare string throw that announces a stub",
      code: "export function load(id: string): string {\n  throw 'not implemented';\n}",
      errors: [
        {
          message:
            '[agent] function load is a stub ("not implemented"): wire up a real implementation before use',
          line: 1,
          column: 17,
        },
      ],
    },
    {
      name: "angle-bracket assertions around null",
      code: "interface User { id: string }\n/** Loads the user. */\nexport function loadUser(): User {\n  return <User>(<unknown>null);\n}",
      errors: [
        {
          message:
            "[agent] function loadUser returns a canned value; verify it does what its doc claims rather than standing in as a stub",
          line: 3,
          column: 17,
        },
      ],
    },
  ],
});
