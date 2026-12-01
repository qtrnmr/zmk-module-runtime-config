#!/usr/bin/env node
/**
 * The roBa's case outline, traced from a photo of the real board (both
 * halves, from straight above) and carried into layout units.
 *
 * The photo is not in the repo; its path is an argument. What is here is
 * what was read off it, in its pixels (800 x 600): the centres of the keys
 * that are not rotated, and points along the edge of each half's case. Each
 * half lies on the desk on its own (any gap, any angle), so each gets its own
 * similarity transform (scale + rotation + shift), fitted by least squares
 * from the photo's key centres to the firmware layout's.
 *
 *   node demo/trace-case.mjs fit
 *       print the fit and its residuals; write src/caseOutline.ts
 *   node demo/trace-case.mjs view <photo> <out.png> <x> <y> <w> <h> [scale]
 *       a crop of the photo, enlarged, with a pixel grid, the traced edge and
 *       the key centres — for reading and checking points
 *   node demo/trace-case.mjs layout <photo> <roBa.dtsi> <out-dir> [--gap <units>]
 *       a physical layout for the firmware, measured off the photo: each
 *       column's stagger (x kept, rows 1u apart) and the five thumb keys'
 *       centres and turns. Writes <out-dir>/roba-keys-new.dtsi (the `keys`
 *       block, to paste over roBa.dtsi's) and <out-dir>/roBa-new.dtsi (a copy
 *       of the given file with it pasted in); prints the old -> new table and
 *       how close the two hands' keys come. --gap moves the right hand along
 *       x until its keys are that far from the left hand's (files then end in
 *       -gap<units>); without it every column keeps its x. The roBa's
 *       firmware carries `--gap 12` (without it pos 39 and pos 40 overlap)
 *   node demo/trace-case.mjs overlay <demo-url> <photo> <out-dir>
 *       for each half, the photo with the case zmkrt ui draws (read from the
 *       running demo, so it is the real thing) and the firmware's key cells
 *       laid over it; prints how far that outline strays from the traced
 *       edge, and how far each key sticks out of the traced case
 *
 * Development only. Same driver as shoot.mjs: the installed Chrome over the
 * DevTools protocol.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const UNIT = 0.6; // px per layout unit on the drawn board (geometry.ts)

// ---- what was read off the photo (its pixels) -------------------------------
// Key centres: the middle of each keycap's top. Only keys the firmware does
// not rotate; the encoder wheel (pos 15) is not a key.
// Edge: the outer line of the case, clockwise from the top-left. The USB
// plugs standing up from the controller humps are left out.
const PHOTO = {
  left: {
    keys: {
      0: [81.5, 222], 1: [133.5, 200.5], 2: [183, 188.5], 3: [233.5, 196.5], 4: [283.5, 204],
      10: [80.5, 270], 11: [132, 250.5], 12: [181.5, 238], 13: [233, 246.5], 14: [283, 254.5],
      22: [79.5, 319], 23: [131, 300.5], 24: [181, 288.5], 25: [231, 296], 26: [281, 304], 27: [332.5, 318],
      34: [78, 370], 35: [130, 350.5], 36: [180.5, 337.5], 37: [237, 367],
    },
    thumbs: {
      37: [[210.6, 343.2], [263.2, 342.6], [263.6, 392.2], [210.4, 391.4]],
      38: [[271.6, 344.6], [323, 353.6], [318.2, 402], [266, 394.4]],
      39: [[332, 359.4], [381, 378], [369.4, 420], [319.4, 405]],
    },
    edge: [
      [57, 196], [58, 190], [62, 187],
      [101, 187], [104, 185], [105, 180], [106, 175], [109, 172],
      [155, 172], [158, 169], [158, 164], [161, 160],
      [210, 160], [213, 162], [214, 166], [217, 168],
      [261, 168], [264, 170], [265, 174], [268, 177],
      [369, 177], [373, 179], [375, 183],
      [375, 357], [379, 363], [386, 369], [387, 373],
      [383, 393], [379, 412], [375, 418], [370, 420],
      [324, 411], [321, 407], [266, 404],
      [262, 398], [211, 397], [208, 395],
      [207, 371], [204, 369],
      [171, 369], [168, 371], [167, 378], [164, 380],
      [133, 380], [130, 382], [129, 398], [126, 402],
      [63, 402], [59, 400], [57, 396],
    ],
  },
  right: {
    keys: {
      5: [513, 207], 6: [564, 202], 7: [612.5, 197], 8: [661, 212], 9: [709, 233],
      16: [462, 269], 17: [512.5, 258], 18: [562.5, 252.5], 19: [612, 246], 20: [660, 260.5], 21: [707.5, 282.5],
      28: [462.5, 319], 29: [512, 307.5], 30: [562, 303], 31: [610.5, 296], 32: [658.5, 310], 33: [706, 332],
      42: [705.5, 381],
    },
    // the thumb keys' caps, corners clockwise from the top-left (for the
    // orange ones the layout subcommand measures the photo itself instead,
    // and these serve as a check on reading corners by eye)
    thumbs: {
      40: [[416.7, 374.2], [455, 364.7], [465.8, 404.2], [426.7, 415]],
      41: [[473.3, 355.8], [516.7, 352.5], [520, 395], [477.5, 399.2]],
    },
    // the ball (centre, radius): its outline, shaded side included. The
    // sensor box to its right is not drawn, only traced into the edge.
    ball: [579.5, 377.5, 35],
    edge: [
      [419, 186], [420, 181], [424, 177],
      [514, 176], [517, 174], [518, 172],
      [586, 171], [588, 169], [590, 167],
      [633, 167], [636, 170], [637, 176], [640, 182],
      [683, 182], [686, 185], [687, 199], [690, 203],
      [726, 203], [730, 205], [732, 209],
      [732, 404], [730, 408], [726, 410],
      [682, 410], [679, 412], [678, 417], [675, 421],
      [616, 422], [613, 420], [611, 416],
      [600, 411], [590, 412.5], [580, 413], [570, 411.5], [560, 407], [552, 400],
      [527, 398], [470, 403], [471, 411], [425, 425], [421, 422],
      [408, 371], [409, 366], [414, 363], [419, 361],
    ],
  },
};

// ---- the fit ---------------------------------------------------------------
const fixture = JSON.parse(readFileSync(join(HERE, "roba.json"), "utf8"));
const LAYOUT = fixture.state.layout.keys;
const LEGEND = Object.fromEntries(
  fixture.state.keymap.layers[0].bindings.map((b) => [b.pos, "text" in b.label ? b.label.text : b.label.tap]),
);
const centre = (k) => [k.x + k.w / 2, k.y + k.h / 2];

/** w = a·z + b over complex numbers: a is scale + rotation, b the shift. */
function fitSimilarity(src, dst) {
  const n = src.length;
  const mz = src.reduce((s, [x, y]) => [s[0] + x / n, s[1] + y / n], [0, 0]);
  const mw = dst.reduce((s, [x, y]) => [s[0] + x / n, s[1] + y / n], [0, 0]);
  let re = 0, im = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const zx = src[i][0] - mz[0], zy = src[i][1] - mz[1];
    const wx = dst[i][0] - mw[0], wy = dst[i][1] - mw[1];
    // (w)·conj(z)
    re += wx * zx + wy * zy;
    im += wy * zx - wx * zy;
    den += zx * zx + zy * zy;
  }
  const a = [re / den, im / den];
  const b = [mw[0] - (a[0] * mz[0] - a[1] * mz[1]), mw[1] - (a[0] * mz[1] + a[1] * mz[0])];
  const fwd = ([x, y]) => [a[0] * x - a[1] * y + b[0], a[0] * y + a[1] * x + b[1]];
  const s2 = a[0] * a[0] + a[1] * a[1];
  const inv = ([x, y]) => {
    const dx = x - b[0], dy = y - b[1];
    return [(a[0] * dx + a[1] * dy) / s2, (a[0] * dy - a[1] * dx) / s2];
  };
  return { a, b, fwd, inv, scale: Math.sqrt(s2), degrees: (Math.atan2(a[1], a[0]) * 180) / Math.PI };
}

