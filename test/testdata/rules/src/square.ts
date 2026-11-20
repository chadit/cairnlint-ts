import type { Shape } from "./shape.ts";

export class Square implements Shape {
  area(): number {
    return 4 * 4;
  }
}
