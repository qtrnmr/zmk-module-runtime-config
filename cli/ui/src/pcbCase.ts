/**
 * A case drawn from a PCB's outline (KiCad's Edge.Cuts): closed loops of
 * straight lines and circular arcs, in layout units (1/100 key). It is drawn
 * the way the outline is: each loop filled, then grown by `wall` with a
 * stroke of the same colour twice that wide, joins rounded — the rim of the
 * real case, which also closes any slot in the PCB narrower than twice the
 * wall. The data is generated (src/caseOutline.ts, demo/kicad_layout.py);
 * layouts without it get the generated case of silhouette.ts.
 */
export type Pt = [number, number];

export type Seg =
  | { kind: "line"; from: Pt; to: Pt }
  | { kind: "arc"; from: Pt; mid: Pt; to: Pt };

export interface PcbHalf {
  /** The PCB's outline: one closed loop, each segment starting where the last ended. */
  edge: Seg[];
  /** More closed loops drawn the same way (the roBa's trackball bay, closed). */
  fills: Seg[][];
}

export interface PcbCase {
  /** How far the case reaches past the PCB's edge. */
  wall: number;
  halves: PcbHalf[];
}

/** The circle through an arc's three points. */
export function arcCircle(s: { from: Pt; mid: Pt; to: Pt }): { cx: number; cy: number; r: number } {
  const [[ax, ay], [mx, my], [bx, by]] = [s.from, s.mid, s.to];
  const d = 2 * (ax * (my - by) + mx * (by - ay) + bx * (ay - my));
  const a2 = ax * ax + ay * ay;
  const m2 = mx * mx + my * my;
  const b2 = bx * bx + by * by;
  const cx = (a2 * (my - by) + m2 * (by - ay) + b2 * (ay - my)) / d;
  const cy = (a2 * (bx - mx) + m2 * (ax - bx) + b2 * (mx - ax)) / d;
  return { cx, cy, r: Math.hypot(ax - cx, ay - cy) };
}

/** How far an arc turns from `from` to `to` through `mid`, in radians:
 *  positive the way angles grow (clockwise on screen, y down). */
export function arcSpan(s: { from: Pt; mid: Pt; to: Pt }): number {
  const { cx, cy } = arcCircle(s);
  const angle = ([x, y]: Pt) => Math.atan2(y - cy, x - cx);
  const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const t0 = angle(s.from);
  const span = turn(angle(s.to) - t0);
  return turn(angle(s.mid) - t0) < span ? span : span - 2 * Math.PI;
}

const f = (v: number) => (Math.round(v * 100) / 100).toString();

/** SVG path data for a closed loop, scaled by `k` (layout units → px). */
export function segPath(segs: Seg[], k = 1): string {
  if (!segs.length) return "";
  const [x0, y0] = segs[0].from;
  let d = `M${f(x0 * k)},${f(y0 * k)}`;
  for (const s of segs) {
    const [x, y] = s.to;
    if (s.kind === "line") {
      d += ` L${f(x * k)},${f(y * k)}`;
      continue;
    }
    const r = arcCircle(s).r * k;
    const span = arcSpan(s);
    d += ` A${f(r)},${f(r)} 0 ${Math.abs(span) > Math.PI ? 1 : 0} ${span > 0 ? 1 : 0} ${f(x * k)},${f(y * k)}`;
  }
  return `${d} Z`;
}

/** A closed loop as a polygon (its arcs cut into `perArc` straight pieces). */
export function sampleSegs(segs: Seg[], perArc = 12): Pt[] {
  const out: Pt[] = [];
  for (const s of segs) {
    out.push(s.from);
    if (s.kind === "line") continue;
    const { cx, cy, r } = arcCircle(s);
    const t0 = Math.atan2(s.from[1] - cy, s.from[0] - cx);
    const span = arcSpan(s);
    for (let i = 1; i < perArc; i++) {
      const t = t0 + (span * i) / perArc;
      out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
  }
  return out;
}

/** Everything the case covers, wall included, in layout units. */
export function pcbBounds(c: PcbCase): { minX: number; minY: number; maxX: number; maxY: number } {
  const all = c.halves.flatMap((h) => [h.edge, ...h.fills].flatMap((loop) => sampleSegs(loop)));
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  return {
    minX: Math.min(...xs) - c.wall,
    minY: Math.min(...ys) - c.wall,
    maxX: Math.max(...xs) + c.wall,
    maxY: Math.max(...ys) + c.wall,
  };
}