function fitHand(hand) {
  const pos = Object.keys(hand.keys).map(Number);
  const src = pos.map((p) => hand.keys[p]);
  const dst = pos.map((p) => centre(LAYOUT.find((k) => k.pos === p)));
  const t = fitSimilarity(src, dst);
  const residuals = pos.map((p, i) => {
    const [x, y] = t.fwd(src[i]);
    const d = Math.hypot(x - dst[i][0], y - dst[i][1]); // layout units
    return { pos: p, legend: LEGEND[p], units: d, px: d / t.scale };
  });
  return { t, residuals };
}

const FIT = { left: fitHand(PHOTO.left), right: fitHand(PHOTO.right) };

function report() {
  for (const side of ["left", "right"]) {
    const { t, residuals } = FIT[side];
    const rms = Math.sqrt(residuals.reduce((s, r) => s + r.units ** 2, 0) / residuals.length);
    const worst = residuals.reduce((m, r) => (r.units > m.units ? r : m));
    console.log(
      `${side}: ${residuals.length} keys, 1u = ${(100 / t.scale).toFixed(1)} px, turned ${t.degrees.toFixed(1)}°; ` +
        `residual rms ${(rms / 100).toFixed(3)} u (${(rms / t.scale).toFixed(1)} px), ` +
        `max ${(worst.units / 100).toFixed(3)} u (${worst.px.toFixed(1)} px) at ${worst.legend} (pos ${worst.pos})`,
    );
    for (const r of [...residuals].sort((p, q) => q.units - p.units).slice(0, 6)) {
      console.log(`    ${String(r.legend).padEnd(10)} pos ${String(r.pos).padStart(2)}  ${(r.units / 100).toFixed(3)} u  ${r.px.toFixed(1)} px`);
    }
  }
  const { cx, cy, r } = trackball();
  console.log(`right: the trackball in layout units: centre (${cx}, ${cy}), r ${r}`);
}

/** The photo's ball, carried by the right half's fit, rounded to a unit. */
function trackball() {
  const [bx, by, br] = PHOTO.right.ball;
  const [cx, cy] = FIT.right.t.fwd([bx, by]);
  return { cx: Math.round(cx), cy: Math.round(cy), r: Math.round(br * FIT.right.t.scale) };
}

