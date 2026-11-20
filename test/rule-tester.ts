import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RuleTester } from "@typescript-eslint/rule-tester";

/**
 * The project the rule tests lint against. Inline cases use the default
 * project for `file.ts`; cross-file cases name a file under `src/`, which the
 * fixture's tsconfig includes alongside its siblings on disk.
 */
export const fixtureRoot = join(import.meta.dirname, "testdata", "rules");

/** A RuleTester with type information from the fixture project. */
export function typedRuleTester(): RuleTester {
  return new RuleTester({
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["*.ts*"] },
        tsconfigRootDir: fixtureRoot,
      },
    },
  });
}

/** Reads a fixture source file, so a cross-file case lints exactly what is on disk. */
export function fixtureSource(relativePath: string): { code: string; filename: string } {
  const filename = join(fixtureRoot, relativePath);

  return { code: readFileSync(filename, "utf8"), filename };
}
