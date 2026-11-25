import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type InvalidTestCase, RuleTester, type RunTests } from "@typescript-eslint/rule-tester";
import type { TSESLint } from "@typescript-eslint/utils";

/**
 * The project the rule tests lint against. Inline cases use the default
 * project for `file.ts`; cross-file cases name a file under `src/`, which the
 * fixture's tsconfig includes alongside its siblings on disk.
 */
export const fixtureRoot = join(import.meta.dirname, "testdata", "rules");

/** A finding as a user reads it: the full message text and where it lands. */
export interface ExpectedFinding {
  readonly message: string;
  readonly line: number;
  readonly column: number;
}

/** An invalid case whose errors are the findings a user would see. */
export type FindingCase<Options extends readonly unknown[]> = Omit<
  InvalidTestCase<string, Options>,
  "errors"
> & { readonly errors: readonly ExpectedFinding[] };

/**
 * Runs a rule's cases with type information from the fixture project.
 * RuleTester checks an error's `message` at run time, but its types leave
 * the field out to steer rule authors toward messageId, hence the cast.
 */
export function runRuleTests<MessageIds extends string, Options extends readonly unknown[]>(
  name: string,
  rule: TSESLint.RuleModule<MessageIds, Options>,
  tests: {
    valid: RunTests<MessageIds, Options>["valid"];
    invalid: readonly FindingCase<Options>[];
  },
): void {
  const tester = new RuleTester({
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["*.ts*"] },
        tsconfigRootDir: fixtureRoot,
      },
    },
  });
  tester.run(name, rule, tests as unknown as RunTests<MessageIds, Options>);
}

/** Reads a fixture source file, so a cross-file case lints exactly what is on disk. */
export function fixtureSource(relativePath: string): { code: string; filename: string } {
  const filename = join(fixtureRoot, relativePath);

  return { code: readFileSync(filename, "utf8"), filename };
}