function writeOutline() {
  const round = ([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  const left = PHOTO.left.edge.map((p) => round(FIT.left.t.fwd(p)));
  const right = PHOTO.right.edge.map((p) => round(FIT.right.t.fwd(p)));
  const out = join(HERE, "..", "src", "caseOutline.ts");
  writeFileSync(
    out,
    `// Generated by demo/trace-case.mjs (\`node demo/trace-case.mjs fit\`) — do not edit.\n` +
      `// The roBa's case, traced from a photo of the real board (not in the repo),\n` +
      `// each half carried into layout units (1/100 key) by its own similarity fit\n` +
      `// to the firmware's key centres. Clockwise from the top-left; left, right.\n` +
      `export const ROBA_CASE: [number, number][][] = ${JSON.stringify([left, right])};\n` +
      `\n// The trackball, from the same photo and the right half's fit.\n` +
      `export const ROBA_TRACKBALL = ${JSON.stringify(trackball()).replace(/"(\w+)":/g, "$1: ").replace(/,/g, ", ").replace("{", "{ ").replace("}", " }")};\n`,
  );
  console.log(`wrote ${out}`);
}

// ---- geometry for the checks ------------------------------------------------
const inside = (poly, [x, y]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const segDist = ([px, py], [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
const edgeDist = (poly, p) => {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, segDist(p, poly[j], poly[i]));
  return d;
};
/** The four corners of a key's 1u cell, rotated, in layout units. */
function cell(k) {
  const a = (k.r / 100) * (Math.PI / 180);
  const [cx, cy] = k.rx || k.ry ? [k.rx, k.ry] : [k.x, k.y];
  return [[k.x, k.y], [k.x + k.w, k.y], [k.x + k.w, k.y + k.h], [k.x, k.y + k.h]].map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  });
}
/** Points every `step` along a closed polygon. */
function sample(poly, step) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}

// ---- Chrome ------------------------------------------------------------------
async function withChrome(fn) {
  const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const profile = mkdtempSync(join(tmpdir(), "zmkrt-trace-"));
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"]);
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    chrome.stderr.on("data", (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) resolve(m[1]);
    });
    chrome.on("exit", () => reject(new Error(`chrome exited:\n${buf}`)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id === undefined) return;
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  const page = {
    send: (m, p) => send(m, p, sessionId),
    async evaluate(expression) {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
      return r.result.value;
    },
    async html(html, w, h, out) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
      const { frameTree } = await send("Page.getFrameTree", {}, sessionId);
      await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html }, sessionId);
      await new Promise((r) => setTimeout(r, 500));
      const { data } = await send("Page.captureScreenshot", { format: "png" }, sessionId);
      writeFileSync(out, Buffer.from(data, "base64"));
    },
  };
  try {
    return await fn(page);
  } finally {
    ws.close();
    chrome.kill();
    await new Promise((r) => setTimeout(r, 400));
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* Chrome still letting go of its profile: harmless */
    }
  }
}

const pts = (poly) => poly.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
const img = (photo) => `<image href="data:image/png;base64,${readFileSync(photo).toString("base64")}" x="0" y="0" width="800" height="600"/>`;

/** The firmware's key cells of one half, in photo pixels. */
function cellsPx(side) {
  const keys = side === "left"
    ? LAYOUT.filter((k) => cell(k).reduce((s, [x]) => s + x, 0) / 4 < 650)
    : LAYOUT.filter((k) => cell(k).reduce((s, [x]) => s + x, 0) / 4 >= 650);
  return keys.map((k) => ({ k, px: cell(k).map(FIT[side].t.inv) }));
}

async function view(photo, out, x0, y0, w, h, scale = 5) {
  const S = Number(scale);
  let g = "";
  for (let x = Math.ceil(x0 / 5) * 5; x <= x0 + w; x += 5) {
    const major = x % 50 === 0, mid = x % 10 === 0;
    g += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y0 + h}" stroke="${major ? "#ff0" : "#0ff"}" stroke-opacity="${major ? 0.9 : mid ? 0.5 : 0.2}" stroke-width="${0.25}"/>`;
    if (mid) g += `<text x="${x + 0.3}" y="${y0 + 2.2}" font-size="${9 / S}" fill="#ff0">${x}</text>`;
  }
  for (let y = Math.ceil(y0 / 5) * 5; y <= y0 + h; y += 5) {
    const major = y % 50 === 0, mid = y % 10 === 0;
    g += `<line x1="${x0}" y1="${y}" x2="${x0 + w}" y2="${y}" stroke="${major ? "#ff0" : "#0ff"}" stroke-opacity="${major ? 0.9 : mid ? 0.5 : 0.2}" stroke-width="${0.25}"/>`;
    if (mid) g += `<text x="${x0 + 0.3}" y="${y - 0.3}" font-size="${9 / S}" fill="#ff0">${y}</text>`;
  }
  for (const side of ["left", "right"]) {
    g += `<polygon points="${pts(PHOTO[side].edge)}" fill="none" stroke="#f0f" stroke-width="0.5"/>`;
    for (const p of PHOTO[side].edge) g += `<circle cx="${p[0]}" cy="${p[1]}" r="0.7" fill="#f0f"/>`;
    for (const [pos, [x, y]] of Object.entries(PHOTO[side].keys)) {
      g += `<circle cx="${x}" cy="${y}" r="1.2" fill="none" stroke="#0f0" stroke-width="0.5"/><text x="${x + 1.5}" y="${y - 1}" font-size="${10 / S}" fill="#0f0">${pos}</text>`;
    }
    for (const { px } of cellsPx(side)) g += `<polygon points="${pts(px)}" fill="none" stroke="#fa0" stroke-width="0.35" stroke-dasharray="1 1"/>`;
    if (PHOTO[side].ball) {
      const [bx, by, br] = PHOTO[side].ball;
      g += `<circle cx="${bx}" cy="${by}" r="${br}" fill="none" stroke="#0ff" stroke-width="0.5"/><circle cx="${bx}" cy="${by}" r="0.8" fill="#0ff"/>`;
    }
  }
  const W = Math.round(w * S), H = Math.round(h * S);
  await withChrome((page) =>
    page.html(
      `<!doctype html><style>body{margin:0;background:#000}</style><svg width="${W}" height="${H}" viewBox="${x0} ${y0} ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${img(photo)}${g}</svg>`,
      W, H, out,
    ),
  );
  console.log(out);
}

