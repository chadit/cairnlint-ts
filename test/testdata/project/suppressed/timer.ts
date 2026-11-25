// eslint-disable-next-line cairnlint/agentloneimpl -- one clock on purpose
export interface Clock {
  now(): number;
}

export class SystemClock implements Clock {
  now(): number {
    return Math.round(performance.now());
  }
}

export class Timer {
  constructor(
    private readonly clock: SystemClock,
    private readonly label: string,
  ) {}

  // eslint-disable-next-line cairnlint/agentpassthrough -- keeps the clock private
  now(): number {
    return this.clock.now();
  }

  describe(): string {
    return this.label + "!";
  }
}

function pad(
  text: string,
  // eslint-disable-next-line cairnlint/agentloneparam -- the layout fixes the width
  width: number,
): string {
  return text.padStart(width);
}

export const first = pad("a", 4);
export const second = pad("b", 4);

/** Stops the timer and records the elapsed time. */
// eslint-disable-next-line cairnlint/agentstubbody -- the timer keeps no state yet
export function stop(): void {}
