/**
 * The case outline under each half of the board, made from the physical
 * layout rather than drawn by hand: the keys' cells (with their rotation) and
 * the trackball, grown a little, joined, and smoothed. It follows the column
 * stagger along the top, runs straight down a straight inner column, lets the
 * fanned thumb keys stick out, and closes the bay under the bottom row where
 * a roBa's trackball sits — and it does the same for any other layout.
 *
 * Done on a raster (no polygon library): the shapes are painted into a grid,
 * shaped with distance transforms (grow = keep what is within r of the set,
 * shrink = keep what is more than r from its outside), and traced back into a
 * path with marching squares on a distance field, so the curves come out smooth.
 *
 * Steps, per half:
 *   1. paint every key cell grown by `margin`, and every circle grown by it;
 *   2. close by `close` (grow, then shrink): fills the small notches between
 *      fanned thumb keys and under short columns, keeps the stagger steps;
 *   3. bridge horizontal gaps up to `span` wide inside each row of the grid:
 *      the bay between the trackball and the last column, whose opening faces
 *      down — no round closing could fill it without also flattening the top;
 *   4. open by `round` (shrink, then grow): rounds the outer corners;
 *   5. on a split board, keep only what is nearer this half's keys than the
 *      other half's, less a hairline: where the thumb clusters fan in, the two
 *      cases meet along the line between them instead of overlapping.
 * What it does not know: anything the layout does not say. A case that is
 * not shaped by its keys (a wide bezel, a USB bump) is not drawn.
 *
 * Where the real case is known — traced from a photo, in decor.ts — that
 * replaces steps 1-4: the traced outline, joined with every key's plain 1u
 * cell (rotated) and the trackball, so whatever the firmware's layout puts
 * outside the real case still sits on it; then only the outer corners those
 * cells add are rounded, and step 5 as above. Nothing is closed or bridged:
 * that would bring back the generated shape.
 */
import { bounds, corners, type KeyBox } from "./geometry";

export type Pt = [number, number];
export interface Circle {
  cx: number;
  cy: number;
  r: number;
}

/** In px of the drawn board (1u = 60px). */
export interface CaseShape {
  /** Space left between the two halves where they would meet. */
  seam: number;
  /** How far the case reaches past a key's 1u cell (caps sit 3px inside it). */
  margin: number;
  /** Notches narrower than twice this are filled. */
  close: number;
  /** Horizontal gaps up to this wide are bridged. */
  span: number;
  /** Radius of the outer corners. */
  round: number;
  /** Raster resolution. */
  cell: number;
}

export const CASE: CaseShape = { margin: 7, close: 12, span: 150, round: 8, cell: 2, seam: 2 };

/** For a traced case, in px: how far the joined key cells and trackball are
 *  grown (so they sit inside, not on, the line), the radius their outer
 *  corners get, and the raster's resolution. */
export const TRACED = { pad: 3, round: 3, cell: 1 };

/** The halves of a split board — or the whole board, when it is one piece.
 *  Split means: no key crosses the vertical line through the middle, and the
 *  two sides do not touch (a unibody's keys tile right up to that line).
 *  `split` is that middle. */
export function splitHalves(
  boxes: KeyBox[],
  extra: Circle[] = [],
): { halves: { boxes: KeyBox[]; circles: Circle[] }[]; split: number | null } {
  if (!boxes.length) return { halves: [], split: null };
  const { minX, maxX } = bounds(boxes);
  const mid = (minX + maxX) / 2;
  const xs = (b: KeyBox) => corners(b).map(([x]) => x);
  const centreX = (b: KeyBox) => xs(b).reduce((s, x) => s + x, 0) / 4;
  const lefts = boxes.filter((b) => centreX(b) < mid);
  const rights = boxes.filter((b) => centreX(b) >= mid);
  const gap =
    Math.min(...rights.flatMap(xs), Infinity) - Math.max(...lefts.flatMap(xs), -Infinity);
  const crosses = boxes.some((b) => Math.min(...xs(b)) < mid && Math.max(...xs(b)) > mid);
  if (crosses || !lefts.length || !rights.length || gap < 1) {
    return { halves: [{ boxes, circles: extra }], split: null };
  }
  return {
    halves: [
      { boxes: lefts, circles: extra.filter((c) => c.cx < mid) },
      { boxes: rights, circles: extra.filter((c) => c.cx >= mid) },
    ],
    split: mid,
  };
}

/** Which traced polygon a point belongs to: the one it is inside, else the
 *  one whose edge is nearest. */
