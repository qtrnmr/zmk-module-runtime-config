/**
 * `pnpm dev:demo`: the whole /api surface from a fixed roBa fixture, so the
 * UI can be looked at with no keyboard on the USB port.
 *
 * Development only — loaded by vite.config.ts in `--mode demo` and never part
 * of the build. It is *not* the server: the routes here are a stand-in, so the
 * pytest suite (not this file) is what proves the real `/api/events` filter
 * and Host check. Nothing is ever written: every mutating route answers
 * `ok: false`.
 */
import type { Plugin } from "vite";
import fixture from "./roba.json";

type Ev = { type: "key" | "layers" | "keycode"; [k: string]: unknown };

/** node's, which this file runs in; @types/node is not a dependency. */
declare const process: { env: Record<string, string | undefined> };

/** One layer state per step; the last id is the highest. `pos`, when set, is
 *  the key the "user" presses on the way (and its keycode), so a practice-mode
 *  page has something to show and a `types=layers` page has something to drop. */
const SCRIPT: { ids: number[]; pos?: number; keycode?: number }[] = [
  { ids: [0], pos: 0, keycode: 0x14 }, // Q
  { ids: [0, 4], pos: 38 }, // hold SPACE -> NUM
  { ids: [0], pos: 12, keycode: 0x08 }, // E
  { ids: [0, 5], pos: 39 }, // hold 英数 -> ARROW
  { ids: [0] },
  { ids: [0, 6] }, // the trackball moved -> MOUSE
  { ids: [0], pos: 22, keycode: 0x1d }, // Z
  { ids: [0, 3], pos: 41 }, // hold ENTER -> FUNCTION
];

export const STEP_MS = 2500;

function layersEvent(ids: number[]): Ev {
  const mask = ids.reduce((m, id) => m | (1 << id), 0);
  return { type: "layers", mask, highest: Math.max(...ids), ids };
}

/** The same `types=` reading the server does: absent = everything. */
export function wanted(url: string): Set<string> | null {
  const raw = new URL(url, "http://x").searchParams.get("types");
  return raw ? new Set(raw.split(",").map((s) => s.trim())) : null;
}

/** The slice of node's http types the mock uses: @types/node is not a
 *  dependency, so vite's IncomingMessage / ServerResponse are opaque here. */
interface Req {
  url?: string;
  method?: string;
  on(event: string, cb: (chunk?: unknown) => void): void;
}
interface Res {
  statusCode: number;
  setHeader(k: string, v: string): void;
  writeHead(status: number, headers: Record<string, string>): void;
  write(chunk: string): void;
  end(body?: string): void;
}

const json = (res: Res, body: unknown, status = 200) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
};

type Use = { use(fn: (req: unknown, res: unknown, next: () => void) => void): unknown };

export function demoApi(): Plugin {
  let meta = fixture.ui_meta;
  const install = (middlewares: Use) =>
    middlewares.use((rawReq, rawRes, next) => {
      const req = rawReq as unknown as Req;
      const res = rawRes as unknown as Res;
      const url = req.url ?? "";
      if (!url.startsWith("/api/")) return next();
      const path = url.split("?")[0];

      if (req.method === "GET" && path === "/api/events") {
        const types = wanted(url);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        // DEMO_UNAVAILABLE=1 pnpm dev:demo: firmware built without
        // zmk__monitor, to see the fallbacks (練習モード stops, the 小窓
        // offers a layer picker).
        if (process.env.DEMO_UNAVAILABLE) {
          const error = "このファームには練習モード (zmk__monitor) がありません。焼き直しが必要です";
          res.end(`event: unavailable\ndata: ${JSON.stringify({ error })}\n\n`);
          return;
        }
        const send = (ev: Ev) => {
          if (types && !types.has(ev.type)) return;
          res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
        };
        let step = 0;
        /** A layer key held down since the last step, let go at the next. */
        let held: number | null = null;
        send(layersEvent([0]));
        console.log(`[demo] monitor stream open (types=${types ? [...types].join(",") : "all"})`);
        const timer = setInterval(() => {
          const s = SCRIPT[step++ % SCRIPT.length];
          if (held !== null) send({ type: "key", position: held, pressed: false, source: 255 });
          held = null;
          if (s.pos !== undefined) {
            send({ type: "key", position: s.pos, pressed: true, source: 255 });
            if (s.keycode !== undefined) {
              send({ type: "keycode", usage_page: 7, keycode: s.keycode, pressed: true, modifiers: 0 });
              send({ type: "keycode", usage_page: 7, keycode: s.keycode, pressed: false, modifiers: 0 });
              send({ type: "key", position: s.pos, pressed: false, source: 255 });
            } else {
              held = s.pos;
            }
          }
          send(layersEvent(s.ids));
        }, STEP_MS);
        req.on("close", () => {
          clearInterval(timer);
          console.log("[demo] monitor stream closed");
        });
        return;
      }

      if (req.method === "GET") {
        switch (path) {
          case "/api/state":
            return json(res, fixture.state);
          case "/api/features": {
            const only = new URL(url, "http://x").searchParams.get("only");
            if (!only) return json(res, fixture.features);
            const f = fixture.features as Record<string, unknown>;
            return json(res, Object.fromEntries(only.split(",").map((k) => [k, f[k]])));
          }
          case "/api/ui-meta":
            return json(res, meta);
          case "/api/backup-log":
            return json(res, { entries: [] });
        }
        return json(res, { error: `no route GET ${path}` }, 404);
      }

      if (req.method === "POST" && path === "/api/ui-meta") {
        // Groups are UI-only (a local file on the real server), so the demo
        // keeps them in memory for the life of the dev server.
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const groups = (JSON.parse(body || "{}").groups ?? []) as { name: string }[];
          meta = {
            version: 1,
            groups: groups.map((g) => ({ ...g, id: g.name.toLowerCase() })) as typeof meta.groups,
          };
          json(res, meta);
        });
        return;
      }
      if (req.method === "POST" && path === "/api/snapshot") {
        return json(res, { path: "(demo)", bytes: 0 });
      }
      return json(res, { ok: false, error: "デモではキーボードに書き込みません" });
    });
  return {
    name: "zmkrt-demo-api",
    // `pnpm dev:demo` (the source, Vite's inline styles) and
    // `pnpm exec vite preview --mode demo` (the built bundle in static/, its
    // CSS as a <link>) — the 小窓 copies those two differently.
    configureServer: (server) => void install(server.middlewares as Use),
    configurePreviewServer: (server) => void install(server.middlewares as Use),
  };
}
