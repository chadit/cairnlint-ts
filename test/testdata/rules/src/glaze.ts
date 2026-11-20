export default function glaze(shape: string, glossy: boolean): string {
  return glossy ? `glazed ${shape}` : shape;
}
