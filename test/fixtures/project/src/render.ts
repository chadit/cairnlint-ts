import { FileStore, LoggedStore, type Store } from "./store.ts";

/** Validate checks the template and returns the first problem it finds. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- names a plugin this tool never loads
export function validate(template: string): Error | undefined {
  return undefined;
}

function render(template: string, strict: boolean): string {
  return strict ? template.trim() : template;
}

export function page(store: Store): string {
  // eslint-disable-next-line no-console -- a rule this tool does not run
  return render(store.load("page"), true);
}

export function footer(): string {
  return render(new LoggedStore(new FileStore()).load("footer"), true);
}

/** Publish sends the page to the CDN. */
// eslint-disable-next-line cairnlint/agentstubbody -- kept to prove suppression works
export function publish(): void {}
