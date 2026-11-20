import { parse } from "./cli.js";
import { clamp } from "./internal.js";

export const line = parse("a", true) + parse("b", true);
export const size = clamp(5, 10) + clamp(15, 10);
