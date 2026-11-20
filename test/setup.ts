import { after, describe, it } from "node:test";
import { RuleTester } from "@typescript-eslint/rule-tester";

// RuleTester looks for Mocha-style globals by default; node:test supplies them as imports.
RuleTester.afterAll = after;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;
