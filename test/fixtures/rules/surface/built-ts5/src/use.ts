import { clamp } from "./internal.js";
import { scale } from "./index.js";

export const wide = scale(3, 2) + scale(4, 2);
export const size = clamp(5, 10) + clamp(15, 10);
