import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fixture from "../demo/roba.json";
import { ROBA_CASE } from "./caseOutline";
import { ROBA_TRACKBALL } from "./caseTrackball";
import Keyboard, { Plates } from "./components/Keyboard";
import MiniBoard from "./components/MiniBoard";
import { DECOR, decorFor } from "./decor";
import { corners, toBoxes, UNIT } from "./geometry";
import { arcCircle, pcbBounds, sampleSegs, segPath, type PcbCase, type Pt, type Seg } from "./pcbCase";
import { contains } from "./silhouette";
import type { Behavior, Layer, LayoutKey } from "./types";

// The roBa as the demo fixture has it (the firmware's layout, from the same
// PCBs) and its case, generated from the PCBs' Edge.Cuts (caseOutline.ts).
// Everything here in layout units (100 = 1u = 19.05 mm).
const MM = 100 / 19.05;
const { wall, halves } = ROBA_CASE;
const [L, R] = halves;
const keys = toBoxes(fixture.state.layout.keys).map((b) => ({
  pos: b.pos,
  cell: corners(b).map(([x, y]): Pt => [x / UNIT, y / UNIT]),
}));

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const edgeDist = (poly: Pt[], p: Pt) => Math.min(...poly.map((a, i) => segDist(p, a, poly[(i + 1) % poly.length])));
/** How far `p` lies outside a half's PCB shape (its edge and its fills); 0 inside. */
const beyond = (h: typeof L, p: Pt) => {
  const loops = [h.edge, ...h.fills].map((l) => sampleSegs(l, 24));
  return loops.some((l) => contains(l, p)) ? 0 : Math.min(...loops.map((l) => edgeDist(l, p)));
};
/** Points every ~2 units along a closed polygon. */
const along = (poly: Pt[]): Pt[] =>
  poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    return Array.from({ length: n }, (_, k): Pt => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });
const xs = (h: typeof L) => sampleSegs(h.edge).map(([x]) => x);
const split = (Math.max(...xs(L)) + Math.min(...xs(R))) / 2;
const halfOf = (cell: Pt[]) => (cell.reduce((s, [x]) => s + x, 0) / 4 < split ? L : R);

const layers = fixture.state.keymap.layers as unknown as Layer[];
const behaviors = fixture.state.behaviors as unknown as Behavior[];
const none = () => {};
/** The board and the 小窓 for `layout`, each looking its decor up as the app does. */
function screens(layout: { name: string; keys: LayoutKey[] }): Record<string, Document> {
  const html = {
    board: renderToStaticMarkup(
      <Keyboard
        layout={layout}
        layer={layers[0]}
        base={layers[0]}
        selection={null}
        onSelect={none}
        combos={[]}
        showCombos={false}
        encoder={null}
        decor={decorFor(layout)}
        hoverCombo={null}
        onHoverCombo={none}
        onTrackball={none}
        activators={[]}
        behaviors={behaviors}
        keycodes={fixture.state.keycodes}
        layers={layers}
        macros={null}
      />,
    ),
    小窓: renderToStaticMarkup(<MiniBoard layout={layout} layer={layers[0]} base={layers[0]} behaviors={behaviors} />),
  };
  return Object.fromEntries(
    Object.entries(html).map(([k, v]) => [k, new DOMParser().parseFromString(v, "text/html")]),
  );
}
/** The screen's viewBox holds the whole case, wall included. */
function expectRoomFor(pcb: PcbCase, doc: Document, name: string) {
  const [vx, vy, vw, vh] = doc.querySelector("svg")!.getAttribute("viewBox")!.split(" ").map(Number);
  const b = pcbBounds(pcb);
  expect(vx, name).toBeLessThanOrEqual(b.minX * UNIT);
  expect(vy, name).toBeLessThanOrEqual(b.minY * UNIT);
  expect(vx + vw, name).toBeGreaterThanOrEqual(b.maxX * UNIT);
  expect(vy + vh, name).toBeGreaterThanOrEqual(b.maxY * UNIT);
}

/** Where SVG draws an arc command (endpoint parameterisation, SVG 1.1 F.6.5,
 *  circles only): its centre, and the angles it sweeps through. */
