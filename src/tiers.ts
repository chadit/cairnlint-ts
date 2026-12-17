import type { RuleTiers } from "./main.ts";
import { agentLoneImpl } from "./rules/loneimpl.ts";
import { agentLoneParam } from "./rules/loneparam.ts";
import { agentPassthrough } from "./rules/passthrough.ts";
import { agentStubBody } from "./rules/stubbody.ts";

/**
 * Every rule the command runs, each in the tier its author chose, as the Go
 * tool's All and AgentOnly lists do. Adding a rule is one entry here, keyed
 * by the name a disable comment uses after `cairnlint/`.
 *
 * alwaysOn: a rule precise enough to fail a person's run or a CI job. It
 * runs for every caller, and each finding prints on stderr with exit 3.
 *
 * agentOnly: a heuristic rule whose false positives an AI agent can triage
 * but a person should not have to. It runs only in agent mode, its findings
 * go to the agent findings file, and its messages start with `[agent]`.
 */
export const tiers: RuleTiers = {
  alwaysOn: {},
  agentOnly: {
    agentstubbody: agentStubBody,
    agentloneimpl: agentLoneImpl,
    agentpassthrough: agentPassthrough,
    agentloneparam: agentLoneParam,
  },
};
