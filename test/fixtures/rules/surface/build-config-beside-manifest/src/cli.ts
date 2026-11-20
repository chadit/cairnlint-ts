export function parse(text: string, strict: boolean): string {
  return strict ? text.trim() : text;
}
