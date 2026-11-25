interface Clock {
  now(): number;
}

class SystemClock implements Clock {
  now(): number {
    return Math.floor(Date.now() / 1000);
  }
}

export const clock: Clock = new SystemClock();
