import type { LayoutKey } from "./types";

/** px per 1/100 of a key unit. */
export const UNIT = 0.6;

export interface KeyBox {
  pos: number;
  x: number;
  y: number;
  w: number;
  h: number;
  deg: number;
  cx: number;
  cy: number;
}

export function toBoxes(keys: LayoutKey[]): KeyBox[] {
  return keys.map((k) => {
    const hasOrigin = k.rx !== 0 || k.ry !== 0;
    return {
      pos: k.pos,
      x: k.x * UNIT,
      y: k.y * UNIT,
      w: k.w * UNIT,
      h: k.h * UNIT,
      deg: k.r / 100,
      cx: (hasOrigin ? k.rx : k.x) * UNIT,
      cy: (hasOrigin ? k.ry : k.y) * UNIT,
    };
  });
}

function rot(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  const dx = px - cx;
  const dy = py - cy;
  return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
}

/** The four corners of a cap, after its rotation. */
export function corners(b: KeyBox): [number, number][] {
  return (
    [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ] as [number, number][]
  ).map(([px, py]) => rot(px, py, b.cx, b.cy, b.deg));
}

export function bounds(boxes: KeyBox[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    for (const [x, y] of corners(b)) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { minX, minY, maxX, maxY };
}
