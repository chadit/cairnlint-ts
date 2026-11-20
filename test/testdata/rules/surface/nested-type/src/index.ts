export function format(amount: number, currency: string): string {
  return `${amount} ${currency}`;
}

export const total = format(1, "USD") + format(2, "USD");
