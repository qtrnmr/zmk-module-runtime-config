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

type Pt = [number, number];

/** Convex hull, counter-clockwise (Andrew's monotone chain). */
export function convexHull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: Pt[]) => {
    const out: Pt[] = [];
    for (const q of pts) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

/**
 * The plates the caps sit on: one per half of a split board, one for a
 * unibody. A board counts as split when no cap crosses the vertical line
 * through its middle; each half is then the caps whose centre lies on that
 * side. `extra` adds round things that sit on a half (the trackball), as
 * circles. Returns hulls plus `split` (the x of the middle), so the caller can
 * keep two padded plates from running into each other where the thumb
 * clusters fan in.
 */
export function plates(
  boxes: KeyBox[],
  extra: { cx: number; cy: number; r: number }[] = [],
): { hulls: Pt[][]; split: number | null } {
  if (!boxes.length) return { hulls: [], split: null };
  const { minX, maxX } = bounds(boxes);
  const mid = (minX + maxX) / 2;
  const crosses = boxes.some((b) => {
    const xs = corners(b).map(([x]) => x);
    return Math.min(...xs) < mid && Math.max(...xs) > mid;
  });
  const circle = (c: { cx: number; cy: number; r: number }): Pt[] =>
    Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * 2 * Math.PI;
      return [c.cx + c.r * Math.cos(a), c.cy + c.r * Math.sin(a)];
    });
  if (crosses) {
    return { hulls: [convexHull([...boxes.flatMap(corners), ...extra.flatMap(circle)])], split: null };
  }
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (const b of boxes) {
    const cs = corners(b);
    const cx = cs.reduce((s, [x]) => s + x, 0) / 4;
    (cx < mid ? left : right).push(...cs);
  }
  for (const c of extra) (c.cx < mid ? left : right).push(...circle(c));
  return { hulls: [convexHull(left), convexHull(right)], split: mid };
}
