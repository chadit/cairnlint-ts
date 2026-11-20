import { clamp } from "./internal.ts";
import { format, pad } from "./index.ts";

export const total = format(1, "USD") + format(2, "USD");
export const label = pad("a", 4) + pad("b", 4);
export const size = clamp(5, 10) + clamp(15, 10);
