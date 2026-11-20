export class Registry {
  add(key: string, strict: boolean): string {
    return strict ? key.trim() : key;
  }
}
