import { Closer } from "./closer.ts";

interface Shuttable {
  shut(): void;
}

export function check(shuttable: Shuttable): void {
  shuttable.shut();
}

export const typed: Shuttable | undefined = undefined as Closer | undefined;
