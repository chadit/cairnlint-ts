export default function paint(shape: string, glossy: boolean): string {
  return glossy ? `glossy ${shape}` : shape;
}
