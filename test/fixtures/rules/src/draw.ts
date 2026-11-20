export default function draw(shape: string, filled: boolean): string {
  return filled ? `filled ${shape}` : shape;
}
