import { describe, expect, it } from "vitest";
import { corners, toBoxes, UNIT, type KeyBox } from "./geometry";
import { contains, silhouettes, type Pt } from "./silhouette";
import { ROBA_V1_KEYS } from "./silhouette.fixture";

// The roBa itself is drawn from its PCB (pcbCase.test.ts). The generator is
// tried on a known split board: the roBa as its layout was before (thumbs
// fanned, the halves a clear gap apart), with the trackball where it was
// drawn then.
const centreX = (b: KeyBox) => corners(b).reduce((s, [x]) => s + x, 0) / 4;
const v1 = toBoxes(ROBA_V1_KEYS);
const v1Ball = { cx: 938 * UNIT, cy: 392 * UNIT, r: 48 * UNIT };
const { outlines, split } = silhouettes(v1, [v1Ball]);
const [left, right] = outlines;
const v1Key = (pos: number) => v1.find((b) => b.pos === pos)!;

/** The y of the outline's top edge (its first crossing from above) at x. */
function topAt(poly: Pt[], x: number): number {
  let top = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j];
    const [x2, y2] = poly[i];
    if ((x1 <= x && x < x2) || (x2 <= x && x < x1)) {
      top = Math.min(top, y1 + ((x - x1) / (x2 - x1)) * (y2 - y1));
    }
  }
  return top;
}

/** The x of the outline's left edge at y. */
function leftAt(poly: Pt[], y: number): number {
  let l = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j];
    const [x2, y2] = poly[i];
    if ((y1 <= y && y < y2) || (y2 <= y && y < y1)) {
      l = Math.min(l, x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    }
  }
  return l;
}

describe("a generated case outline (the roBa's earlier layout)", () => {
  it("is one outline per half", () => {
    expect(outlines).toHaveLength(2);
    expect(split).not.toBeNull();
  });

  it("holds every key of its half, rotated thumb keys included", () => {
    for (const b of v1) {
      const half = centreX(b) < split! ? left : right;
      for (const c of corners(b)) expect(contains(half, c), `key ${b.pos} corner ${c}`).toBe(true);
    }
  });

  it("meets the other half along the line between them, never over it", () => {
    for (const p of left) expect(contains(right, p), `left ${p}`).toBe(false);
    for (const p of right) expect(contains(left, p), `right ${p}`).toBe(false);
  });

  it("takes the trackball in", () => {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI;
      const p: Pt = [v1Ball.cx + v1Ball.r * Math.cos(a), v1Ball.cy + v1Ball.r * Math.sin(a)];
      expect(contains(right, p), `trackball edge ${a.toFixed(2)}`).toBe(true);
    }
  });

  it("steps along the column stagger at the top (I highest, P lower)", () => {
    const i = v1Key(7); // I, the right hand's highest column (y = 0)
    const p = v1Key(9); // P, 37 units lower
    const dropped = topAt(right, p.x + p.w / 2) - topAt(right, i.x + i.w / 2);
    expect(dropped).toBeGreaterThan(37 * UNIT * 0.7);
  });

  it("keeps the step from the inner column up to Y a step, not a slope", () => {
    // Y sits 113 units above '-'. Next to Y, the case over '-' has to stay
    // near '-' (margin plus a small fillet); a closing that is too round
    // would drag it up the side of Y.
    const minus = v1Key(16);
    const top = topAt(right, minus.x + minus.w - 10);
    expect(minus.y - top).toBeLessThan(24);
  });

  it("runs straight down the inner column (- over ;)", () => {
    const minus = v1Key(16);
    const semi = v1Key(28);
    const a = leftAt(right, minus.y + minus.h / 2);
    const b = leftAt(right, semi.y + semi.h / 2);
    expect(Math.abs(a - b)).toBeLessThan(1);
    expect(a).toBeLessThan(minus.x); // and outside the key, by the margin
    expect(a).toBeGreaterThan(minus.x - 12);
  });

  it("keeps the notch where the thumb keys stick out below the inner column", () => {
    const semi = v1Key(28);
    const notch: Pt = [semi.x - 20, semi.y + semi.h + 12];
    expect(contains(right, notch)).toBe(false);
  });

  it("closes the bay between the trackball and the last column", () => {
    const del = v1Key(42);
    const bay: Pt = [(v1Ball.cx + v1Ball.r + del.x) / 2, del.y + del.h / 2];
    expect(contains(right, bay)).toBe(true);
  });
});

describe("a unibody board", () => {
  // Four keys: the middle falls on a shared edge, so no key crosses it; the
  // sides touch, which is what makes it one piece.
  it("is one outline around all of it", () => {
    const row = toBoxes(
      [0, 1, 2, 3].map((i) => ({ pos: i, x: i * 100, y: 0, w: 100, h: 100, r: 0, rx: 0, ry: 0 })),
    );
    const { outlines: one, split: none } = silhouettes(row);
    expect(none).toBeNull();
    expect(one).toHaveLength(1);
    for (const b of row) for (const c of corners(b)) expect(contains(one[0], c)).toBe(true);
  });
});
