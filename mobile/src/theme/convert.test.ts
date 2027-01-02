import { describe, expect, it } from "vitest";

import { toLight } from "./convert";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const v = parseInt(hex.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("light theme colours", () => {
  it("keeps text readable on the page and on cards", () => {
    for (const surface of ["#0F1216", "#171B21"]) {
      for (const text of ["#ECEFF3", "#B9C0CA"]) expect(contrast(toLight(text), toLight(surface))).toBeGreaterThan(4.5);
      for (const small of ["#8B95A3", "#7C9CFF", "#4DB6AC", "#5FBF8F", "#E5706B"]) expect(contrast(toLight(small), toLight(surface))).toBeGreaterThan(3);
    }
  });
});
