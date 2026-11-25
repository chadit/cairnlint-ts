interface Clock {
  now(): number;
}

class SystemClock implements Clock {
  now(): number {
    return Math.floor(Date.now() / 1000);
  }
}

class FixedClock implements Clock {
  now(): number {
    return 1_700_000_000;
  }
}

export const clocks: Clock[] = [new SystemClock(), new FixedClock()];
