"""roBa physical layout + case outline from the roBa PCBs (kumamuk-git/roBa,
pcb/v2/roBa_{L,R}/roba_{L,R}.kicad_pcb). Read-only.

Usage (from cli/ui; the PCB files are not in the repo, their paths are arguments):
  python3 -I demo/kicad_layout.py <roba_L.kicad_pcb> <roba_R.kicad_pcb> <current roBa.dtsi> <out-dir>
      [wall_mm] [--ts src/caseOutline.ts]

Writes to <out-dir>:
  keys.dtsi    the `keys = ... ;` block, same order as the current dtsi
  roBa.dtsi    the current dtsi with that block swapped in
  layout.json  per key: pos, KiCad ref, x y r rx ry (dtsi units), move from current
  outline.json per half: the Edge.Cuts loop in dtsi units (line / arc segments)
and, with --ts, the case zmkrt ui draws for the roBa (src/caseOutline.ts):
each half's Edge.Cuts loop, the wall, and the right half's trackball bay
closed (its walls on Edge.Cuts plus a straight line across its mouth).

Frame (dtsi units, 100 = 1u = 19.05 mm): the left half's Q column centre at
x 50, the E key's centre at y 50 (so E's top is y 0, as before). The right
half's I column centre keeps the right half where it is now (I's top at y 0),
then moves right by whole units until the two cases (outline + wall) are at
least 0.1u apart. Each key is matched to the current dtsi by nearest centre.
Run again on the dtsi this wrote, the right half is already there (it moves
+0): keys.dtsi, roBa.dtsi, outline.json and the --ts file come out the same;
layout.json records that +0 and the keys' moves from that dtsi instead.
"""
import json
import math
import re
import sys
from pathlib import Path

U = 19.05


def blocks(text, head):
    pat = re.compile(r"\(" + head + r"\s")
    i = 0
    while True:
        m = pat.search(text, i)
        if not m:
            return
        i = m.start()
        depth = 0
        for j in range(i, len(text)):
            if text[j] == "(":
                depth += 1
            elif text[j] == ")":
                depth -= 1
                if depth == 0:
                    yield text[i:j + 1]
                    i = j + 1
                    break


NUM = r"(-?[\d.]+)"


def parse(path):
    text = Path(path).read_text(encoding="utf-8")
    sw = []
    for fp in blocks(text, "footprint"):
        name = re.match(r'\(footprint "([^"]+)"', fp).group(1)
        if not re.search(r"SW_MX|EC12|Choc", name):
            continue
        at = re.search(r"\(at " + NUM + " " + NUM + r"(?: " + NUM + r")?\)", fp)
        ref = re.search(r'\(property "Reference" "([^"]+)"', fp).group(1)
        sw.append({"ref": ref, "fp": name, "X": float(at.group(1)), "Y": float(at.group(2)),
                   "rot": float(at.group(3) or 0)})
    edges = []
    for kind in ("gr_line", "gr_arc"):
        for b in blocks(text, kind):
            if '"Edge.Cuts"' in b:
                pts = {k: (float(x), float(y)) for k, x, y in
                       re.findall(r"\((start|mid|end) " + NUM + " " + NUM + r"\)", b)}
                edges.append({"kind": kind, **pts})
    others = [b for k in ("gr_rect", "gr_circle", "gr_poly", "gr_curve") for b in blocks(text, k)
              if '"Edge.Cuts"' in b]
    assert not others, f"{path}: Edge.Cuts shapes this script does not read: {len(others)}"
    return sw, edges


def key(p):
    return (round(p[0], 2), round(p[1], 2))


def chain(edges):
    """One closed loop of segments, oriented, as [(kind, a, b, mid)]."""
    segs = [(e["kind"], e["start"], e["end"], e.get("mid")) for e in edges]
    used, out = [False] * len(segs), []
    i, cur = 0, segs[0][1]
    while True:
        used[i] = True
        kind, a, b, mid = segs[i]
        fwd = key(a) == key(cur)
        nxt = b if fwd else a
        out.append((kind, cur, nxt, mid))
        cur = nxt
        cand = [j for j in range(len(segs)) if not used[j] and key(cur) in (key(segs[j][1]), key(segs[j][2]))]
        if not cand:
            break
        i = cand[0]
    assert all(used), "Edge.Cuts is more than one loop"
    assert key(cur) == key(out[0][1]), "Edge.Cuts loop does not close"
    return out


def circle(a, m, b):
    (ax, ay), (mx, my), (bx, by) = a, m, b
    d = 2 * (ax * (my - by) + mx * (by - ay) + bx * (ay - my))
    ux = ((ax**2 + ay**2) * (my - by) + (mx**2 + my**2) * (by - ay) + (bx**2 + by**2) * (ay - my)) / d
    uy = ((ax**2 + ay**2) * (bx - mx) + (mx**2 + my**2) * (ax - bx) + (bx**2 + by**2) * (mx - ax)) / d
    return ux, uy, math.hypot(ax - ux, ay - uy)


