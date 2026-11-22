import { type Broker, shutdown } from "./broker.ts";

class Inner {
  stop(): void {
    console.log("stop");
  }
}

export class NamedConn implements Broker {
  constructor(
    private readonly inner: Inner,
    private readonly name: string,
  ) {}

  close(): void {
    this.inner.stop();
  }

  label(): string {
    return this.name + "!";
  }
}

export class ShapedConn {
  constructor(
    private readonly inner: Inner,
    private readonly name: string,
  ) {}

  close(): void {
    this.inner.stop();
  }

  label(): string {
    return this.name + "!";
  }
}

shutdown(new NamedConn(new Inner(), "a"));
shutdown(new ShapedConn(new Inner(), "b"));