/** The case outlines zmkrt ui draws, read off the running demo, in units. */
async function drawnOutlines(page, url) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url });
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const n = await page.evaluate(`document.querySelectorAll("[data-plate]").length`).catch(() => 0);
    if (n >= 2) break;
  }
  const ds = await page.evaluate(`[...document.querySelectorAll("[data-plate]")].map((p) => p.getAttribute("d"))`);
  return ds.map((d) =>
    [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [Number(m[1]) / UNIT, Number(m[2]) / UNIT]),
  );
}

/**
 * How well the traced edge sits on an edge in the photo itself: from points
 * every 2 px along it, look along the outward normal (±8 px) for the
 * strongest change and report how far away that is (+ = outside the traced
 * line). Two signals: brightness, and warmth (R − B: the desk is brown wood,
 * the case neutral grey). A check on the tracing, not a replacement for it —
 * the strongest step near a case can also be its rim highlight or a keycap's
 * shadow.
 */
async function edgeCheck(page, photo, side) {
  const traced = PHOTO[side].edge;
  const samples = [];
  for (let i = 0; i < traced.length; i++) {
    const [ax, ay] = traced[i], [bx, by] = traced[(i + 1) % traced.length];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 4) continue; // a corner's short segments have no clear normal
    const nx = (by - ay) / len, ny = -(bx - ax) / len; // outward (clockwise polygon, y down)
    for (let t = 1; t < len - 1; t += 2) samples.push([ax + ((bx - ax) * t) / len, ay + ((by - ay) * t) / len, nx, ny]);
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  const { frameTree } = await page.send("Page.getFrameTree", {});
  await page.send("Page.setDocumentContent", {
    frameId: frameTree.frame.id,
    html: `<!doctype html><img id="p" src="data:image/png;base64,${readFileSync(photo).toString("base64")}">`,
  });
  return page.evaluate(`(async () => {
    const im = document.getElementById("p");
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext("2d");
    g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const signal = (f) => (x, y) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const at = (i, j) => { const k = (j * c.width + i) * 4; return f(d[k], d[k + 1], d[k + 2]); };
      return at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
    };
    const lum = signal((r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b);
    const warm = signal((r, g, b) => r - b);
    const out = { lum: [], warm: [] };
    for (const [x, y, nx, ny] of ${JSON.stringify(samples)}) {
      for (const [name, f] of [["lum", lum], ["warm", warm]]) {
        let best = 0, at = 0;
        for (let t = -8; t <= 8; t += 0.5) {
          const g1 = Math.abs(f(x + (t + 0.5) * nx, y + (t + 0.5) * ny) - f(x + (t - 0.5) * nx, y + (t - 0.5) * ny));
          if (g1 > best) { best = g1; at = t; }
        }
        out[name].push([x, y, at, best]);
      }
    }
    return out;
  })()`);
}

