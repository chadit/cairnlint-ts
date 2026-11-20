export * from "./pad.ts";

export function format(amount: number, currency: string): string {
  return `${amount} ${currency}`;
}
export * from "./session.ts";
export * as units from "./units.ts";
export * as kit from "./kit.ts";
