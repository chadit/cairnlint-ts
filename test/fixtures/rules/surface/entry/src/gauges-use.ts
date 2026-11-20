import { kit } from "./index.ts";

export const bore = kit.gauges.toGauge(1, "mm") + kit.gauges.toGauge(2, "mm");
