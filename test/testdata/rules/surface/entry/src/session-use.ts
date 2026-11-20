import { Registry } from "./registry.ts";
import { Session } from "./index.ts";

const session = new Session();
export const first = session.open("ada", true) + session.open("bob", true);
export const checked = session.check("cy");

const registry = new Registry();
export const keys = registry.add("a", true) + registry.add("b", true);
