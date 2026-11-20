export default function stain(shape: string, dark: boolean): string {
  return dark ? `dark ${shape}` : shape;
}