async function overlay(url, photo, outDir) {
  await withChrome(async (page) => {
    for (const side of ["left", "right"]) {
      const all = await edgeCheck(page, photo, side);
      for (const name of ["lum", "warm"]) {
        const found = all[name];
        const abs = found.map(([, , t]) => Math.abs(t)).sort((a, b) => a - b);
        const signed = found.map(([, , t]) => t).sort((a, b) => a - b);
        const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(f * arr.length))];
        const u = (px) => ((px * FIT[side].t.scale) / 100).toFixed(3);
        const within = (lim) => ((100 * abs.filter((x) => x <= lim).length) / abs.length).toFixed(0);
        console.log(
          `${side}: traced edge vs the strongest ${name === "lum" ? "brightness" : "warmth (R-B)"} step in the photo ` +
            `(${found.length} points, ±8 px): |offset| median ${q(abs, 0.5).toFixed(1)} px (${u(q(abs, 0.5))} u), ` +
            `90% ${q(abs, 0.9).toFixed(1)} px (${u(q(abs, 0.9))} u); signed median ${q(signed, 0.5).toFixed(1)} px; ` +
            `within 2 px: ${within(2)}%, within 4 px: ${within(4)}%`,
        );
      }
    }
    const drawn = await drawnOutlines(page, url); // [left, right], units
    if (drawn.length !== 2) throw new Error(`expected two plates, found ${drawn.length}`);
    const ball = trackball(); // what decor.ts draws (src/caseOutline.ts)
    for (const [i, side] of ["left", "right"].entries()) {
      const { t } = FIT[side];
      const traced = PHOTO[side].edge; // px
      const drawnPx = drawn[i].map(t.inv);
      const cells = cellsPx(side);

      // 1. how far the drawn outline strays from the traced edge (px; units)
      let worst = { d: 0, at: null };
      for (const p of sample(drawnPx, 1)) {
        const d = edgeDist(traced, p);
        if (d > worst.d) worst = { d, at: p };
      }
      const near = (p) => {
        const u = t.fwd(p);
        const k = LAYOUT.reduce((m, k) => {
          const c = centre(k), d = Math.hypot(c[0] - u[0], c[1] - u[1]);
          return d < m.d ? { k, d } : m;
        }, { k: null, d: Infinity }).k;
        return `${LEGEND[k.pos]} (pos ${k.pos})`;
      };
      console.log(
        `${side}: drawn outline vs traced edge: max ${worst.d.toFixed(1)} px = ${((worst.d * t.scale) / 100).toFixed(3)} u, ` +
          `at photo (${worst.at[0].toFixed(0)}, ${worst.at[1].toFixed(0)}) near ${near(worst.at)}`,
      );

      // 2. how far each firmware key cell sticks out of the traced case (units)
      const tracedU = traced.map(t.fwd);
      const rows = [];
      for (const { k } of cells) {
        let out = 0;
        for (const p of sample(cell(k), 2)) if (!inside(tracedU, p)) out = Math.max(out, edgeDist(tracedU, p));
        if (out > 0.5) rows.push({ pos: k.pos, legend: LEGEND[k.pos], u: out / 100, px: out / t.scale });
      }
      rows.sort((a, b) => b.u - a.u);
      console.log(`${side}: keys sticking out of the traced case (${rows.length}):`);
      for (const r of rows) {
        console.log(`    ${String(r.legend).padEnd(10)} pos ${String(r.pos).padStart(2)}  ${r.u.toFixed(3)} u  ${r.px.toFixed(1)} px`);
      }

      // the picture
      const all = [...traced, ...drawnPx];
      const minX = Math.min(...all.map((p) => p[0])) - 25, maxX = Math.max(...all.map((p) => p[0])) + 25;
      const minY = Math.min(...all.map((p) => p[1])) - 25, maxY = Math.max(...all.map((p) => p[1])) + 25;
      const S = 3, w = maxX - minX, h = maxY - minY;
      let g = img(photo);
      g += `<polygon points="${pts(drawnPx)}" fill="#f0661c" fill-opacity="0.28" stroke="#f0661c" stroke-width="0.8"/>`;
      for (const { px } of cells) g += `<polygon points="${pts(px)}" fill="#38bdf8" fill-opacity="0.22" stroke="#38bdf8" stroke-width="0.6"/>`;
      if (side === "right") {
        const c = t.inv([ball.cx, ball.cy]);
        g += `<circle cx="${c[0]}" cy="${c[1]}" r="${ball.r / t.scale}" fill="none" stroke="#38bdf8" stroke-width="0.6" stroke-dasharray="2 1"/>`;
      }
      g += `<polyline points="${pts([...traced, traced[0]])}" fill="none" stroke="#fde047" stroke-width="0.6" stroke-dasharray="2 1.5"/>`;
      g += `<circle cx="${worst.at[0]}" cy="${worst.at[1]}" r="3" fill="none" stroke="#ef4444" stroke-width="0.8"/>`;
      const legend = `<div style="position:absolute;left:10px;top:8px;font:13px/1.5 -apple-system,sans-serif;color:#fff;background:rgb(0 0 0/.55);padding:6px 10px;border-radius:6px">
        ${side === "left" ? "左手" : "右手"} — <span style="color:#fb923c">■</span> zmkrt ui の筐体 (描画そのもの)
        <span style="color:#38bdf8">■</span> ファームの配列のキー (1u) <span style="color:#fde047">┅</span> 写真からなぞった縁
        <span style="color:#ef4444">○</span> 縁から最も離れた所 (${worst.d.toFixed(1)} px)</div>`;
      const out = join(outDir, `silhouette2-overlay-${side}.png`);
      await page.html(
        `<!doctype html><style>body{margin:0;background:#000;position:relative}</style>${legend}<svg width="${w * S}" height="${h * S}" viewBox="${minX} ${minY} ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${g}</svg>`,
        Math.ceil(w * S), Math.ceil(h * S), out,
      );
      console.log(out);
    }
  });
}

// ---- a new physical layout from the photo -------------------------------------

/** Column x (layout units) and row of every key that is not a thumb key: the
 *  structure the firmware's layout already has, which the photo only moves
 *  up and down per column. */
const COLUMNS = {
  left: { 0: [0, 0], 1: [100, 0], 2: [200, 0], 3: [300, 0], 4: [400, 0],
    10: [0, 1], 11: [100, 1], 12: [200, 1], 13: [300, 1], 14: [400, 1], 15: [500, 1],
    22: [0, 2], 23: [100, 2], 24: [200, 2], 25: [300, 2], 26: [400, 2], 27: [500, 2],
    34: [0, 3], 35: [100, 3], 36: [200, 3] },
  right: { 5: [800, 0], 6: [900, 0], 7: [1000, 0], 8: [1100, 0], 9: [1200, 0],
    16: [700, 1], 17: [800, 1], 18: [900, 1], 19: [1000, 1], 20: [1100, 1], 21: [1200, 1],
    28: [700, 2], 29: [800, 2], 30: [900, 2], 31: [1000, 2], 32: [1100, 2], 33: [1200, 2],
    42: [1200, 3] },
};
const THUMBS = { left: [37, 38, 39], right: [40, 41] };

/** Solve the normal equations of a small least-squares problem. */
function lstsq(rows, rhs) {
  const n = rows[0].length;
  const A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  rows.forEach((r, k) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j];
      A[i][n] += r[i] * rhs[k];
    }
  });
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j];
    }
  }
  return A.map((r, i) => r[n] / r[i]);
}

/**
 * One hand: a similarity transform (photo px -> layout units) and each
 * column's stagger, fitted together. A key's x is its column's (fixed, the
 * firmware's); its y is its column's offset plus 100 per row. Shifting every
 * column up and the whole hand down by the same amount fits equally well, so
 * the mean offset is held at the old layout's: the hand stays where it was.
 * Thumbs are not part of it; the encoder wheel (pos 15) is not measured and
 * just follows its column.
 */
