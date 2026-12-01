#!/usr/bin/env node
/**
 * The right half's case outline, as zmkrt ui draws it, beside a photo of the
 * real thing — one PNG to judge the silhouette by eye.
 *
 *   pnpm dev:demo --host 127.0.0.1 --port 5174 &
 *   node demo/silhouette-vs-photo.mjs http://127.0.0.1:5174/ <photo.jpeg> <out.png> [degrees]
 *
 * The photo is taken at an angle, so the drawing is shown twice: as drawn,
 * and turned by `degrees` (default 16) to sit like the photo. Same driver as
 * shoot.mjs: the installed Chrome over the DevTools protocol, nothing
 * installed. Development only.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME =
  process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [url, photo, out, deg = "16"] = process.argv.slice(2);
if (!url || !photo || !out) {
  console.error("usage: node demo/silhouette-vs-photo.mjs <url> <photo> <out.png> [degrees]");
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), "zmkrt-silhouette-"));
const chrome = spawn(CHROME, [
  "--headless=new",
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--hide-scrollbars",
  "about:blank",
]);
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
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id === undefined) return;
  const p = pending.get(msg.id);
  pending.delete(msg.id);
  msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression, s) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
  return r.result.value;
};

try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: s } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, s);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false }, s);
  await send("Page.navigate", { url }, s);
  let box = null;
  for (let i = 0; i < 50 && !box; i++) {
    await sleep(200);
    box = await evaluate(`(() => {
      const p = document.querySelector('[data-plate="1"]');
      if (!p) return null;
      // only the right half: the left one's tip reaches into the crop
      const l = document.querySelector('[data-plate="0"]');
      if (l) l.style.display = "none";
      const r = p.getBoundingClientRect();
      return { x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 24 };
    })()`, s);
  }
  if (!box) throw new Error("no right-half plate ([data-plate=1]) on the page");
  await sleep(800); // fonts
  const { data: drawn } = await send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } }, s);
  const photoData = readFileSync(photo).toString("base64");

  const html = `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; background: #f0f1ee; font: 14px/1.4 -apple-system, "Hiragino Sans", sans-serif; color: #1c1c1a; }
    .row { display: flex; gap: 28px; align-items: center; padding: 24px; }
    figure { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 10px; }
    figcaption { font-size: 13px; color: #6b6b65; }
    .photo { height: 640px; border-radius: 8px; }
    .drawn { width: 430px; }
    .turned { width: 430px; transform: rotate(${Number(deg)}deg); margin: 60px 0; }
  </style>
  <div class="row">
    <figure><img class="photo" src="data:image/jpeg;base64,${photoData}">
      <figcaption>実物 (roBaish 右手、トラックボールのモジュールは外して右下に置いてある)</figcaption></figure>
    <figure><img class="turned" src="data:image/png;base64,${drawn}">
      <figcaption>zmkrt ui の筐体 (基板の設計データの輪郭 + 縁、ファームの配列のキー)、写真に合わせて ${deg}° 回転</figcaption></figure>
    <figure><img class="drawn" src="data:image/png;base64,${drawn}">
      <figcaption>同じもの、回転なし</figcaption></figure>
  </div>`;
  await send("Emulation.setDeviceMetricsOverride", { width: 1560, height: 760, deviceScaleFactor: 1, mobile: false }, s);
  const { frameTree } = await send("Page.getFrameTree", {}, s);
  await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html }, s);
  await sleep(500);
  const { data } = await send("Page.captureScreenshot", { format: "png" }, s);
  writeFileSync(out, Buffer.from(data, "base64"));
  console.log(out);
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
