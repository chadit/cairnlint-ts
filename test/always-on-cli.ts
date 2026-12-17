import { ESLintUtils } from "@typescript-eslint/utils";
import { main } from "../src/main.ts";
import { tiers } from "../src/tiers.ts";

// The always-on tier ships empty, so the tier tests need a rule of their own
// in it. One finding per file keeps the expected output easy to write.
const everyFile = ESLintUtils.RuleCreator.withoutDocs<[], "linted">({
  meta: {
    type: "problem",
    schema: [],
    messages: { linted: "always-on test rule linted this file" },
  },
  defaultOptions: [],
  create: (context) => ({
    Program: () => {
      context.report({ loc: { line: 1, column: 0 }, messageId: "linted" });
    },
  }),
});

// test/tiers.test.ts runs this file in place of the built command: the real
// command with the test rule added to the always-on tier and the real
// agent-only tier beside it.
process.exitCode = await main(process.argv.slice(2), {
  alwaysOn: { ...tiers.alwaysOn, alwaysontest: everyFile },
  agentOnly: tiers.agentOnly,
});
