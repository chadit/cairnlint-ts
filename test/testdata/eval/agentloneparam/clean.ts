function render(template: string, strict: boolean): string {
  return strict ? template.trim() : template;
}

export const page = render(" page ", true);
export const footer = render(" footer ", false);
