class Inner {
  stop(): void {
    console.log("stop");
  }
}

export class Closer {
  constructor(
    private readonly inner: Inner,
    private readonly name: string,
  ) {}

  shut(): void {
    this.inner.stop();
  }

  label(): string {
    return this.name + "!";
  }
}

new Closer(new Inner(), "a").shut();