function fitStructure(side, old) {
  const cols = COLUMNS[side];
  const measured = Object.keys(PHOTO[side].keys).map(Number).filter((p) => p in cols);
  const colXs = [...new Set(Object.values(cols).map(([x]) => x))].sort((a, b) => a - b);
  const ci = (x) => colXs.indexOf(x);
  const n = 4 + colXs.length; // ar, ai, bx, by, c_0..c_m
  const rows = [], rhs = [];
  for (const p of measured) {
    const [zx, zy] = PHOTO[side].keys[p];
    const [cx, row] = cols[p];
    const rx = new Array(n).fill(0);
    rx[0] = zx; rx[1] = -zy; rx[2] = 1;
    rows.push(rx); rhs.push(cx + 50);
    const ry = new Array(n).fill(0);
    ry[0] = zy; ry[1] = zx; ry[3] = 1; ry[4 + ci(cx)] = -1;
    rows.push(ry); rhs.push(50 + 100 * row);
  }
  // hold the mean column offset at the old layout's (heavily weighted)
  const oldOffset = (x) => {
    const p = Object.keys(cols).map(Number).find((q) => cols[q][0] === x);
    const k = old.find((k) => k.pos === p);
    return k.y - 100 * cols[p][1];
  };
  const W = 1e3;
  const rc = new Array(n).fill(0);
  colXs.forEach((x, i) => (rc[4 + i] = W));
  rows.push(rc);
  rhs.push(W * colXs.reduce((s, x) => s + oldOffset(x), 0));
  const u = lstsq(rows, rhs);
  const a = [u[0], u[1]], b = [u[2], u[3]];
  const fwd = ([x, y]) => [a[0] * x - a[1] * y + b[0], a[0] * y + a[1] * x + b[1]];
  const offsets = Object.fromEntries(colXs.map((x, i) => [x, u[4 + i]]));
  // how far each column's keys sit from its x, and each key from its place
  const colX = Object.fromEntries(colXs.map((x) => {
    const ks = measured.filter((p) => cols[p][0] === x);
    return [x, ks.reduce((s, p) => s + fwd(PHOTO[side].keys[p])[0], 0) / ks.length - (x + 50)];
  }));
  const residuals = measured.map((p) => {
    const [mx, my] = fwd(PHOTO[side].keys[p]);
    const [cx, row] = cols[p];
    return { pos: p, units: Math.hypot(mx - (cx + 50), my - (offsets[cx] + 50 + 100 * row)) };
  });
  const scale = Math.hypot(...a);
  return { fwd, offsets, colX, residuals, scale, degrees: (Math.atan2(a[1], a[0]) * 180) / Math.PI };
}

/** A cap's centre and turn from its four corners (clockwise from top-left):
 *  the mean of the corners, and the mean direction of its four edges. */
function fromCorners(c) {
  const centre = [c.reduce((s, p) => s + p[0], 0) / 4, c.reduce((s, p) => s + p[1], 0) / 4];
  const ang = (p, q, turn) => Math.atan2(q[1] - p[1], q[0] - p[0]) - turn;
  const t = [ang(c[0], c[1], 0), ang(c[1], c[2], Math.PI / 2), ang(c[3], c[2], 0), ang(c[0], c[3], Math.PI / 2)];
  const deg = (Math.atan2(t.reduce((s, x) => s + Math.sin(x), 0), t.reduce((s, x) => s + Math.cos(x), 0)) * 180) / Math.PI;
  return { centre, deg };
}

/**
 * The orange thumb caps, measured off the photo: orange pixels (hue 5-40°,
 * saturated, bright) grouped into blobs, each blob's convex hull fitted with
 * its smallest enclosing rectangle — whose centre and turn are the cap's.
 */
async function orangeCaps(page, photo) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  const { frameTree } = await page.send("Page.getFrameTree", {});
  await page.send("Page.setDocumentContent", {
    frameId: frameTree.frame.id,
    html: `<!doctype html><img id="p" src="data:image/png;base64,${readFileSync(photo).toString("base64")}">`,
  });
  return page.evaluate(`(async () => {
    const im = document.getElementById("p");
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext("2d");
    g.drawImage(im, 0, 0);
    const W = c.width, H = c.height, d = g.getImageData(0, 0, W, H).data;
    const orange = new Uint8Array(W * H);
    for (let k = 0; k < W * H; k++) {
      const r = d[4 * k] / 255, gg = d[4 * k + 1] / 255, b = d[4 * k + 2] / 255;
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), s = mx ? (mx - mn) / mx : 0;
      let h = 0;
      if (mx > mn) h = mx === r ? (60 * (gg - b)) / (mx - mn) : mx === gg ? 60 * (2 + (b - r) / (mx - mn)) : 60 * (4 + (r - gg) / (mx - mn));
      if (h < 0) h += 360;
      orange[k] = h >= 5 && h <= 40 && s > 0.45 && mx > 0.45 ? 1 : 0;
    }
    const seen = new Uint8Array(W * H), blobs = [];
    for (let k = 0; k < W * H; k++) {
      if (!orange[k] || seen[k]) continue;
      const stack = [k], px = [];
      seen[k] = 1;
      while (stack.length) {
        const q = stack.pop(); px.push(q);
        const x = q % W, y = (q - x) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, nk = ny * W + nx;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H && orange[nk] && !seen[nk]) { seen[nk] = 1; stack.push(nk); }
        }
      }
      if (px.length > 800) blobs.push(px.map((q) => [q % W + 0.5, (q - (q % W)) / W + 0.5]));
    }
    const hull = (pts) => {
      const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const half = (ps) => { const out = []; for (const q of ps) { while (out.length >= 2 && cr(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop(); out.push(q); } out.pop(); return out; };
      return [...half(p), ...half(p.slice().reverse())];
    };
    return blobs.map((px) => {
      const h = hull(px);
      let best = null;
      for (let i = 0; i < h.length; i++) {
        const [ax, ay] = h[i], [bx, by] = h[(i + 1) % h.length];
        const t = Math.atan2(by - ay, bx - ax), ux = Math.cos(t), uy = Math.sin(t);
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const [x, y] of h) { const p = x * ux + y * uy, q = -x * uy + y * ux; a0 = Math.min(a0, p); a1 = Math.max(a1, p); b0 = Math.min(b0, q); b1 = Math.max(b1, q); }
        const area = (a1 - a0) * (b1 - b0);
        if (!best || area < best.area) {
          const pc = (a0 + a1) / 2, qc = (b0 + b1) / 2;
          best = { area, centre: [pc * ux - qc * uy, pc * uy + qc * ux], t, w: a1 - a0, h: b1 - b0 };
        }
      }
      // the turn of the side nearest to horizontal
      let deg = (best.t * 180) / Math.PI;
      while (deg > 45) deg -= 90;
      while (deg <= -45) deg += 90;
      return { centre: best.centre, deg, size: [best.w, best.h], pixels: px.length };
    }).sort((a, b) => a.centre[0] - b.centre[0]);
  })()`);
}

