export interface Stopwatch {
  now(): number;
}

export class SystemStopwatch implements Stopwatch {
  now(): number {
    return Math.round(performance.now());
  }
}

export class Lap {
  constructor(
    private readonly stopwatch: SystemStopwatch,
    private readonly label: string,
  ) {}

  now(): number {
    return this.stopwatch.now();
  }

  describe(): string {
    return this.label + "!";
  }
}

function indent(text: string, width: number): string {
  return text.padStart(width);
}

export const top = indent("a", 4);
export const bottom = indent("b", 4);

/** Stops the lap and records the elapsed time. */
export function stopLap(): void {}