function nearestOf(polys: Pt[][], p: Pt): number {
  const inside = polys.findIndex((poly) => contains(poly, p));
  if (inside >= 0) return inside;
  let best = 0;
  let bestD = Infinity;
  polys.forEach((poly, i) => {
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
      const [x1, y1] = poly[b];
      const [x2, y2] = poly[a];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((p[0] - x1) * dx + (p[1] - y1) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  });
  return best;
}

/** One closed outline per half (see the module comment), plus the split.
 *  `traced`: the real case, one polygon per half in px, when it is known.
 *  Then the halves are the traced polygons — a key belongs to the one its
 *  centre is in (or nearest) — rather than a guess from the gap between the
 *  keys, which the firmware's layout need not leave (two thumb keys can
 *  overlap at a corner). `split` is the x between the first two polygons. */
export function silhouettes(
  boxes: KeyBox[],
  extra: Circle[] = [],
  shape: CaseShape = CASE,
  traced?: Pt[][],
): { outlines: Pt[][]; split: number | null } {
  if (traced && traced.length > 1) {
    const centre = (b: KeyBox): Pt => {
      const cs = corners(b);
      return [cs.reduce((s, [x]) => s + x, 0) / 4, cs.reduce((s, [, y]) => s + y, 0) / 4];
    };
    const owner = boxes.map((b) => nearestOf(traced, centre(b)));
    const discOwner = extra.map((c) => nearestOf(traced, [c.cx, c.cy]));
    const xs = traced.map((poly) => poly.map(([x]) => x));
    return {
      outlines: traced.map((poly, i) =>
        fromTraced(
          poly,
          boxes.filter((_, k) => owner[k] === i),
          extra.filter((_, k) => discOwner[k] === i),
          boxes.filter((_, k) => owner[k] !== i),
          shape.seam,
        ),
      ),
      split: (Math.max(...xs[0]) + Math.min(...xs[1])) / 2,
    };
  }
  const { halves, split } = splitHalves(boxes, extra);
  const side = (poly: Pt[]) => {
    const x = poly.reduce((s, [px]) => s + px, 0) / poly.length;
    return split === null ? 0 : x < split ? 0 : 1;
  };
  return {
    outlines: halves.map((h, i) => {
      const others = halves.length > 1 ? halves[1 - i].boxes : [];
      const real = traced?.find((poly) => side(poly) === i);
      return real
        ? fromTraced(real, h.boxes, h.circles, others, shape.seam)
        : outline(h.boxes, h.circles, others, shape);
    }),
    split,
  };
}

/** True when `p` is inside the closed polygon (even-odd). */
export function contains(poly: Pt[], [x, y]: Pt): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** SVG path data for an outline. */
export function pathData(poly: Pt[]): string {
  return poly.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + "Z";
}

// ---- the raster --------------------------------------------------------------

/** The grid a half is drawn on: `pad` px around everything in it. */
function grid(boxes: KeyBox[], circles: Circle[], extraPts: Pt[], cell: number, pad: number) {
  let { minX, minY, maxX, maxY } = bounds(boxes);
  for (const c of circles) {
    minX = Math.min(minX, c.cx - c.r);
    minY = Math.min(minY, c.cy - c.r);
    maxX = Math.max(maxX, c.cx + c.r);
    maxY = Math.max(maxY, c.cy + c.r);
  }
  for (const [x, y] of extraPts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const x0 = minX - pad;
  const y0 = minY - pad;
  const W = Math.ceil((maxX - minX + 2 * pad) / cell);
  const H = Math.ceil((maxY - minY + 2 * pad) / cell);
  const at = (i: number, j: number): Pt => [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell];
  return { W, H, at };
}

/** Every key cell grown by `m` (in its own, rotated frame), and every circle. */
function paintKeys(
  g: { W: number; H: number; at: (i: number, j: number) => Pt },
  keys: KeyBox[],
  m: number,
  discs: Circle[],
): Uint8Array {
  const { W, H, at } = g;
  const frames = keys.map((b) => {
    const a = (-b.deg * Math.PI) / 180;
    return { b, cos: Math.cos(a), sin: Math.sin(a) };
  });
  const out = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const [px, py] = at(i, j);
      let hit = false;
      for (const { b, cos, sin } of frames) {
        const dx = px - b.cx;
        const dy = py - b.cy;
        const lx = b.cx + dx * cos - dy * sin;
        const ly = b.cy + dx * sin + dy * cos;
        if (lx >= b.x - m && lx <= b.x + b.w + m && ly >= b.y - m && ly <= b.y + b.h + m) {
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (const c of discs) {
          if (Math.hypot(px - c.cx, py - c.cy) <= c.r + m) {
            hit = true;
            break;
          }
        }
      }
      out[j * W + i] = hit ? 1 : 0;
    }
  }
  return out;
}

/** Distance (px) from `p` to the nearest of `keys` (their 1u cells, rotated)
 *  and `discs`; 0 inside one. Worked out, not rastered, so keys anywhere —
 *  far outside the grid being drawn — still count. */
function distanceTo(keys: KeyBox[], discs: Circle[]): (p: Pt) => number {
  const frames = keys.map((b) => {
    const a = (-b.deg * Math.PI) / 180;
    return { b, cos: Math.cos(a), sin: Math.sin(a) };
  });
  return ([px, py]) => {
    let best = Infinity;
    for (const { b, cos, sin } of frames) {
      const dx = px - b.cx;
      const dy = py - b.cy;
      const lx = b.cx + dx * cos - dy * sin;
      const ly = b.cy + dx * sin + dy * cos;
      const ox = Math.max(b.x - lx, 0, lx - (b.x + b.w));
      const oy = Math.max(b.y - ly, 0, ly - (b.y + b.h));
      best = Math.min(best, Math.hypot(ox, oy));
    }
    for (const c of discs) best = Math.min(best, Math.max(0, Math.hypot(px - c.cx, py - c.cy) - c.r));
    return best;
  };
}

/** Give way to the other half: raise `field` wherever a point is not nearer
 *  our keys than theirs (half the difference of the two distances is how far
 *  past the line between them it lies), less half the seam on each side —
 *  except within `keep` px of our own keys, which stay on our case even where
 *  the layout has one overlap a key of the other half. */
function giveWay(
  field: Float32Array,
  g: { W: number; H: number; at: (i: number, j: number) => Pt },
  ours: KeyBox[],
  circles: Circle[],
  others: KeyBox[],
  seam: number,
  keep = 0,
) {
  if (!others.length) return;
  const toOurs = distanceTo(ours, circles);
  const toTheirs = distanceTo(others, []);
  for (let j = 0; j < g.H; j++) {
    for (let i = 0; i < g.W; i++) {
      const k = j * g.W + i;
      const p = g.at(i, j);
      const ours = toOurs(p);
      if (ours <= keep) continue;
      const past = (ours - toTheirs(p)) / 2 + seam / 2;
      if (past > field[k]) field[k] = past;
    }
  }
}

/** The biggest loop where `field` crosses zero; anything else would be a hole. */
function trace(field: Float32Array, g: { W: number; H: number; at: (i: number, j: number) => Pt }): Pt[] {
  const loops = march(field, g.W, g.H, g.at);
  return loops.reduce((best, l) => (Math.abs(area(l)) > Math.abs(area(best)) ? l : best), loops[0] ?? []);
}

/** The real case (traced) ∪ every key cell ∪ the circles, outer corners of the
 *  cells rounded, then the seam with the other half. */
function fromTraced(real: Pt[], boxes: KeyBox[], circles: Circle[], others: KeyBox[], seam: number): Pt[] {
  const { pad, round, cell } = TRACED;
  const g = grid(boxes, circles, real, cell, pad + round + 4 * cell);
  const mask = paintKeys(g, boxes, pad, circles);
  for (let j = 0; j < g.H; j++) {
    for (let i = 0; i < g.W; i++) {
      if (!mask[j * g.W + i] && contains(real, g.at(i, j))) mask[j * g.W + i] = 1;
    }
  }
  // open by `round`: shrink, then the distance to what is left, less `round`
  const core = threshold(edt(invert(mask), g.W, g.H), (d) => d * cell > round);
  const toCore = edt(core, g.W, g.H);
  const field = new Float32Array(g.W * g.H);
  for (let k = 0; k < field.length; k++) field[k] = toCore[k] * cell - round;
  giveWay(field, g, boxes, circles, others, seam, pad);
  return trace(field, g);
}

function outline(boxes: KeyBox[], circles: Circle[], others: KeyBox[], s: CaseShape): Pt[] {
  const { cell } = s;
  const g = grid(boxes, circles, [], cell, s.margin + s.close + s.round + 4 * cell);
  const { W, H } = g;

  // 1. paint: each key cell grown by the margin (in its own, rotated frame)
  const mask = paintKeys(g, boxes, s.margin, circles);

  // 2. close: grow, then shrink
  const grown = threshold(edt(mask, W, H), (d) => d * cell <= s.close);
  const closed = threshold(edt(invert(grown), W, H), (d) => d * cell > s.close);

  // 3. bridge short horizontal gaps, row by row
  const span = Math.floor(s.span / cell);
  for (let j = 0; j < H; j++) {
    let lastEnd = -1;
    for (let i = 0; i < W; i++) {
      if (!closed[j * W + i]) continue;
      if (lastEnd >= 0 && i - lastEnd - 1 > 0 && i - lastEnd - 1 <= span) {
        for (let k = lastEnd + 1; k < i; k++) closed[j * W + k] = 1;
      }
      lastEnd = i;
    }
  }

  // 4. open: shrink by `round`, then the distance to what is left, less
  //    `round`, is the field whose zero line is the rounded outline
  const core = threshold(edt(invert(closed), W, H), (d) => d * cell > s.round);
  const toCore = edt(core, W, H);
  const field = new Float32Array(W * H);
  for (let k = 0; k < field.length; k++) field[k] = toCore[k] * cell - s.round;

  // 5. give way to the other half
  giveWay(field, g, boxes, circles, others, s.seam);
  return trace(field, g);
}

function invert(m: Uint8Array): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let k = 0; k < m.length; k++) out[k] = m[k] ? 0 : 1;
  return out;
}