def sample(loop, f, n=12):
    """The loop as a polyline in dtsi units (arcs sampled), for distances."""
    pts = []
    for kind, a, b, m in loop:
        if kind == "gr_line":
            pts.append(f(a))
            continue
        ux, uy, r = circle(a, m, b)
        t0, tm, t1 = (math.atan2(p[1] - uy, p[0] - ux) for p in (a, m, b))
        def norm(t):
            return (t - t0) % (2 * math.pi)
        span = norm(t1)
        if not (norm(tm) < span):  # the arc runs the other way round
            span -= 2 * math.pi
        for k in range(n):
            t = t0 + span * k / n
            pts.append(f((ux + r * math.cos(t), uy + r * math.sin(t))))
    return pts


def seg_dist(p, a, b):
    ax, ay, bx, by = *a, *b
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy or 1)))
    return math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy)


def poly_dist(P, Q):
    return min(min(seg_dist(p, Q[i], Q[(i + 1) % len(Q)]) for i in range(len(Q))) for p in P)


# The right PCB's trackball bay opens downwards between these two Edge.Cuts
# vertices (KiCad mm). The case closes it with a straight line across.
BAY_MOUTH_R = ((132.31, 140.63), (187.63, 142.36))


def bay(loop, mouth):
    """The bay of `loop` between the two `mouth` vertices — the shorter way
    round — closed by a straight line: [(kind, a, b, mid)], KiCad mm."""
    at = []
    for m in mouth:
        hits = [i for i, (_, a, _, _) in enumerate(loop) if math.hypot(a[0] - m[0], a[1] - m[1]) < 0.01]
        assert len(hits) == 1, f"the bay's mouth {m} is not a vertex of Edge.Cuts: the PCB changed?"
        at.append(hits[0])
    n = len(loop)

    def run(i, j):
        return [loop[k % n] for k in range(i, i + (j - i) % n)]

    def length(segs):
        return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for _, a, b, _ in segs)

    walls = min(run(at[0], at[1]), run(at[1], at[0]), key=length)
    return walls + [("gr_line", walls[-1][2], walls[0][1], None)]


def ts_out(path, wall, halves):
    """src/caseOutline.ts: `halves` = [(edge, fills)] of [(kind, a, b, mid)] in
    dtsi units. Three decimals (0.02 mm), never -0, so a re-run is the same file."""
    def num(v):
        r = round(v, 3)
        return f"{0.0 if r == 0 else r:.3f}".rstrip("0").rstrip(".")

    def pt(p):
        return f"[{num(p[0])}, {num(p[1])}]"

    def seg(kind, a, b, m):
        if kind == "gr_line":
            return f'{{ kind: "line", from: {pt(a)}, to: {pt(b)} }}'
        return f'{{ kind: "arc", from: {pt(a)}, mid: {pt(m)}, to: {pt(b)} }}'

    def loop(segs, ind):
        return "[\n" + "".join(f"{ind}  {seg(*s)},\n" for s in segs) + f"{ind}]"

    body = ",\n".join(
        "    {\n"
        f"      edge: {loop(edge, '      ')},\n"
        f"      fills: [{', '.join(loop(f, '      ') for f in fills)}],\n"
        "    }"
        for edge, fills in halves
    )
    Path(path).write_text(
        "// Generated by demo/kicad_layout.py (`--ts src/caseOutline.ts`) — do not edit.\n"
        "// The roBa's case, from the outline (Edge.Cuts) of its PCBs: kumamuk-git/roBa,\n"
        "// pcb/v2 (roba_L / roba_R .kicad_pcb), GPL-3.0 — https://github.com/kumamuk-git/roBa\n"
        "// In layout units (100 = 1u = 19.05 mm), in the frame of the firmware's physical\n"
        "// layout the same script writes. `wall` is the case's rim past the PCB's edge\n"
        "// (2.5 mm). The right half's `fills` close its trackball bay: the bay's walls on\n"
        "// Edge.Cuts and a straight line across its mouth.\n"
        'import type { PcbCase } from "./pcbCase";\n\n'
        f"export const ROBA_CASE: PcbCase = {{\n  wall: {num(wall)},\n  halves: [\n{body},\n  ],\n}};\n",
        encoding="utf-8",
    )


