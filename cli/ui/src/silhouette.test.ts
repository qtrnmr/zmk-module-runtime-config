import { describe, expect, it } from "vitest";
import fixture from "../demo/roba.json";
import { decorFor } from "./decor";
import { corners, toBoxes, UNIT, type KeyBox } from "./geometry";
import { contains, silhouettes, type Pt } from "./silhouette";

// The real roBa: its 43 keys as the firmware reports them, and its trackball.
const layout = fixture.state.layout;
const boxes = toBoxes(layout.keys);
const tb = decorFor(layout)!.trackball!;
const ball = { cx: tb.cx * UNIT, cy: tb.cy * UNIT, r: tb.r * UNIT };
const { outlines, split } = silhouettes(boxes, [ball]);
const [left, right] = outlines;
const key = (pos: number) => boxes.find((b) => b.pos === pos)!;
const centreX = (b: KeyBox) => corners(b).reduce((s, [x]) => s + x, 0) / 4;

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

describe("the case outline of a roBa", () => {
  it("is one outline per half", () => {
    expect(outlines).toHaveLength(2);
    expect(split).not.toBeNull();
  });

  it("holds every key of its half, rotated thumb keys included", () => {
    for (const b of boxes) {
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
      const p: Pt = [ball.cx + ball.r * Math.cos(a), ball.cy + ball.r * Math.sin(a)];
      expect(contains(right, p), `trackball edge ${a.toFixed(2)}`).toBe(true);
    }
  });

  it("steps along the column stagger at the top (I highest, P lower)", () => {
    const i = key(7); // I, the right hand's highest column (y = 0)
    const p = key(9); // P, 37 units lower
    const dropped = topAt(right, p.x + p.w / 2) - topAt(right, i.x + i.w / 2);
    expect(dropped).toBeGreaterThan(37 * UNIT * 0.7);
  });

  it("keeps the step from the inner column up to Y a step, not a slope", () => {
    // Y sits 113 units above '-'. Next to Y, the case over '-' has to stay
    // near '-' (margin plus a small fillet); a closing that is too round
    // would drag it up the side of Y.
    const minus = key(16);
    const top = topAt(right, minus.x + minus.w - 10);
    expect(minus.y - top).toBeLessThan(24);
  });

  it("runs straight down the inner column (- over ;)", () => {
    const minus = key(16);
    const semi = key(28);
    const a = leftAt(right, minus.y + minus.h / 2);
    const b = leftAt(right, semi.y + semi.h / 2);
    expect(Math.abs(a - b)).toBeLessThan(1);
    expect(a).toBeLessThan(minus.x); // and outside the key, by the margin
    expect(a).toBeGreaterThan(minus.x - 12);
  });

  it("keeps the notch where the thumb keys stick out below the inner column", () => {
    const semi = key(28);
    const notch: Pt = [semi.x - 20, semi.y + semi.h + 12];
    expect(contains(right, notch)).toBe(false);
  });

  it("closes the bay between the trackball and the last column", () => {
    const del = key(42);
    const bay: Pt = [(ball.cx + ball.r + del.x) / 2, del.y + del.h / 2];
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
