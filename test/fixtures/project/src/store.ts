export interface Store {
  load(id: string): string;
}

export class FileStore implements Store {
  load(id: string): string {
    return `file:${id}`;
  }
}

export class LoggedStore {
  constructor(private readonly inner: FileStore) {}

  load(id: string): string {
    return this.inner.load(id);
  }
}
