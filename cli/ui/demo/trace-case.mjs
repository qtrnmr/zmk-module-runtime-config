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

const [mode, ...args] = process.argv.slice(2);
if (mode === "fit") {
  report();
  writeOutline();
} else if (mode === "view") {
  const [photo, out, x, y, w, h, scale] = args;
  if (!h) throw new Error("usage: view <photo> <out.png> <x> <y> <w> <h> [scale]");
  await view(photo, out, Number(x), Number(y), Number(w), Number(h), scale);
} else if (mode === "overlay") {
  const [url, photo, outDir] = args;
  if (!outDir) throw new Error("usage: overlay <demo-url> <photo> <out-dir>");
  report();
  await overlay(url, photo, outDir);
} else {
  console.error("usage: node demo/trace-case.mjs fit | view <photo> <out.png> x y w h [scale] | overlay <url> <photo> <out-dir>");
  process.exit(2);
}
