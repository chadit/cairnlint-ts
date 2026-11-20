export default function tint(shape: string, matte: boolean): string {
  return matte ? `matte ${shape}` : shape;
}