/** The `keys = ... ;` block of roBa.dtsi, in its own layout. */
function dtsiBlock(keys) {
  const num = (v) => (v < 0 ? `(${v})` : String(v));
  const line = (k, first) =>
    `            ${first ? "=" : ","} <&key_physical_attrs 100 100` +
    [[k.x, 5], [k.y, 5], [k.r, 8], [k.rx, 6], [k.ry, 6]].map(([v, w]) => (" " + num(v)).padStart(w)).join("") + ">";
  const groups = [[0, 4], [5, 9], [10, 15], [16, 21], [22, 27], [28, 33], [34, 39], [40, 41], [42, 42]];
  const by = Object.fromEntries(keys.map((k) => [k.pos, k]));
  const out = ["        keys  //                     w   h    x    y     rot    rx    ry"];
  groups.forEach(([a, b], gi) => {
    if (gi > 0) out.push(gi === 7 ? "\n\n" : "");
    for (let p = a; p <= b; p++) out.push(line(by[p], p === 0));
  });
  out.push("", "            ;");
  return out.join("\n");
}

/** Every `&key_physical_attrs w h x y rot rx ry` of a dtsi, in order. */
function parseDtsi(text) {
  const re = /&key_physical_attrs\s+(\d+)\s+(\d+)\s+(\(?-?\d+\)?)\s+(\(?-?\d+\)?)\s+(\(?-?\d+\)?)\s+(\(?-?\d+\)?)\s+(\(?-?\d+\)?)/g;
  const v = (t) => Number(t.replace(/[()]/g, ""));
  return [...text.matchAll(re)].map((m, pos) => ({ pos, x: v(m[3]), y: v(m[4]), r: v(m[5]), rx: v(m[6]), ry: v(m[7]) }));
}

/** How far apart two keys' 1u cells are (units); negative = they overlap,
 *  by about that much. Found by sampling each cell's edge against the other. */
function cellGap(a, b) {
  const ca = cell(a), cb = cell(b);
  const pa = sample(ca, 1), pb = sample(cb, 1);
  const into = Math.max(
    ...pa.filter((p) => inside(cb, p)).map((p) => edgeDist(cb, p)),
    ...pb.filter((p) => inside(ca, p)).map((p) => edgeDist(ca, p)),
    0,
  );
  if (into > 0) return -into;
  return Math.min(...pa.map((p) => edgeDist(cb, p)));
}

/** The closest two keys of different hands. */
function closest(keys) {
  const left = keys.filter((k) => k.pos in COLUMNS.left || THUMBS.left.includes(k.pos));
  const right = keys.filter((k) => !left.includes(k));
  const asKey = (k) => ({ ...k, w: 100, h: 100 });
  let best = { gap: Infinity };
  for (const a of left) for (const b of right) {
    const gap = cellGap(asKey(a), asKey(b));
    if (gap < best.gap) best = { gap, a: a.pos, b: b.pos };
  }
  return best;
}

