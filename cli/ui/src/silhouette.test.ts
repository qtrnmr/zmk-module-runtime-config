import { describe, expect, it } from "vitest";
import fixture from "../demo/roba.json";
import { decorFor } from "./decor";
import { corners, toBoxes, UNIT, type KeyBox } from "./geometry";
import { contains, silhouettes, TRACED, type Pt } from "./silhouette";
import { ROBA_V1_KEYS } from "./silhouette.fixture";

// The real roBa: its 43 keys as the demo fixture has them (the layout as
// flashed: measured off the photo, the right hand moved 16 units out so the
// thumb keys clear each other), its trackball and its traced case (decor.ts).
const layout = fixture.state.layout;
const boxes = toBoxes(layout.keys);
const decor = decorFor(layout)!;
const tb = decor.trackball!;
const ball = { cx: tb.cx * UNIT, cy: tb.cy * UNIT, r: tb.r * UNIT };
const key = (pos: number) => boxes.find((b) => b.pos === pos)!;
const centreX = (b: KeyBox) => corners(b).reduce((s, [x]) => s + x, 0) / 4;

// The generator is tried on a known split board instead: the roBa as its
// layout was before (thumbs fanned, the halves a clear gap apart), with the
// trackball where it was drawn then.
const v1 = toBoxes(ROBA_V1_KEYS);
const v1Ball = { cx: 938 * UNIT, cy: 392 * UNIT, r: 48 * UNIT };
const { outlines, split } = silhouettes(v1, [v1Ball]);
const [left, right] = outlines;
const v1Key = (pos: number) => v1.find((b) => b.pos === pos)!;

/** A key's 1u cell grown (or, with m < 0, shrunk) by m px, as a polygon. */
const cell = (b: KeyBox, m = 0): Pt[] => corners({ ...b, x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });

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

