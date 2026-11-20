import type { Pricer } from "./pricer.ts";

export class FakePricer implements Pricer {
  price(sku: string): number {
    return sku.length;
  }
}