function threshold(d: Float32Array, keep: (d: number) => boolean): Uint8Array {
  const out = new Uint8Array(d.length);
  for (let k = 0; k < d.length; k++) out[k] = keep(d[k]) ? 1 : 0;
  return out;
}

function area(poly: Pt[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  }
  return a / 2;
}

const INF = 1e20;

/** Euclidean distance (in cells) from every cell to the nearest cell set in
 *  `target` — Felzenszwalb & Huttenlocher's two-pass squared transform. */
function edt(target: Uint8Array, W: number, H: number): Float32Array {
  const n = Math.max(W, H);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const g = new Float64Array(W * H);
  for (let k = 0; k < g.length; k++) g[k] = target[k] ? 0 : INF;
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < H; j++) f[j] = g[j * W + i];
    dt1(f, H, d, v, z);
    for (let j = 0; j < H; j++) g[j * W + i] = d[j];
  }
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) f[i] = g[j * W + i];
    dt1(f, W, d, v, z);
    for (let i = 0; i < W; i++) g[j * W + i] = d[i];
  }
  const out = new Float32Array(W * H);
  for (let k = 0; k < out.length; k++) out[k] = Math.sqrt(g[k]);
  return out;
}

function dt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Closed loops where `field` crosses zero (negative = inside), as points
 *  interpolated along the grid edges. The grid's border is always outside, so
 *  every loop closes. */
