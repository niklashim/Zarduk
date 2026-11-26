import type { CSSProperties } from "react";

/**
 * Theme-aware colours for the Studio World pixel art.
 *
 * Every colour keeps its own lightness and reads hue and saturation scale from
 * the theme variables in style.css (--nh/--nk for neutrals, --ah/--ak for
 * accents). With no theme set the fallbacks reproduce the original hex, so the
 * "Original" theme looks exactly as drawn. SVG presentation attributes cannot
 * use var(), so these are applied through inline `style`.
 */
const cache = new Map<string, string>();

function toHsl(hex: string) {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === r
      ? ((g - b) / d + (g < b ? 6 : 0)) * 60
      : max === g
        ? ((b - r) / d + 2) * 60
        : ((r - g) / d + 4) * 60;
  return { h, s, l };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** A themed CSS colour for `hex`; `accent` follows the accent hue instead. */
export function themed(hex: string, accent = false) {
  const key = `${hex}${accent ? "a" : "n"}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { h, s, l } = toHsl(hex);
  const [hv, kv] = accent ? ["--ah", "--ak"] : ["--nh", "--nk"];
  const value = `hsl(var(${hv}, ${round(h)}) calc(var(${kv}, 1) * ${round(s * 100)}%) ${round(l * 100)}%)`;
  cache.set(key, value);
  return value;
}

/** Inline style painting an SVG shape with themed fill and/or stroke. */
export function paint(fill?: string | null, stroke?: string | null) {
  const style: CSSProperties = {};
  if (fill) style.fill = themed(fill);
  if (stroke) style.stroke = themed(stroke);
  return style;
}

/** Same as `paint`, following the theme's accent hue. */
export function accentPaint(fill?: string | null, stroke?: string | null) {
  const style: CSSProperties = {};
  if (fill) style.fill = themed(fill, true);
  if (stroke) style.stroke = themed(stroke, true);
  return style;
}
