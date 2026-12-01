#!/usr/bin/env node
/**
 * The roBa held up against a photo of the real board (both halves, from
 * straight above): where its trackball sits, and a check of what zmkrt ui
 * draws. The case itself comes from the PCB (demo/kicad_layout.py), not from
 * here.
 *
 * The photo is not in the repo; its path is an argument. What is here is
 * what was read off it, in its pixels (800 x 600): the centres of the keys
 * that are not rotated, and the ball. Each half lies on the desk on its own
 * (any gap, any angle), so each gets its own similarity transform (scale +
 * rotation + shift), fitted by least squares from the photo's key centres to
 * the firmware layout's (demo/roba.json).
 *
 *   node demo/photo-fit.mjs fit
 *       print the fit and its residuals; write src/caseTrackball.ts (the
 *       ball, carried into layout units by the right half's fit)
 *   node demo/photo-fit.mjs view <photo> <out.png> <x> <y> <w> <h> [scale]
 *       a crop of the photo, enlarged, with a pixel grid, the key centres,
 *       the firmware's key cells and the ball — for reading and checking points
 *   node demo/photo-fit.mjs overlay <demo-url> <photo> <out-dir>
 *       for each half, the photo with the case zmkrt ui draws laid over it
 *       (read from the running demo — its paths, stroke width and joins — so
 *       it is the real thing), the firmware's key cells and the ball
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
const MM = 19.05 / 100; // mm per layout unit

// ---- what was read off the photo (its pixels) -------------------------------
// Key centres: the middle of each keycap's top. Only keys the firmware does
// not rotate; the encoder wheel (pos 15) is not a key.
const PHOTO = {
  left: {
    keys: {
      0: [81.5, 222], 1: [133.5, 200.5], 2: [183, 188.5], 3: [233.5, 196.5], 4: [283.5, 204],
      10: [80.5, 270], 11: [132, 250.5], 12: [181.5, 238], 13: [233, 246.5], 14: [283, 254.5],
      22: [79.5, 319], 23: [131, 300.5], 24: [181, 288.5], 25: [231, 296], 26: [281, 304], 27: [332.5, 318],
      34: [78, 370], 35: [130, 350.5], 36: [180.5, 337.5], 37: [237, 367],
    },
  },
  right: {
    keys: {
      5: [513, 207], 6: [564, 202], 7: [612.5, 197], 8: [661, 212], 9: [709, 233],
      16: [462, 269], 17: [512.5, 258], 18: [562.5, 252.5], 19: [612, 246], 20: [660, 260.5], 21: [707.5, 282.5],
      28: [462.5, 319], 29: [512, 307.5], 30: [562, 303], 31: [610.5, 296], 32: [658.5, 310], 33: [706, 332],
      42: [705.5, 381],
    },
    // the ball (centre, radius): the sphere's own rim, shaded side included
    // but not the darker ring of the cup round it (taking that in, as an
    // earlier reading did at r 35, makes the 25 mm ball 13.5 mm in radius).
    // The sensor box to its right is not drawn.
    ball: [580, 378, 32.5],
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
  console.log(`right: the trackball in layout units: centre (${cx}, ${cy}), r ${r} (${(r * MM).toFixed(2)} mm)`);
}

/** The photo's ball, carried by the right half's fit, rounded to a unit. */
function trackball() {
  const [bx, by, br] = PHOTO.right.ball;
  const [cx, cy] = FIT.right.t.fwd([bx, by]);
  return { cx: Math.round(cx), cy: Math.round(cy), r: Math.round(br * FIT.right.t.scale) };
}

function writeTrackball() {
  const { cx, cy, r } = trackball();
  const out = join(HERE, "..", "src", "caseTrackball.ts");
  writeFileSync(
    out,
    `// Generated by demo/photo-fit.mjs (\`node demo/photo-fit.mjs fit\`) — do not edit.\n` +
      `// The roBa's trackball, read off a photo of the real board (not in the repo)\n` +
      `// and carried into layout units (1/100 key) by the right half's similarity\n` +
      `// fit to the firmware's key centres (demo/roba.json). r ${r} = ${(r * MM).toFixed(2)} mm.\n` +
      `export const ROBA_TRACKBALL = { cx: ${cx}, cy: ${cy}, r: ${r} };\n`,
  );
  console.log(`wrote ${out}`);
}

/** The four corners of a key's 1u cell, rotated, in layout units. */
function cell(k) {
  const a = (k.r / 100) * (Math.PI / 180);
  const [cx, cy] = k.rx || k.ry ? [k.rx, k.ry] : [k.x, k.y];
  return [[k.x, k.y], [k.x + k.w, k.y], [k.x + k.w, k.y + k.h], [k.x, k.y + k.h]].map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  });
}