function march(field: Float32Array, W: number, H: number, at: (i: number, j: number) => Pt): Pt[][] {
  const inside = (i: number, j: number) => field[j * W + i] < 0;
  // an edge is named by its lower-left grid point and its direction
  const hId = (i: number, j: number) => 2 * (j * W + i); // (i,j)-(i+1,j)
  const vId = (i: number, j: number) => 2 * (j * W + i) + 1; // (i,j)-(i,j+1)
  const point = (id: number): Pt => {
    const base = id >> 1;
    const i = base % W;
    const j = (base - i) / W;
    const [i2, j2] = id & 1 ? [i, j + 1] : [i + 1, j];
    const a = field[j * W + i];
    const b = field[j2 * W + i2];
    const t = a / (a - b);
    const [ax, ay] = at(i, j);
    const [bx, by] = at(i2, j2);
    return [ax + (bx - ax) * t, ay + (by - ay) * t];
  };
  const next = new Map<number, number>();
  const link = (a: number, b: number) => next.set(a, b);
  for (let j = 0; j < H - 1; j++) {
    for (let i = 0; i < W - 1; i++) {
      // corners: 0 = (i,j) top-left, 1 = (i+1,j), 2 = (i+1,j+1), 3 = (i,j+1)
      const c =
        (inside(i, j) ? 1 : 0) |
        (inside(i + 1, j) ? 2 : 0) |
        (inside(i + 1, j + 1) ? 4 : 0) |
        (inside(i, j + 1) ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const top = hId(i, j);
      const right = vId(i + 1, j);
      const bottom = hId(i, j + 1);
      const left = vId(i, j);
      // Each segment runs with the inside on its right, so loops chain up.
      const centre =
        (field[j * W + i] + field[j * W + i + 1] + field[(j + 1) * W + i + 1] + field[(j + 1) * W + i]) / 4 < 0;
      switch (c) {
        case 1: link(left, top); break;
        case 2: link(top, right); break;
        case 3: link(left, right); break;
        case 4: link(right, bottom); break;
        case 5: centre ? (link(left, bottom), link(right, top)) : (link(left, top), link(right, bottom)); break;
        case 6: link(top, bottom); break;
        case 7: link(left, bottom); break;
        case 8: link(bottom, left); break;
        case 9: link(bottom, top); break;
        case 10: centre ? (link(top, left), link(bottom, right)) : (link(top, right), link(bottom, left)); break;
        case 11: link(bottom, right); break;
        case 12: link(right, left); break;
        case 13: link(right, top); break;
        case 14: link(top, left); break;
      }
    }
  }
  const loops: Pt[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: Pt[] = [];
    let e: number | undefined = start;
    while (e !== undefined && !seen.has(e)) {
      seen.add(e);
      loop.push(point(e));
      e = next.get(e);
    }
    if (loop.length > 2) loops.push(loop);
  }
  return loops;
}
