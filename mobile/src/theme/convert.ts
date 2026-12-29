/** Turns a colour chosen for the dark look into its light-theme partner: same hue, mirrored lightness. */
export function toLight(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  // Dark surfaces become pale, pale text becomes dark, mid accents deepen enough to read on pale.
  const next = l < 0.35 ? 0.98 - l * 0.8 : l > 0.6 ? 0.08 + (1 - l) * 0.9 : l * 0.68;
  const c = (1 - Math.abs(2 * next - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const [rr, gg, bb] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return `#${[rr, gg, bb].map((v) => Math.round((v! + next - c / 2) * 255).toString(16).padStart(2, "0")).join("")}`;
}
