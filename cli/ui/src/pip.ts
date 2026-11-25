/**
 * 小窓: the keymap in an always-on-top window (Chrome's Document
 * Picture-in-Picture), following the layer the keyboard is on.
 *
 * The window is fed by its own `/api/events?types=layers` stream — the server
 * drops every keystroke before it leaves, so a window left open all day never
 * sees what is typed. Turning the firmware's monitor on and off is the
 * server's job: it counts the open streams (DeviceSession.monitor_clients),
 * so 練習モード and the 小窓 share one firmware stream with no counting here.
 *
 * What the window shows is decided with the practice-mode reducer, so a layer
 * event means the same thing on the board and in the window.
 */
import { followIndex, initial, reduce, type PracticeEvent, type PracticeState } from "./practice";
import type { Layer } from "./types";

/** The slice of the Document Picture-in-Picture API used here. Not in
 *  TypeScript's lib.dom yet; Chrome / Edge 116+ only. */
export interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  readonly window: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPicture;
  }
}

export const PIP_UNSUPPORTED =
  "このブラウザには小窓の機能 (Document Picture-in-Picture) がありません。Chrome か Edge (116 以降) で開いてください。";

export function pipSupported(w: Window = window): boolean {
  return typeof w.documentPictureInPicture?.requestWindow === "function";
}

export interface PipState {
  /** What the stream has said so far; null before its first layers event. */
  live: PracticeState | null;
  /** Set when the firmware has no zmk__monitor: the window cannot follow and
   *  falls back to a layer picked by hand. */
  unavailable: string | null;
  /** The layer *index* picked by hand. */
  manual: number;
}

export function pipInitial(): PipState {
  return { live: null, unavailable: null, manual: 0 };
}

/** Fold one event in. Only `layers` moves the window; anything else that
 *  arrives (it should not, with types=layers) changes nothing it draws. */
export function pipReduce(state: PipState, ev: PracticeEvent): PipState {
  if (ev.type !== "layers") return state;
  return { ...state, live: reduce(state.live ?? initial(), ev) };
}

export function pipUnavailable(state: PipState, message: string): PipState {
  return { ...state, unavailable: message };
}

/** The layer index the window draws: the highest active layer while the
 *  stream is live (as 練習モード does), the one picked by hand otherwise. */
export function pipLayerIndex(state: PipState, layers: Layer[]): number {
  if (!layers.length) return 0;
  if (state.live && !state.unavailable) return followIndex(state.live, layers);
  return Math.min(Math.max(state.manual, 0), layers.length - 1);
}

/**
 * Give the window the page's styles. It starts as an empty about:blank
 * document, so every sheet is copied in: a linked one (the built bundle's CSS)
 * as a `<link>` to its absolute URL — its own `url()`s then resolve against
 * the CSS file, as they do in the page — and an inline one (Vite's dev
 * server) as the text of its rules.
 */
export function copyStyles(
  from: Pick<Document, "styleSheets">,
  to: Pick<Document, "createElement" | "head">,
): void {
  for (const sheet of Array.from(from.styleSheets)) {
    if (sheet.href) {
      const link = to.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      to.head.appendChild(link);
      continue;
    }
    let text = "";
    try {
      text = Array.from(sheet.cssRules, (r) => r.cssText).join("\n");
    } catch {
      continue; // a sheet whose rules cannot be read has nothing to copy
    }
    const style = to.createElement("style");
    style.textContent = text;
    to.head.appendChild(style);
  }
}
