export interface Pricer {
  price(sku: string): number;
}
