import { agentLoneImpl } from "../src/rules/loneimpl.ts";
import { fixtureSource, runRuleTests } from "./rule-tester.ts";

const storeImpl = (name: string): string =>
  `class ${name} implements Store {\n  load(id: string): string {\n    return id + "${name}";\n  }\n}\n`;

const store = "interface Store {\n  load(id: string): string;\n}\n";

runRuleTests("agentloneimpl", agentLoneImpl, {
  valid: [
    {
      name: "two implementing classes",
      code: store + storeImpl("FileStore") + storeImpl("MemoryStore"),
    },
    {
      name: "no implementing class at all",
      code: store,
    },
    {
      name: "an object literal under the interface type is a second implementation",
      code: `${store}${storeImpl("FileStore")}export const memory: Store = { load: (id) => id };`,
    },
    {
      name: "a literal returned from a factory typed as the interface",
      code: `${store}${storeImpl("FileStore")}export function memoryStore(): Store {\n  return { load(id) { return id; } };\n}`,
    },
    {
      name: "an interface of plain data fields is a record shape",
      code: "interface Point {\n  x: number;\n  y: number;\n}\nclass Pixel implements Point {\n  x = 0;\n  y = 0;\n}",
    },
    {
      name: "an interface inside an ambient namespace describes code the program does not own",
      code: "declare namespace Storage {\n  interface Store {\n    load(id: string): string;\n  }\n}\nclass FileStore implements Storage.Store {\n  load(id: string): string {\n    return id;\n  }\n}",
    },
    {
      name: "a class implementing through a type alias counts",
      code: `${store}type Alias = Store;\n${storeImpl("FileStore")}class MemoryStore implements Alias {\n  load(id: string): string {\n    return id;\n  }\n}`,
    },
    {
      name: "an abstract intermediate with two concrete subclasses",
      code: `${store}abstract class BaseStore implements Store {\n  abstract load(id: string): string;\n}\nclass A extends BaseStore { load(id: string): string { return id + "a"; } }\nclass B extends BaseStore { load(id: string): string { return id + "b"; } }`,
    },
    {
      name: "a test double in a test file clears the count",
      ...fixtureSource("src/pricer.ts"),
    },
    {
      name: "a shorthand property holding a function is a literal implementation",
      code: `${store}${storeImpl("FileStore")}const load = (id: string): string => id;\nexport const memory: Store = { load };`,
    },
  ],
  invalid: [
    {
      name: "interface with one implementing class",
      code: store + storeImpl("FileStore"),
      errors: [
        {
          message:
            "[agent] interface Store has exactly one implementing class in this program (FileStore); using FileStore directly removes the interface and the indirection at its call sites",
          line: 1,
          column: 11,
        },
      ],
    },
    {
      name: "abstract class with one concrete subclass",
      code: "abstract class Job {\n  abstract run(): void;\n}\nclass Backup extends Job {\n  run(): void {\n    console.log('backup');\n  }\n}",
      errors: [
        {
          message:
            "[agent] abstract class Job has exactly one concrete subclass in this program (Backup); folding it into Backup removes the base class and the indirection at its call sites",
          line: 1,
          column: 16,
        },
      ],
    },
    {
      name: "a class implementing a sub-interface counts for the base interface too",
      code: `${store}interface CachedStore extends Store {\n  evict(): void;\n}\nclass Lru implements CachedStore {\n  load(id: string): string { return id; }\n  evict(): void { console.log('evict'); }\n}`,
      errors: [
        {
          message:
            "[agent] interface Store has exactly one implementing class in this program (Lru); using Lru directly removes the interface and the indirection at its call sites",
          line: 1,
          column: 11,
        },
        {
          message:
            "[agent] interface CachedStore has exactly one implementing class in this program (Lru); using Lru directly removes the interface and the indirection at its call sites",
          line: 4,
          column: 11,
        },
      ],
    },
    {
      name: "the implementing class lives in another file",
      ...fixtureSource("src/shape.ts"),
      errors: [
        {
          message:
            "[agent] interface Shape has exactly one implementing class in this program (Square); using Square directly removes the interface and the indirection at its call sites",
          line: 1,
          column: 18,
        },
      ],
    },
    {
      name: "an abstract class implementing the interface is not an implementation",
      code: `${store}abstract class BaseStore implements Store {\n  abstract load(id: string): string;\n}\n${storeImpl("FileStore")}`,
      errors: [
        {
          message:
            "[agent] interface Store has exactly one implementing class in this program (FileStore); using FileStore directly removes the interface and the indirection at its call sites",
          line: 1,
          column: 11,
        },
      ],
    },
    {
      name: "an unnamed class expression takes its variable's name",
      code: `${store}export const Impl = class implements Store {\n  load(id: string): string {\n    return id;\n  }\n};`,
      errors: [
        {
          message:
            "[agent] interface Store has exactly one implementing class in this program (Impl); using Impl directly removes the interface and the indirection at its call sites",
          line: 1,
          column: 11,
        },
      ],
    },
  ],
});
