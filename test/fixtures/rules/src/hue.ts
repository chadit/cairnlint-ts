export default function hue(shape: string, warm: boolean): string {
  return warm ? `warm ${shape}` : shape;
}