// ---- Chrome ------------------------------------------------------------------
async function withChrome(fn) {
  const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const profile = mkdtempSync(join(tmpdir(), "zmkrt-photo-"));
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

/** The case zmkrt ui draws, read off the running demo: per half ([data-plate]),
 *  each of its paths as drawn — `d` in board px, and the stroke that grows
 *  it, from the computed style. */
async function drawnPlates(page, url) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.navigate", { url });
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const n = await page.evaluate(`document.querySelectorAll("[data-plate]").length`).catch(() => 0);
    if (n >= 2) break;
  }
  return page.evaluate(`[...document.querySelectorAll("[data-plate]")].map((g) =>
    [...(g.tagName === "path" ? [g] : g.querySelectorAll("path"))].map((p) => {
      const s = getComputedStyle(p);
      return { d: p.getAttribute("d"), width: parseFloat(s.strokeWidth) || 0, join: s.strokeLinejoin };
    }))`);
}

async function overlay(url, photo, outDir) {
  await withChrome(async (page) => {
    const plates = await drawnPlates(page, url);
    if (plates.length !== 2) throw new Error(`expected two plates, found ${plates.length}`);
    const ball = trackball(); // what decor.ts draws (src/caseTrackball.ts)
    for (const [i, side] of ["left", "right"].entries()) {
      const { t } = FIT[side];
      // board px -> layout units (÷ UNIT) -> photo px (the fit, inverted):
      // photo = c·w − c·b with c = conj(a) / |a|², as an SVG matrix
      const s2 = t.a[0] ** 2 + t.a[1] ** 2;
      const c = [t.a[0] / s2, -t.a[1] / s2];
      const e = -(c[0] * t.b[0] - c[1] * t.b[1]), f = -(c[0] * t.b[1] + c[1] * t.b[0]);
      const m = `matrix(${c[0] / UNIT} ${c[1] / UNIT} ${-c[1] / UNIT} ${c[0] / UNIT} ${e} ${f})`;
      const cells = cellsPx(side);

      const corners = cells.flatMap(({ px }) => px);
      if (side === "right") {
        const bc = t.inv([ball.cx, ball.cy]), br = ball.r / t.scale;
        corners.push([bc[0] - br, bc[1] - br], [bc[0] + br, bc[1] + br]);
      }
      const minX = Math.min(...corners.map((p) => p[0])) - 30, maxX = Math.max(...corners.map((p) => p[0])) + 30;
      const minY = Math.min(...corners.map((p) => p[1])) - 30, maxY = Math.max(...corners.map((p) => p[1])) + 30;
      const S = 3, w = maxX - minX, h = maxY - minY;
      let g = img(photo);
      // the case as drawn (fill + the stroke that grows it), as one layer
      g += `<g opacity="0.35" transform="${m}">`;
      for (const p of plates[i]) g += `<path d="${p.d}" fill="#f0661c" stroke="#f0661c" stroke-width="${p.width}" stroke-linejoin="${p.join}"/>`;
      g += `</g><g transform="${m}">`;
      for (const p of plates[i]) g += `<path d="${p.d}" fill="none" stroke="#fde047" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 2"/>`;
      g += `</g>`;
      for (const { px } of cells) g += `<polygon points="${pts(px)}" fill="#38bdf8" fill-opacity="0.18" stroke="#38bdf8" stroke-width="0.6"/>`;
      if (side === "right") {
        const bc = t.inv([ball.cx, ball.cy]);
        g += `<circle cx="${bc[0]}" cy="${bc[1]}" r="${ball.r / t.scale}" fill="none" stroke="#38bdf8" stroke-width="0.6" stroke-dasharray="2 1"/>`;
      }
      const legend = `<div style="position:absolute;left:10px;top:8px;font:13px/1.5 -apple-system,sans-serif;color:#fff;background:rgb(0 0 0/.55);padding:6px 10px;border-radius:6px">
        ${side === "left" ? "左手" : "右手"} — <span style="color:#fb923c">■</span> zmkrt ui の筐体 (描画そのもの: 基板の輪郭 + 縁)
        <span style="color:#fde047">┅</span> 基板の輪郭 (Edge.Cuts) <span style="color:#38bdf8">■</span> ファームの配列のキー (1u)
        ${side === "right" ? `<span style="color:#38bdf8">◌</span> トラックボール (r ${(ball.r * MM).toFixed(1)} mm)` : ""}</div>`;
      const out = join(outDir, `case-overlay-${side}.png`);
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
  writeTrackball();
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
  console.error("usage: node demo/photo-fit.mjs fit | view <photo> <out.png> x y w h [scale] | overlay <url> <photo> <out-dir>");
  process.exit(2);
}
