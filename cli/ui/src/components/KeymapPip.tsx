import { useCallback, useEffect, useState } from "react";
import { openEvents } from "../api";
import { activeLayerNames } from "../practice";
import {
  copyStyles,
  pipInitial,
  pipLayerIndex,
  pipReduce,
  pipUnavailable,
  type PipState,
} from "../pip";
import type { State } from "../types";
import { layerLabel } from "../types";
import MiniBoard from "./MiniBoard";

/** First size of the 小窓, in CSS px; the user can resize it from there. */
const PIP_SIZE = { width: 560, height: 250 };

/**
 * The always-on-top window itself. `open()` must run inside a click handler:
 * the browser only grants the window to a user gesture. Closing it (its own ✕,
 * or `close()`) fires `pagehide`, which unmounts the portal and with it the
 * event stream — the server then switches the firmware's monitor off once no
 * other page is listening.
 */
export function usePipWindow() {
  const [win, setWin] = useState<Window | null>(null);

  const open = useCallback(async () => {
    const api = window.documentPictureInPicture;
    if (!api) return;
    const w = await api.requestWindow(PIP_SIZE);
    copyStyles(document, w.document);
    w.document.title = "zmkrt 小窓";
    w.document.documentElement.lang = "ja";
    w.document.documentElement.className = document.documentElement.className;
    w.document.body.className = document.body.className;
    w.addEventListener("pagehide", () => setWin(null), { once: true });
    setWin(w);
  }, []);

  const close = useCallback(() => win?.close(), [win]);

  // The page going away takes the window with it; this covers a remount.
  useEffect(() => () => win?.close(), [win]);

  return { win, open, close };
}

/** What is drawn inside the 小窓: the layer name and the board's legends. */
export default function KeymapPip({ state }: { state: State }) {
  const [pip, setPip] = useState<PipState>(pipInitial);

  useEffect(
    () =>
      openEvents(
        (ev) => setPip((s) => pipReduce(s, ev)),
        (message) => setPip((s) => pipUnavailable(s, message)),
        ["layers"],
      ),
    [],
  );

  const layers = state.keymap.layers;
  if (!layers.length) return null;
  const index = pipLayerIndex(pip, layers);
  const layer = layers[index];
  const stack = pip.live && !pip.unavailable ? activeLayerNames(pip.live, layers) : [];

  return (
    <div
      data-theme="studio"
      className="flex h-screen select-none flex-col overflow-hidden bg-zinc-950 text-zinc-100"
    >
      <header className="flex min-w-0 items-center gap-2 px-3 pt-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 shadow-sm">
          <span className="font-mono text-[10px] text-zinc-500">{layer.index}</span>
          <span className="truncate text-sm font-semibold">{layerLabel(layer)}</span>
        </span>
        {stack.length > 1 && (
          <span className="truncate text-[11px] text-zinc-500">{stack.join(" + ")}</span>
        )}
        {pip.unavailable ? (
          <select
            aria-label="表示するレイヤー"
            value={index}
            onChange={(e) => setPip((s) => ({ ...s, manual: Number(e.target.value) }))}
            className="ml-auto rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-xs"
          >
            {layers.map((l) => (
              <option key={l.id} value={l.index}>
                {l.index} {layerLabel(l)}
              </option>
            ))}
          </select>
        ) : (
          <span
            className={
              "ml-auto flex shrink-0 items-center gap-1 text-[11px] " +
              (pip.live ? "text-emerald-300" : "text-zinc-500")
            }
          >
            <span
              className={
                "h-1.5 w-1.5 rounded-full " + (pip.live ? "bg-emerald-400" : "bg-zinc-600")
              }
            />
            {pip.live ? "追従中" : "接続中…"}
          </span>
        )}
      </header>
      {pip.unavailable && (
        <p className="truncate px-3 pt-1 text-[11px] text-amber-300/80" title={pip.unavailable}>
          このファームは層の変化を送れません。表示する層を選んでください。
        </p>
      )}
      <div className="min-h-0 flex-1 px-2 pb-2 pt-1">
        <MiniBoard
          layout={state.layout}
          layer={layer}
          base={layers[0]}
          behaviors={state.behaviors}
        />
      </div>
    </div>
  );
}
