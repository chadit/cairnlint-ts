import type { Pricer } from "./pricer.ts";

export class FlatPricer implements Pricer {
  price(sku: string): number {
    return sku.length * 10;
  }
}
