#!/usr/bin/env node
/**
 * Screenshots of the demo UI, taken the same way every time so a before and an
 * after can be compared: the installed Chrome, driven over the DevTools
 * protocol (node 24 has WebSocket built in, so nothing is installed).
 *
 *   pnpm dev:demo --host 127.0.0.1 --port 5174 &
 *   node demo/shoot.mjs http://127.0.0.1:5174/ <out-dir> <prefix>
 *
 * Writes <prefix>-keymap-DEFAULT.png, <prefix>-keymap-NUM.png,
 * <prefix>-keymap-inspector.png (DEFAULT, the SPACE / NUM thumb key selected),
 * <prefix>-pip.png (the 小窓, opened for real by clicking its button —
 * a trusted CDP click counts as the user activation the API asks for) and
 * <prefix>-pip-follow.png (the same window after the demo stream has moved
 * to another layer; the script fails if it does not follow). TABS=1 adds
 * <prefix>-tab-{macro,condlayer,trackball}.png and, over the macro page,
 * <prefix>-over-{legend,menu,changelog,reset}.png.
 * Development only; never part of the build.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME =
  process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [url, outDir, prefix = "shot"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node demo/shoot.mjs <url> <out-dir> [prefix]");
  process.exit(2);
}
const W = 1440;
const H = 900;
const headless = process.env.HEADED ? [] : ["--headless=new"];

const profile = mkdtempSync(join(tmpdir(), "zmkrt-shoot-"));
const chrome = spawn(CHROME, [
  ...headless,
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  `--window-size=${W},${H}`,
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
const listeners = [];
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
  } else {
    for (const l of listeners) l(msg);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every target that exists before the 小窓 is asked for, so the window is
 *  the one page target that was not here yet. */
const known = new Set();
listeners.push((m) => {
  if (m.method === "Target.targetCreated") known.add(m.params.targetInfo.targetId);
});
await send("Target.setDiscoverTargets", { discover: true });
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId: s } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Page.enable", {}, s);
await send("Runtime.enable", {}, s);
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false }, s);

const evaluate = async (expression, session = s) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "eval failed");
  return r.result.value;
};
const shot = async (name, session = s) => {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, session);
  const path = join(outDir, `${prefix}-${name}.png`);
  writeFileSync(path, Buffer.from(data, "base64"));
  console.log(path);
};
/** Click the button around the first leaf whose text is exactly `text` (a
 *  layer name in the layer list). */
const clickText = (text) =>
  evaluate(`(() => {
    const leaf = [...document.querySelectorAll("button *, button")]
      .find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)});
    if (!leaf) throw new Error("no button with text " + ${JSON.stringify(text)});
    leaf.closest("button").click();
    return true;
  })()`);

try {
  await send("Page.navigate", { url }, s);
  for (let i = 0; i < 50; i++) {
    const ready = await evaluate(`!!document.querySelector("svg") && !document.body.innerText.includes("読み込み中")`).catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  await sleep(800); // features + fonts
  await clickText("DEFAULT");
  await sleep(300);
  await shot("keymap-DEFAULT");
  await clickText("NUM");
  await sleep(300);
  await shot("keymap-NUM");

  // The key inspector: DEFAULT, the SPACE / NUM thumb key (position 38).
  await clickText("DEFAULT");
  await evaluate(`(() => {
    const caps = document.querySelectorAll("svg g.cursor-pointer");
    caps[38].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  })()`);
  await sleep(500);
  await shot("keymap-inspector");

  // The other screens, only to see that they did not change (TABS=1).
  if (process.env.TABS) {
    for (const [label, name] of [["マクロ", "macro"], ["条件レイヤー", "condlayer"], ["トラックボール", "trackball"]]) {
      await evaluate(`(() => {
        const b = [...document.querySelectorAll("nav button, aside button, button")]
          .find((e) => e.getAttribute("title") === ${JSON.stringify(label)} || e.getAttribute("aria-label") === ${JSON.stringify(label)} || e.textContent.includes(${JSON.stringify(label)}));
        if (!b) throw new Error("no tab " + ${JSON.stringify(label)});
        b.click();
      })()`);
      await sleep(600);
      await shot(`tab-${name}`);
    }
    // What opens over any screen, seen over the macro page (it is open now
    // after the loop above): the legend, the rail's … menu, the change log,
    // the reset confirmation. Each from a fresh page, so none is left open.
    const tab = (label) =>
      `[...document.querySelectorAll("button")].find((e) => e.getAttribute("title") === ${JSON.stringify(label)}).click()`;
    const overlays = [
      ["legend", `document.querySelector("button[aria-label='記号の凡例']").click()`],
      ["menu", `document.querySelector("button[title='その他']").click()`],
      ["changelog", `(async () => { document.querySelector("button[title='その他']").click(); await new Promise((r) => setTimeout(r, 200)); [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "変更履歴").click(); })()`],
      ["reset", `(async () => { document.querySelector("button[title='その他']").click(); await new Promise((r) => setTimeout(r, 200)); [...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "リセット…").click(); })()`],
    ];
    for (const [name, open] of overlays) {
      await send("Page.reload", {}, s);
      await sleep(1800);
      await evaluate(tab("マクロ"));
      await sleep(400);
      await evaluate(open);
      await sleep(500);
      await shot(`over-${name}`);
    }
    await send("Page.reload", {}, s);
    await sleep(1800);
  }

  // The 小窓: find its button, click it with a real (trusted) mouse event.
  const box = await evaluate(`(() => {
    const b = document.querySelector("[data-pip-button]");
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) {
    console.log("(no 小窓 button on this page — skipped)");
  } else {
    const before = new Set(known);
    const opened = new Promise((resolve) =>
      listeners.push((m) => {
        const t = m.params?.targetInfo;
        if (process.env.DEBUG && m.method?.startsWith("Target.")) console.log(m.method, t?.type, t?.url);
        // The window is a page target of its own; workers come and go too.
        if (m.method === "Target.targetCreated" && !before.has(t.targetId) && t.type === "page") {
          resolve(t);
        }
      }),
    );
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 }, s);
    }
    const info = await Promise.race([opened, sleep(5000).then(() => null)]);
    if (!info) throw new Error("the 小窓 did not open");
    const { sessionId: p } = await send("Target.attachToTarget", { targetId: info.targetId, flatten: true });
    await send("Runtime.enable", {}, p);
    // Headless gives the window no real size; pin the one the app asks for.
    await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 250, deviceScaleFactor: 2, mobile: false }, p);
    await sleep(1500); // styles copied + the first layers event
    await shot("pip", p);
    // The demo stream moves to another layer every few seconds: the window
    // has to follow it without anyone touching the page.
    const first = await evaluate(`document.querySelector("header")?.textContent ?? ""`, p);
    let now = first;
    for (let i = 0; i < 40 && now === first; i++) {
      await sleep(250);
      now = await evaluate(`document.querySelector("header")?.textContent ?? ""`, p);
    }
    if (now === first) throw new Error("the 小窓 did not follow a layer change");
    await sleep(200);
    await shot("pip-follow", p);
    console.log(`小窓: "${first}" -> "${now}"`);
  }
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
