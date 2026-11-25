class Inner {
  load(id: string): string {
    return `inner:${id}`;
  }
}

export class Trimmed {
  constructor(private readonly inner: Inner) {}

  load(id: string): string {
    return this.inner.load(id.trim());
  }
}
