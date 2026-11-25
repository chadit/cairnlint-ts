import { agentPassthrough } from "../src/rules/passthrough.ts";
import { fixtureSource, runRuleTests } from "./rule-tester.ts";

const store =
  "interface Store { load(id: string): string; save(id: string, body: string): void }\n";

const broker =
  "interface Broker {\n  close(): void;\n}\nclass Inner {\n  stop(): void {\n    console.log('stop');\n  }\n}\n";

runRuleTests("agentpassthrough", agentPassthrough, {
  valid: [
    {
      name: "an argument reshaped on the way through is work",
      code: `${store}class Cache {\n  constructor(private inner: Store) {}\n  load(id: string): string {\n    return this.inner.load(id.trim());\n  }\n}`,
    },
    {
      name: "arguments passed in a different order",
      code: `${store}class Swap {\n  constructor(private inner: Store) {}\n  save(body: string, id: string): void {\n    this.inner.save(id, body);\n  }\n}`,
    },
    {
      name: "a destructured parameter cannot be forwarded by name",
      code: `${store}class Unpack {\n  constructor(private inner: Store) {}\n  load({ id }: { id: string }): string {\n    return this.inner.load(id);\n  }\n}`,
    },
    {
      name: "a second statement is behavior",
      code: `${store}class Logged {\n  constructor(private inner: Store) {}\n  load(id: string): string {\n    console.log(id);\n    return this.inner.load(id);\n  }\n}`,
    },
    {
      name: "a call to a plain function is not a forward to another object",
      code: "function helper(id: string): string { return id; }\nclass Local {\n  load(id: string): string {\n    return helper(id);\n  }\n}",
    },
    {
      name: "a decorated method carries behavior the body does not show",
      code: [
        store,
        "function Get(path: string) { return (target: unknown, context: ClassMethodDecoratorContext) => { void path; void target; void context; }; }",
        "class Controller {",
        "  constructor(private service: Store) {}",
        "  @Get('/items')",
        "  load(id: string): string {",
        "    return this.service.load(id);",
        "  }",
        "}",
      ].join("\n"),
    },
    {
      name: "accessors and constructors are not forwards",
      code: "interface Sized { size(): number }\nclass View {\n  constructor(private inner: Sized) {}\n  get size(): number {\n    return this.inner.size();\n  }\n}",
    },
    {
      name: "test files are skipped",
      code: `${store}class Fake {\n  constructor(private inner: Store) {}\n  load(id: string): string {\n    return this.inner.load(id);\n  }\n}`,
      filename: "file.test.ts",
    },
    {
      name: "a static function-valued field is not an instance method",
      code: `${store}class Registry {\n  static store: Store;\n  static load = (id: string): string => Registry.store.load(id);\n}`,
    },
    {
      name: "a method an implemented interface declares is not a forward",
      code: `${broker}export class Conn implements Broker {\n  constructor(private readonly inner: Inner, private readonly name: string) {}\n  close(): void {\n    this.inner.stop();\n  }\n  label(): string {\n    return this.name + "!";\n  }\n}`,
    },
    {
      name: "a method a project interface declares is not a forward when the class matches it by shape",
      code: `${broker}export class Conn {\n  constructor(private readonly inner: Inner, private readonly name: string) {}\n  close(): void {\n    this.inner.stop();\n  }\n  label(): string {\n    return this.name + "!";\n  }\n}\nexport function shutdown(b: Broker): void {\n  b.close();\n}`,
    },
    {
      name: "interface-required methods do not make a one-field class a wrapper",
      code: "interface Broker {\n  close(): void;\n  flush(): void;\n}\nclass Inner {\n  stop(): void {\n    console.log('stop');\n  }\n  drain(): void {\n    console.log('drain');\n  }\n}\nexport class Conn implements Broker {\n  constructor(private readonly inner: Inner) {}\n  close(): void {\n    this.inner.stop();\n  }\n  flush(): void {\n    this.inner.drain();\n  }\n}\nexport class ShapeConn {\n  constructor(private readonly inner: Inner) {}\n  close(): void {\n    this.inner.stop();\n  }\n  flush(): void {\n    this.inner.drain();\n  }\n}",
    },
    {
      name: "an interface declared in another project file clears a named and a shape-only implementer",
      ...fixtureSource("src/broker-conn.ts"),
    },
    {
      name: "a method that implements an abstract member is not a forward",
      code: "abstract class Job {\n  abstract run(task: string): void;\n}\nclass Runner {\n  exec(task: string): void {\n    console.log(task.toUpperCase());\n  }\n}\nexport class Retry extends Job {\n  constructor(private readonly runner: Runner, private readonly limit: number) {\n    super();\n  }\n  run(task: string): void {\n    this.runner.exec(task);\n  }\n  max(): number {\n    return this.limit + 1;\n  }\n}",
    },
  ],
  invalid: [
    {
      name: "one forwarding method on a class that also does work",
      code: `${store}class Service {\n  constructor(private inner: Store) {}\n  load(id: string): string {\n    return this.inner.load(id);\n  }\n  count(): number {\n    return 3 + 4;\n  }\n}`,
      errors: [
        {
          message:
            "[agent] method Service.load only forwards its arguments to this.inner.load and adds no behavior of its own",
          line: 4,
          column: 3,
        },
      ],
    },
    {
      name: "a one-field wrapper whose every method forwards",
      code: `${store}class Wrapper {\n  constructor(private readonly inner: Store) {}\n  load(id: string): string {\n    return this.inner.load(id);\n  }\n  save(id: string, body: string): void {\n    this.inner.save(id, body);\n  }\n}`,
      errors: [
        {
          message:
            "[agent] class Wrapper wraps one field and every one of its 2 methods forwards; callers can hold the wrapped value directly",
          line: 2,
          column: 7,
        },
      ],
    },
    {
      name: "a wrapper holding its field as a declared property",
      code: `${store}class Holder {\n  inner: Store;\n  constructor(inner: Store) { this.inner = inner; }\n  load(id: string): string {\n    return this.inner.load(id);\n  }\n}`,
      errors: [
        {
          message:
            "[agent] class Holder wraps one field and its only method forwards; callers can hold the wrapped value directly",
          line: 2,
          column: 7,
        },
      ],
    },
    {
      name: "a class with two fields gets per-method findings instead",
      code: `${store}class Pair {\n  constructor(private a: Store, private b: Store) {}\n  load(id: string): string {\n    return this.a.load(id);\n  }\n  save(id: string, body: string): void {\n    this.b.save(id, body);\n  }\n}`,
      errors: [
        {
          message:
            "[agent] method Pair.load only forwards its arguments to this.a.load and adds no behavior of its own",
          line: 4,
          column: 3,
        },
        {
          message:
            "[agent] method Pair.save only forwards its arguments to this.b.save and adds no behavior of its own",
          line: 7,
          column: 3,
        },
      ],
    },
    {
      name: "an awaited forward is still one call",
      code: "interface Api { fetch(url: string): Promise<string> }\nclass Client {\n  constructor(private api: Api, private retries: number) {}\n  async fetch(url: string): Promise<string> {\n    return await this.api.fetch(url);\n  }\n}",
      errors: [
        {
          message:
            "[agent] method Client.fetch only forwards its arguments to this.api.fetch and adds no behavior of its own",
          line: 4,
          column: 9,
        },
      ],
    },
    {
      name: "a rest parameter forwarded as a spread",
      code: "interface Log { write(...parts: string[]): void }\nclass Logger {\n  constructor(private log: Log, private level: number) {}\n  write(...parts: string[]): void {\n    this.log.write(...parts);\n  }\n}",
      errors: [
        {
          message:
            "[agent] method Logger.write only forwards its arguments to this.log.write and adds no behavior of its own",
          line: 4,
          column: 3,
        },
      ],
    },
    {
      name: "an arrow-function field that forwards",
      code: `${store}class Bound {\n  constructor(private inner: Store, private name: string) {}\n  load = (id: string): string => this.inner.load(id);\n}`,
      errors: [
        {
          message:
            "[agent] method Bound.load only forwards its arguments to this.inner.load and adds no behavior of its own",
          line: 4,
          column: 3,
        },
      ],
    },
    {
      name: "an override that only calls super",
      code: "class Base { run(task: string): void { console.log(task.toUpperCase()); } }\nclass Child extends Base {\n  private count = 0;\n  override run(task: string): void {\n    super.run(task);\n  }\n  tally(): number { return this.count + 1; }\n}",
      errors: [
        {
          message:
            "[agent] method Child.run only forwards its arguments to super.run and adds no behavior of its own",
          line: 4,
          column: 12,
        },
      ],
    },
    {
      name: "a static field does not count as wrapped state",
      code: `${store}class Wrapper {\n  static instances = 0;\n  constructor(private readonly inner: Store) {}\n  load(id: string): string {\n    return this.inner.load(id);\n  }\n}`,
      errors: [
        {
          message:
            "[agent] class Wrapper wraps one field and its only method forwards; callers can hold the wrapped value directly",
          line: 2,
          column: 7,
        },
      ],
    },
    {
      name: "a this parameter is a type annotation, not a forwarded argument",
      code: `${store}class Typed {\n  constructor(private inner: Store, private label: string) {}\n  load(this: Typed, id: string): string {\n    return this.inner.load(id);\n  }\n}`,
      errors: [
        {
          message:
            "[agent] method Typed.load only forwards its arguments to this.inner.load and adds no behavior of its own",
          line: 4,
          column: 3,
        },
      ],
    },
    {
      name: "a forwarder stays a forward when its target satisfies the same interface",
      code: "interface Broker {\n  close(): void;\n}\nclass Inner implements Broker {\n  close(): void {\n    console.log('stop');\n  }\n}\nexport class Conn implements Broker {\n  constructor(private readonly inner: Inner) {}\n  close(): void {\n    this.inner.close();\n  }\n}",
      errors: [
        {
          message:
            "[agent] class Conn wraps one field and its only method forwards; callers can hold the wrapped value directly",
          line: 9,
          column: 14,
        },
      ],
    },
    {
      name: "a forwarder in a class that satisfies no interface is still reported",
      code: "class Inner {\n  stop(): void {\n    console.log('stop');\n  }\n}\nexport class Conn {\n  constructor(private readonly inner: Inner, private readonly name: string) {}\n  close(): void {\n    this.inner.stop();\n  }\n  label(): string {\n    return this.name + '!';\n  }\n}",
      errors: [
        {
          message:
            "[agent] method Conn.close only forwards its arguments to this.inner.stop and adds no behavior of its own",
          line: 8,
          column: 3,
        },
      ],
    },
    {
      name: "a forwarder whose name no satisfied interface declares is still reported",
      code: `${broker}export class Conn implements Broker {\n  constructor(private readonly inner: Inner, private readonly name: string) {}\n  close(): void {\n    this.inner.stop();\n  }\n  halt(): void {\n    this.inner.stop();\n  }\n  label(): string {\n    return this.name + "!";\n  }\n}`,
      errors: [
        {
          message:
            "[agent] method Conn.halt only forwards its arguments to this.inner.stop and adds no behavior of its own",
          line: 14,
          column: 3,
        },
      ],
    },
    {
      name: "an interface declared only in a test file does not exempt production code",
      ...fixtureSource("src/closer.ts"),
      errors: [
        {
          message:
            "[agent] method Closer.shut only forwards its arguments to this.inner.stop and adds no behavior of its own",
          line: 13,
          column: 3,
        },
      ],
    },
    {
      name: "an interface that declares the method only as optional does not require it",
      code: "interface Hooks {\n  close?(): void;\n}\nclass Inner {\n  stop(): void {\n    console.log('stop');\n  }\n}\nexport class Conn {\n  constructor(private readonly inner: Inner) {}\n  close(): void {\n    this.inner.stop();\n  }\n}\nexport const hooks: Hooks = {};",
      errors: [
        {
          message:
            "[agent] class Conn wraps one field and its only method forwards; callers can hold the wrapped value directly",
          line: 9,
          column: 14,
        },
      ],
    },
    {
      name: "an implemented interface's optional member does not require the method",
      code: "interface Hooks {\n  close?(): void;\n}\nclass Inner {\n  stop(): void {\n    console.log('stop');\n  }\n}\nexport class Conn implements Hooks {\n  constructor(private readonly inner: Inner) {}\n  close(): void {\n    this.inner.stop();\n  }\n}",
      errors: [
        {
          message:
            "[agent] class Conn wraps one field and its only method forwards; callers can hold the wrapped value directly",
          line: 9,
          column: 14,
        },
      ],
    },
  ],
});