def main(pl, pr, dtsi_path, out, wall_mm=2.5, ts=None):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    swL, edL = parse(pl)
    swR, edR = parse(pr)
    ref = {h: {s["ref"]: s for s in sw} for h, sw in (("L", swL), ("R", swR))}
    # frames
    qx, ey = ref["L"]["SW1"]["X"], ref["L"]["SW9"]["Y"]
    ix, iy = ref["R"]["SW9"]["X"], ref["R"]["SW9"]["Y"]
    dtsi = Path(dtsi_path).read_text(encoding="utf-8")
    rows = re.findall(r"key_physical_attrs\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\(?(-?\d+)\)?\s+(\d+)\s+(\d+)", dtsi)
    cur = []
    for w, h, x, y, r, rx, ry in rows:
        x, y, r, rx, ry = int(x), int(y), int(r), int(rx), int(ry)
        # current centre, after its rotation about (rx, ry) (or about (x, y) when rx = ry = 0)
        ox, oy = (rx, ry) if (rx or ry) else (x, y)
        c, s = math.cos(math.radians(r / 100)), math.sin(math.radians(r / 100))
        px, py = x + 50 - ox, y + 50 - oy
        cur.append((ox + px * c - py * s, oy + px * s + py * c))
    i_now = [i for i, (cx, cy) in enumerate(cur) if cy < 60 and cx > 900]
    i_centre_x = min(cur[i][0] for i in i_now if abs(cur[i][1] - 50) < 5)  # the right half's top key = I

    wall = wall_mm / U * 100

    def fL(p):
        return (50 + (p[0] - qx) / U * 100, 50 + (p[1] - ey) / U * 100)

    def fR_at(shift):
        return lambda p: (i_centre_x + shift + (p[0] - ix) / U * 100, 50 + (p[1] - iy) / U * 100)

    loopL, loopR = chain(edL), chain(edR)
    polyL = sample(loopL, fL)
    shift = 0
    while poly_dist(polyL, sample(loopR, fR_at(shift))) < 2 * wall + 10:
        shift += 1
    fR = fR_at(shift)

    keys = []
    # Matched with the right half where it is now (shift 0); written out shifted.
    for h, f in (("L", fL), ("R", fR_at(0))):
        for s in ref[h].values():
            cx, cy = f((s["X"], s["Y"]))
            rot = (-s["rot"]) % 360
            rot = 0.0 if abs(rot - 180) < 1e-6 or abs(rot) < 1e-6 or abs(rot - 360) < 1e-6 else (rot if rot < 180 else rot - 360)
            keys.append({"half": h, "ref": s["ref"], "fp": s["fp"].split(":")[-1], "cx": cx, "cy": cy, "deg": rot})
    # match to the current order by nearest centre
    layout, taken = [], set()
    for pos, (ccx, ccy) in enumerate(cur):
        best = min((k for k in keys if (k["half"], k["ref"]) not in taken),
                   key=lambda k: math.hypot(k["cx"] - ccx, k["cy"] - ccy))
        taken.add((best["half"], best["ref"]))
        move = math.hypot(best["cx"] - ccx, best["cy"] - ccy)
        cx, cy = round(best["cx"] + (shift if best["half"] == "R" else 0)), round(best["cy"])
        r = round(best["deg"] * 100)
        rx, ry = (cx, cy) if r else (0, 0)
        layout.append({"pos": pos, **{k: best[k] for k in ("half", "ref", "fp")},
                       "x": cx - 50, "y": cy - 50, "r": r, "rx": rx, "ry": ry, "move": round(move, 1)})
    assert len(taken) == len(keys) == len(cur), (len(taken), len(keys), len(cur))
    worst = max(l["move"] for l in layout)
    assert worst < 15, f"a key is {worst} units from its current place: the matching is suspect"

    # keys block, in the current file's line layout (blank lines kept)
    old_block = re.search(r"keys\s*//[^\n]*\n(.*?);", dtsi, re.S)
    it = iter(layout)
    lines = []
    for line in old_block.group(1).split("\n"):
        m = re.match(r"(\s*)([=,]) <&key_physical_attrs", line)
        if not m:
            lines.append(line)
            continue
        k = next(it)
        rs = f"({k['r']})" if k["r"] < 0 else str(k["r"])
        lines.append(f"{m.group(1)}{m.group(2)} <&key_physical_attrs 100 100 {k['x']:>4} {k['y']:>4} {rs:>7} {k['rx']:>5} {k['ry']:>5}>")
    block = "\n".join(lines)
    (out / "keys.dtsi").write_text(block + ";\n", encoding="utf-8")
    (out / "roBa.dtsi").write_text(dtsi.replace(old_block.group(1), block, 1), encoding="utf-8")
    (out / "layout.json").write_text(json.dumps({"right_shift": shift, "keys": layout}, indent=1), encoding="utf-8")

    def seg_out(loop, f):
        res = []
        for kind, a, b, m in loop:
            s = {"kind": "line" if kind == "gr_line" else "arc", "from": f(a), "to": f(b)}
            if kind == "gr_arc":
                s["mid"] = f(m)
            res.append(s)
        return res
    (out / "outline.json").write_text(json.dumps({"units": "dtsi (100 = 1u)", "wall": wall,
                                                  "L": seg_out(loopL, fL), "R": seg_out(loopR, fR)}, indent=1),
                                      encoding="utf-8")
    if ts:
        def mapped(loop, f):
            return [(kind, f(a), f(b), f(m) if m else None) for kind, a, b, m in loop]
        ts_out(ts, wall, [(mapped(loopL, fL), []), (mapped(loopR, fR), [mapped(bay(loopR, BAY_MOUTH_R), fR)])])
        print(f"wrote {ts}")
    print(f"right half moved +{shift}; largest key move (before that shift) {worst} units; wall {wall:.1f} units")
    for l in layout:
        print(l)


if __name__ == "__main__":
    args = sys.argv[1:]
    ts = None
    if "--ts" in args:
        i = args.index("--ts")
        ts = args[i + 1]
        del args[i:i + 2]
    if len(args) < 4:
        sys.exit(__doc__)
    main(*args[:4], *(float(a) for a in args[4:5]), ts=ts)
