export class Session {
  open(user: string, remember: boolean): string {
    return this.log(user, 2) + this.#stamp(user, "@") + String(remember);
  }

  check(user: string): string {
    return this.log(user, 2) + this.#stamp(user, "@");
  }

  private log(text: string, level: number): string {
    return `${level}:${text}`;
  }

  #stamp(text: string, prefix: string): string {
    return prefix + text;
  }
}