function svgArc(from: Pt, to: Pt, r: number, large: number, sweep: number) {
  const hx = (from[0] - to[0]) / 2;
  const hy = (from[1] - to[1]) / 2;
  const h2 = hx * hx + hy * hy;
  const k = Math.sqrt(Math.max(0, (r * r - h2) / h2)) * (large !== sweep ? 1 : -1);
  const cx = k * hy + (from[0] + to[0]) / 2;
  const cy = -k * hx + (from[1] + to[1]) / 2;
  const t0 = Math.atan2(from[1] - cy, from[0] - cx);
  let dt = Math.atan2(to[1] - cy, to[0] - cx) - t0;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  return { cx, cy, t0, dt };
}

describe("the roBa's case, from its PCB", () => {
  it("is each PCB's Edge.Cuts: one closed loop of lines and arcs per half", () => {
    for (const loop of [L.edge, R.edge, ...L.fills, ...R.fills]) {
      loop.forEach((s, i) => expect(s.from, `segment ${i}`).toEqual(loop[(i + loop.length - 1) % loop.length].to));
    }
    const count = (loop: Seg[], kind: Seg["kind"]) => loop.filter((s) => s.kind === kind).length;
    expect([L.edge.length, count(L.edge, "line"), count(L.edge, "arc")]).toEqual([52, 26, 26]);
    expect([R.edge.length, count(R.edge, "line"), count(R.edge, "arc")]).toEqual([51, 25, 26]);
    expect(L.fills).toHaveLength(0);
    expect(R.fills).toHaveLength(1);
  });

  it("has KiCad's arcs: corners of 0.5 and 1 mm, bends of 2-4 mm, none past a quarter turn", () => {
    const arcs = [...L.edge, ...R.edge].filter((s) => s.kind === "arc");
    // to 0.1 mm: the shallow bends' three points lie close together, so the
    // three decimals they are written with move their radius by ~0.03 mm
    const radii = new Set(arcs.map((s) => Math.round((arcCircle(s).r / MM) * 10) / 10));
    expect([...radii].sort((a, b) => a - b)).toEqual([0.5, 1, 2, 3, 4]);
    for (const s of arcs) {
      const { cx, cy, r } = arcCircle(s);
      const turn = Math.abs(Math.atan2(s.to[1] - cy, s.to[0] - cx) - Math.atan2(s.from[1] - cy, s.from[0] - cx));
      expect(Math.min(turn, 2 * Math.PI - turn), `arc at ${s.from}`).toBeLessThanOrEqual(Math.PI / 2 + 0.01);
      expect(r).toBeGreaterThan(0);
    }
  });

  it("draws each arc through KiCad's mid point (read back the way SVG reads it)", () => {
    for (const loop of [L.edge, R.edge, ...R.fills]) {
      const d = segPath(loop);
      const cmds = [...d.matchAll(/([MLA])([^MLAZ]*)/g)].map((m) => [m[1], m[2].trim().split(/[ ,]+/).map(Number)] as const);
      expect(cmds).toHaveLength(loop.length + 1);
      loop.forEach((s, i) => {
        const [cmd, args] = cmds[i + 1];
        expect(cmd).toBe(s.kind === "line" ? "L" : "A");
        if (s.kind !== "arc") return;
        const [r, , , large, sweep, x, y] = args;
        const a = svgArc(s.from, [x, y], r, large, sweep);
        // a flipped flag puts SVG's centre on the other side of the chord:
        // the mid point then lies off that circle (inside it, for these arcs)
        expect(Math.abs(Math.hypot(s.mid[0] - a.cx, s.mid[1] - a.cy) - r), `arc ${i}: mid on its circle`).toBeLessThan(0.05);
        let tm = Math.atan2(s.mid[1] - a.cy, s.mid[0] - a.cx) - a.t0;
        if (a.dt > 0 && tm < 0) tm += 2 * Math.PI;
        if (a.dt < 0 && tm > 0) tm -= 2 * Math.PI;
        expect(tm / a.dt, `arc ${i}: mid within the sweep`).toBeGreaterThan(0);
        expect(tm / a.dt, `arc ${i}: mid within the sweep`).toBeLessThan(1);
      });
    }
  });

  it("holds every key: each 1u cell within the wall of its half's PCB edge", () => {
    expect(keys).toHaveLength(43);
    let worst = 0;
    for (const { pos, cell } of keys) {
      const h = halfOf(cell);
      for (const p of along(cell)) {
        const d = beyond(h, p);
        expect(d, `pos ${pos} at ${p}`).toBeLessThanOrEqual(wall);
        worst = Math.max(worst, d);
      }
    }
    // the PCB's edge runs a little inside the 1u cells (about 1.3 mm at most)
    expect(worst).toBeGreaterThan(0);
  });

  it("takes the trackball into the closed bay; only its bottom shows past the mouth", () => {
    const { cx, cy, r } = ROBA_TRACKBALL;
    const [bay] = R.fills;
    expect(contains(sampleSegs(bay, 24), [cx, cy])).toBe(true);
    // the straight line across the bay's mouth closes the fill
    const mouth = bay[bay.length - 1];
    expect(mouth.kind).toBe("line");
    const below = ([x, y]: Pt) => {
      const [[x1, y1], [x2, y2]] = [mouth.from, mouth.to];
      return y > y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
    };
    for (let a = 0; a < 360; a += 3) {
      const p: Pt = [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
      if (beyond(R, p) > wall) expect(below(p), `ball rim at ${a}°`).toBe(true);
    }
  });

  it("keeps the two halves' cases (edge + wall) at least 0.1u apart", () => {
    const [l, r] = [sampleSegs(L.edge, 24), sampleSegs(R.edge, 24)];
    const gap = Math.min(...l.map((p) => edgeDist(r, p)), ...r.map((p) => edgeDist(l, p)));
    expect(gap - 2 * wall).toBeGreaterThanOrEqual(10);
  });

  it("is drawn as the PCB is: each loop filled and grown by the wall, joins round", () => {
    const html = renderToStaticMarkup(
      <svg>
        <Plates boxes={[]} extra={[]} pcb={ROBA_CASE} />
      </svg>,
    );
    const doc = new DOMParser().parseFromString(html, "image/svg+xml");
    const plates = Array.from(doc.querySelectorAll("[data-plate]"));
    expect(plates).toHaveLength(2);
    plates.forEach((g, i) => {
      expect(g.getAttribute("class")).toBe("plate");
      expect(Number(g.getAttribute("stroke-width"))).toBeCloseTo(2 * wall * UNIT, 6);
      expect(g.getAttribute("stroke-linejoin")).toBe("round");
      const loops = [halves[i].edge, ...halves[i].fills];
      expect(Array.from(g.querySelectorAll("path")).map((p) => p.getAttribute("d"))).toEqual(
        loops.map((l) => segPath(l, UNIT)),
      );
    });
  });

  it("is drawn on the board and in the 小窓 alike, with room in each for the wall", () => {
    for (const [name, doc] of Object.entries(screens(fixture.state.layout))) {
      const paths = Array.from(doc.querySelectorAll("[data-plate] path")).map((p) => p.getAttribute("d"));
      expect(paths, name).toEqual([L.edge, R.edge, ...R.fills].map((l) => segPath(l, UNIT)));
      expectRoomFor(ROBA_CASE, doc, name);
    }
  });

  it("makes room on the board and in the 小窓 for a case reaching far past the keys", () => {
    // the roBa's case happens to fit in the padding round its keys and ball;
    // this one does not, so only folding the case into the viewBox keeps it
    const layout = {
      name: "Wide",
      keys: [0, 1].map((pos) => ({ pos, x: pos * 100, y: 0, w: 100, h: 100, r: 0, rx: 0, ry: 0 })),
    };
    const line = (from: Pt, to: Pt): Seg => ({ kind: "line", from, to });
    const corner: Pt[] = [[-300, -200], [500, -200], [500, 400], [-300, 400]];
    const pcb: PcbCase = { wall: 13, halves: [{ edge: corner.map((p, i) => line(p, corner[(i + 1) % 4])), fills: [] }] };
    DECOR["Wide:2"] = { encoders: [], pcb };
    try {
      for (const [name, doc] of Object.entries(screens(layout))) expectRoomFor(pcb, doc, name);
    } finally {
      delete DECOR["Wide:2"];
    }
  });
});