describe("a generated case outline (the roBa's earlier layout, no traced case)", () => {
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

describe("the roBa's traced case", () => {
  const traced = decor.outline!.map((poly) => poly.map(([x, y]): Pt => [x * UNIT, y * UNIT]));
  const real = silhouettes(boxes, [ball], undefined, traced);
  const [l, r] = real.outlines;
  const u = (x: number, y: number): Pt => [x * UNIT, y * UNIT]; // layout units -> px

  it("is one outline per half", () => {
    expect(real.outlines).toHaveLength(2);
  });

  it("holds every key the firmware places, even where the real case is smaller", () => {
    // a key's 1u cell is a little wider than its cap, and the real case is
    // tight in places (the outer columns, the last thumb key): the outline
    // joins those cells in
    for (const b of boxes) {
      const half = centreX(b) < real.split! ? l : r;
      for (const c of corners(b)) expect(contains(half, c), `key ${b.pos} corner ${c}`).toBe(true);
    }
  });

  it("takes the trackball in", () => {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI;
      expect(contains(r, [ball.cx + ball.r * Math.cos(a), ball.cy + ball.r * Math.sin(a)])).toBe(true);
    }
  });

  it("keeps the two hands' keys apart (at least 0.08 u)", () => {
    // the layout as flashed: the right hand moved 16 units along x from
    // where its columns were, so the thumb keys pos 39 and pos 40 — which
    // would otherwise touch corners — are about 0.11 u apart
    const lefts = boxes.filter((b) => centreX(b) < real.split!);
    const rights = boxes.filter((b) => centreX(b) >= real.split!);
    for (const a of lefts) {
      for (const b of rights) {
        for (const c of corners(a)) expect(contains(cell(b, 8 * UNIT), c), `pos ${a.pos} into ${b.pos}`).toBe(false);
        for (const c of corners(b)) expect(contains(cell(a, 8 * UNIT), c), `pos ${b.pos} into ${a.pos}`).toBe(false);
      }
    }
  });

  it("meets the other half without overlapping it", () => {
    for (const p of l) expect(contains(r, p), `left ${p}`).toBe(false);
    for (const p of r) expect(contains(l, p), `right ${p}`).toBe(false);
  });

  it("has the thumb keys on the real case (within 0.1 u)", () => {
    // the layout measured off the photo puts the five thumb keys where the
    // real ones are: each 1u cell, less 0.1 u all round, lies inside the
    // traced case (the old layout had pos 39 out by 0.17 u)
    const real0 = decor.outline!.map((poly) => poly.map(([x, y]): Pt => [x * UNIT, y * UNIT]));
    for (const pos of [37, 38, 39, 40, 41]) {
      const b = key(pos);
      const half = centreX(b) < real.split! ? real0[0] : real0[1];
      for (const c of cell(b, -10 * UNIT)) expect(contains(half, c), `pos ${pos} corner ${c}`).toBe(true);
    }
  });

  it("has the controller's flat hump over the left hand's encoder column", () => {
    // above the encoder (pos 15, top at y = 137): the real case runs flat
    // from T across, where the keys alone would step down
    expect(contains(l, u(550, 77))).toBe(true);
    expect(contains(l, u(560, 100))).toBe(true);
  });

  it("fills the case under ʃ, up to the first thumb key", () => {
    // between Alt (pos 36, right edge x = 300, bottom y = 400) and the first
    // thumb key (pos 37, left edge x = 325)
    expect(contains(l, u(312, 408))).toBe(true);
  });

  it("draws the trackball where the photo has it", () => {
    // right of Enter, its centre between the M and , columns (the photo's
    // ball sits under their boundary), bigger than a key, and clear of the
    // keys around it
    const m = key(30);
    const comma = key(31);
    expect(ball.cx).toBeGreaterThan(m.x + m.w / 2);
    expect(ball.cx).toBeLessThan(comma.x + comma.w / 2);
    expect(2 * ball.r).toBeGreaterThan(1.2 * 100 * UNIT);
    for (const b of boxes) {
      for (const c of corners(b)) {
        expect(Math.hypot(c[0] - ball.cx, c[1] - ball.cy), `key ${b.pos}`).toBeGreaterThan(ball.r);
      }
    }
  });

  it("has the same hump over the right hand's inner column", () => {
    // above '-' (pos 16, top at y = 137)
    expect(contains(r, u(750, 87))).toBe(true);
    expect(contains(r, u(740, 110))).toBe(true);
  });
});

describe("a traced case, in general", () => {
  const k = (pos: number, x: number, y = 0) => ({ pos, x, y, w: 100, h: 100, r: 0, rx: 0, ry: 0 });
  const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] =>
    [u(x0, y0), u(x1, y0), u(x1, y1), u(x0, y1)];
  const u = (x: number, y: number): Pt => [x * UNIT, y * UNIT];
  /** Points d px out from an unrotated key's sides, every half px, leaving
   *  out `skip` px at each end: round a corner the 1 px grid the outline is
   *  drawn on rounds a pixel or so off, which is not what is tested here. */
  const alongSides = (b: KeyBox, d: number, skip: number): Pt[] => {
    const pts: Pt[] = [];
    for (let t = skip; t <= b.w - skip; t += 0.5) pts.push([b.x + t, b.y - d], [b.x + t, b.y + b.h + d]);
    for (let t = skip; t <= b.h - skip; t += 0.5) pts.push([b.x - d, b.y + t], [b.x + b.w + d, b.y + t]);
    return pts;
  };

  it("joins in the keys and the trackball the tracing leaves out", () => {
    // one piece: three keys in a row and a ball tucked under the last,
    // traced as only the first key's cell
    const row = toBoxes([k(0, 0), k(1, 100), k(2, 200)]);
    const disc = { cx: 250 * UNIT, cy: 120 * UNIT, r: 40 * UNIT };
    const [one] = silhouettes(row, [disc], undefined, [rect(-5, -5, 105, 105)]).outlines;
    for (const b of row) for (const c of corners(b)) expect(contains(one, c), `key ${b.pos}`).toBe(true);
    expect(contains(one, [disc.cx, disc.cy + disc.r - 2])).toBe(true);
  });

  it("keeps a key on its own half where the layout has it overlap the other half's", () => {
    // two keys overlapping at a corner by 15 units — a layout measured by
    // hand can do that — so the gap between them says nothing about the
    // halves: the tracings do, and each half still holds its key right into
    // the corner
    const keys = toBoxes([k(0, 0), k(1, 85, 85)]);
    const traced = [rect(-5, -5, 103, 103), rect(82, 82, 200, 200)];
    const { outlines: halves } = silhouettes(keys, [], undefined, traced);
    expect(halves).toHaveLength(2);
    for (const c of corners(keys[0])) expect(contains(halves[0], c), `left ${c}`).toBe(true);
    for (const c of corners(keys[1])) expect(contains(halves[1], c), `right ${c}`).toBe(true);
    // and the case's pad round it, even over the other key: what lies within
    // the pad of a half's own key is never given to the other half
    const d = TRACED.pad - 1;
    for (const [i, j] of [[0, 1], [1, 0]]) {
      const over = alongSides(keys[i], d, TRACED.pad + 1).filter((p) => contains(cell(keys[j]), p));
      expect(over.length, `key ${i}`).toBeGreaterThan(0);
      for (const p of over) expect(contains(halves[i], p), `key ${i}: ${p}`).toBe(true);
    }
  });

  it("keeps two traced halves apart where the tracings overlap", () => {
    const keys = toBoxes([k(0, 0), k(1, 400)]);
    // each half's tracing reaches well past the middle (x = 250)
    const traced = [rect(-10, -10, 330, 110), rect(170, -10, 510, 110)];
    const { outlines: [a, b], split: mid } = silhouettes(keys, [], undefined, traced);
    expect(mid).not.toBeNull();
    for (const p of a) expect(contains(b, p), `left ${p}`).toBe(false);
    for (const p of b) expect(contains(a, p), `right ${p}`).toBe(false);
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