async function newLayout(photo, dtsiPath, outDir, gap = null) {
  const text = readFileSync(dtsiPath, "utf8");
  const old = parseDtsi(text);
  if (old.length !== 43) throw new Error(`expected 43 keys in ${dtsiPath}, found ${old.length}`);
  const auto = await withChrome((page) => orangeCaps(page, photo));
  const next = old.map((k) => ({ ...k }));
  for (const side of ["left", "right"]) {
    const f = fitStructure(side, old);
    const rms = Math.sqrt(f.residuals.reduce((s, r) => s + r.units ** 2, 0) / f.residuals.length);
    const worst = f.residuals.reduce((m, r) => (r.units > m.units ? r : m));
    console.log(
      `${side}: structure fit on ${f.residuals.length} keys: 1u = ${(100 / f.scale).toFixed(1)} px, turned ${f.degrees.toFixed(2)}° ` +
        `(the plain similarity fit: ${FIT[side].t.degrees.toFixed(2)}°); residual rms ${(rms / 100).toFixed(3)} u, ` +
        `max ${(worst.units / 100).toFixed(3)} u at ${LEGEND[worst.pos]} (pos ${worst.pos})`,
    );
    console.log(`${side}: column  x-drift (u)  stagger old -> new (measured)`);
    for (const [x, off] of Object.entries(f.offsets)) {
      const cols = COLUMNS[side];
      const p = Object.keys(cols).map(Number).find((q) => cols[q][0] === Number(x));
      const was = old.find((k) => k.pos === p).y - 100 * cols[p][1];
      console.log(`    x=${String(x).padStart(4)}   ${(f.colX[x] / 100).toFixed(3).padStart(6)}     ${String(was).padStart(4)} -> ${String(Math.round(off)).padStart(4)}  (${off.toFixed(1)})`);
    }
    for (const [p, [, row]] of Object.entries(COLUMNS[side])) {
      const k = next[Number(p)];
      k.y = Math.round(f.offsets[COLUMNS[side][p][0]]) + 100 * row;
    }
    const orange = side === "left" ? auto.filter((b) => b.centre[1] > 300 && b.centre[0] < 400) : [];
    for (const [i, p] of THUMBS[side].entries()) {
      const byEye = fromCorners(PHOTO[side].thumbs[p]);
      const m = orange.length === THUMBS[side].length ? orange[i] : null;
      const cap = m ? { centre: m.centre, deg: m.deg } : byEye;
      if (m) {
        console.log(
          `    pos ${p}: photo (${m.centre[0].toFixed(1)}, ${m.centre[1].toFixed(1)}) ${m.deg.toFixed(1)}° measured; ` +
            `by eye (${byEye.centre[0].toFixed(1)}, ${byEye.centre[1].toFixed(1)}) ${byEye.deg.toFixed(1)}° — ` +
            `off by ${Math.hypot(m.centre[0] - byEye.centre[0], m.centre[1] - byEye.centre[1]).toFixed(1)} px, ${(byEye.deg - m.deg).toFixed(1)}°`,
        );
      } else {
        console.log(`    pos ${p}: photo (${byEye.centre[0].toFixed(1)}, ${byEye.centre[1].toFixed(1)}) ${byEye.deg.toFixed(1)}° by eye`);
      }
      const [cx, cy] = f.fwd(cap.centre);
      const deg = cap.deg + f.degrees;
      Object.assign(next[p], {
        x: Math.round(cx - 50), y: Math.round(cy - 50), r: Math.round(deg * 100), rx: Math.round(cx), ry: Math.round(cy),
      });
    }
  }
  // Both hands down (or up) together so the topmost key sits at y = 0, as
  // in the old layout: it keeps the numbers non-negative and moves nothing
  // relative to anything else.
  const shift = -Math.min(...next.map((k) => k.y));
  for (const k of next) {
    k.y += shift;
    if (k.rx || k.ry) k.ry += shift;
  }
  console.log(`both hands moved by ${shift} in y, so the topmost key is at 0`);

  const near = closest(next);
  console.log(
    `closest keys of the two hands: pos ${near.a} (${LEGEND[near.a]}) and pos ${near.b} (${LEGEND[near.b]}), ` +
      (near.gap < 0 ? `overlapping by ${(-near.gap).toFixed(1)} units` : `${near.gap.toFixed(1)} units apart`) +
      ` (the old layout: ${closest(old).gap.toFixed(1)} apart)`,
  );
  if (gap !== null) {
    const move = Math.ceil(gap - near.gap);
    for (const k of next) {
      if (k.pos in COLUMNS.left || THUMBS.left.includes(k.pos)) continue;
      k.x += move;
      if (k.rx || k.ry) k.rx += move;
    }
    console.log(`--gap ${gap}: the right hand moved by ${move} in x; now ${closest(next).gap.toFixed(1)} units apart`);
  }
  const tag = gap === null ? "" : `-gap${gap}`;

  // the block, and a copy of the dtsi with it in
  const block = dtsiBlock(next);
  const start = text.indexOf("        keys  //");
  const end = text.indexOf(";", text.indexOf("&key_physical_attrs", start)) + 1;
  if (start < 0 || end <= 0) throw new Error("no `keys = ... ;` block found");
  writeFileSync(join(outDir, `roba-keys-new${tag}.dtsi`), block + "\n");
  writeFileSync(join(outDir, `roBa-new${tag}.dtsi`), text.slice(0, start) + block + text.slice(end));
  console.log(`wrote ${join(outDir, `roba-keys-new${tag}.dtsi`)}\nwrote ${join(outDir, `roBa-new${tag}.dtsi`)}`);
  console.log("pos  key         x     y     rot    rx    ry   (old -> new; only what changed)");
  for (const k of next) {
    const o = old[k.pos];
    const f = (n) => ["x", "y", "r", "rx", "ry"].map((a) => (o[a] === k[a] ? "" : `${a} ${o[a]}->${k[a]}`)).filter(Boolean).join("  ");
    const ch = f();
    if (ch) console.log(`${String(k.pos).padStart(3)}  ${String(LEGEND[k.pos]).padEnd(10)}  ${ch}`);
  }
  // sanity: the new block parses back to the same keys
  const back = parseDtsi(block);
  if (JSON.stringify(back) !== JSON.stringify(next)) throw new Error("the written block does not parse back to the new layout");
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "fit") {
  report();
  writeOutline();
} else if (mode === "view") {
  const [photo, out, x, y, w, h, scale] = args;
  if (!h) throw new Error("usage: view <photo> <out.png> <x> <y> <w> <h> [scale]");
  await view(photo, out, Number(x), Number(y), Number(w), Number(h), scale);
} else if (mode === "layout") {
  const [photo, dtsi, outDir, flag, value] = args;
  if (!outDir) throw new Error("usage: layout <photo> <roBa.dtsi> <out-dir> [--gap <units>]");
  await newLayout(photo, dtsi, outDir, flag === "--gap" ? Number(value) : null);
} else if (mode === "overlay") {
  const [url, photo, outDir] = args;
  if (!outDir) throw new Error("usage: overlay <demo-url> <photo> <out-dir>");
  report();
  await overlay(url, photo, outDir);
} else {
  console.error("usage: node demo/trace-case.mjs fit | view <photo> <out.png> x y w h [scale] | overlay <url> <photo> <out-dir>");
  process.exit(2);
}
