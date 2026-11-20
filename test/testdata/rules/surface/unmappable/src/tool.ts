export function clamp(value: number, max: number): number {
  return Math.min(value, max);
}

export const size = clamp(5, 10) + clamp(15, 10);
