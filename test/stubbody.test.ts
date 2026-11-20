import { agentStubBody } from "../src/rules/stubbody.ts";
import { typedRuleTester } from "./rule-tester.ts";

typedRuleTester().run("agentstubbody", agentStubBody, {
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
      errors: [{ messageId: "emptyBody", data: { kind: "function", name: "save" }, line: 2 }],
    },
    {
      name: "empty method body under a line comment",
      code: "class Repo {\n  // Flushes pending writes.\n  flush(): void {}\n}",
      errors: [{ messageId: "emptyBody", data: { kind: "method", name: "flush" }, line: 3 }],
    },
    {
      name: "empty arrow function assigned to a const",
      code: "/** Sends the event. */\nexport const send = (): void => {};",
      errors: [{ messageId: "emptyBody", data: { kind: "function", name: "send" } }],
    },
    {
      name: "doc above a directive above the function still counts",
      code: "/** Sends the event. */\n// oxlint-disable-next-line no-empty-function\nexport function send(): void {}",
      errors: [{ messageId: "emptyBody" }],
    },
    {
      name: "not implemented throw",
      code: "export function load(id: string): string {\n  throw new Error('not implemented');\n}",
      errors: [
        {
          messageId: "stub",
          data: { kind: "function", name: "load", text: '"not implemented"' },
        },
      ],
    },
    {
      name: "TODO message on a TypeError",
      code: "class Repo {\n  load(): string {\n    throw new TypeError(`TODO: wire up storage`);\n  }\n}",
      errors: [
        {
          messageId: "stub",
          data: { kind: "method", name: "load", text: '"TODO: wire up storage"' },
        },
      ],
    },
    {
      name: "custom error class named for the stub",
      code: "class NotImplementedError extends Error {}\nexport function load(): string {\n  throw new NotImplementedError();\n}",
      errors: [
        {
          messageId: "stub",
          data: { kind: "function", name: "load", text: '"NotImplementedError"' },
        },
      ],
    },
    {
      name: "returned not implemented error",
      code: "export function validate(input: string): Error | undefined {\n  return new Error('unimplemented');\n}",
      errors: [{ messageId: "stub" }],
    },
    {
      name: "abstract-looking base method that throws a stub",
      code: "abstract class Shape {\n  area(): number {\n    throw new Error('stub');\n  }\n}",
      errors: [{ messageId: "stub", data: { kind: "method", name: "area", text: '"stub"' } }],
    },
    {
      name: "error result with a param but nothing done",
      code: "export function validate(input: string): Error | undefined {\n  return undefined;\n}",
      errors: [{ messageId: "cannotFail", data: { kind: "function", name: "validate" } }],
    },
    {
      name: "async error result under a doc",
      code: "/** Checks the schema. */\nexport async function check(): Promise<Error | null> {\n  return null;\n}",
      errors: [{ messageId: "cannotFail" }],
    },
    {
      name: "canned literal under a doc",
      code: "/** Counts the open sessions. */\nexport function openSessions(): number {\n  return 0;\n}",
      errors: [{ messageId: "canned", data: { kind: "function", name: "openSessions" } }],
    },
    {
      name: "double assertion around null is the classic stub",
      code: "interface User { id: string }\n/** Loads the user. */\nexport function loadUser(): User {\n  return null as unknown as User;\n}",
      errors: [{ messageId: "canned" }],
    },
    {
      name: "arrow expression body returning an empty array",
      code: "/** Lists the active jobs. */\nexport const activeJobs = (): string[] => [];",
      errors: [{ messageId: "canned", data: { kind: "function", name: "activeJobs" } }],
    },
    {
      name: "private method returning an empty object",
      code: "class Cache {\n  /** Builds the index. */\n  #index(): Record<string, number> {\n    return {};\n  }\n}",
      errors: [{ messageId: "canned", data: { kind: "method", name: "#index" } }],
    },
    {
      name: "anonymous default export",
      code: "/** Handles the request. */\nexport default function (): void {}",
      errors: [{ messageId: "emptyBody", data: { kind: "function", name: "default" } }],
    },
    {
      name: "empty object-literal method under a doc",
      code: "export const repo = {\n  /** Saves the record. */\n  save(): void {},\n};",
      errors: [{ messageId: "emptyBody", data: { kind: "method", name: "save" } }],
    },
    {
      name: "function-valued object-literal property under a doc",
      code: "export const repo = {\n  /** Counts the records. */\n  count: (): number => 0,\n};",
      errors: [{ messageId: "canned", data: { kind: "method", name: "count" } }],
    },
    {
      name: "a bare string throw that announces a stub",
      code: "export function load(id: string): string {\n  throw 'not implemented';\n}",
      errors: [
        { messageId: "stub", data: { kind: "function", name: "load", text: '"not implemented"' } },
      ],
    },
    {
      name: "angle-bracket assertions around null",
      code: "interface User { id: string }\n/** Loads the user. */\nexport function loadUser(): User {\n  return <User>(<unknown>null);\n}",
      errors: [{ messageId: "canned" }],
    },
  ],
});
