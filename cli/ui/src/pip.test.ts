import { describe, expect, it } from "vitest";
import { eventsUrl } from "./api";
import {
  copyStyles,
  pipInitial,
  pipLayerIndex,
  pipReduce,
  pipSupported,
  pipUnavailable,
  type PipState,
} from "./pip";
import type { PracticeEvent } from "./practice";
import type { Layer } from "./types";

const layer = (index: number, name: string): Layer => ({ index, id: index, name, bindings: [] });
const LAYERS = ["DEFAULT", "APPLE", "ANDROID", "FUNCTION", "NUM", "ARROW"].map((n, i) =>
  layer(i, n),
);

const layers = (ids: number[]): PracticeEvent => ({
  type: "layers",
  mask: ids.reduce((m, id) => m | (1 << id), 0),
  highest: Math.max(...ids),
  ids,
});
const key: PracticeEvent = { type: "key", position: 38, pressed: true, source: 255 };
const keycode: PracticeEvent = {
  type: "keycode",
  usage_page: 7,
  keycode: 4,
  pressed: true,
  modifiers: 0,
};

const run = (events: PracticeEvent[], from: PipState = pipInitial()) =>
  events.reduce(pipReduce, from);

describe("which layer the 小窓 draws", () => {
  it("starts on the base layer before the stream has said anything", () => {
    expect(pipLayerIndex(pipInitial(), LAYERS)).toBe(0);
  });

  it("follows the highest active layer while a layer key is held, and comes back", () => {
    let s = run([layers([0])]);
    expect(pipLayerIndex(s, LAYERS)).toBe(0);
    s = pipReduce(s, layers([0, 4])); // hold SPACE -> NUM
    expect(pipLayerIndex(s, LAYERS)).toBe(4);
    s = pipReduce(s, layers([0])); // let go
    expect(pipLayerIndex(s, LAYERS)).toBe(0);
  });

  it("is moved by layer events only, never by keys", () => {
    const s = run([layers([0, 5]), key, keycode]);
    expect(pipLayerIndex(s, LAYERS)).toBe(5);
    expect(run([key, keycode])).toEqual(pipInitial());
  });

  it("clamps a layer the keymap no longer has", () => {
    expect(pipLayerIndex(run([layers([0, 12])]), LAYERS)).toBe(LAYERS.length - 1);
  });

  it("falls back to the layer picked by hand when the firmware cannot follow", () => {
    let s = pipUnavailable(run([layers([0, 4])]), "no zmk__monitor");
    s = { ...s, manual: 2 };
    expect(pipLayerIndex(s, LAYERS)).toBe(2);
    expect(pipLayerIndex({ ...s, manual: 99 }, LAYERS)).toBe(LAYERS.length - 1);
  });

  it("has nothing to draw without layers", () => {
    expect(pipLayerIndex(run([layers([0, 4])]), [])).toBe(0);
  });
});

describe("eventsUrl", () => {
  it("asks the server for layer events only when told to", () => {
    expect(eventsUrl(["layers"])).toBe("/api/events?types=layers");
    expect(eventsUrl()).toBe("/api/events");
  });
});

describe("pipSupported", () => {
  it("needs documentPictureInPicture.requestWindow", () => {
    const yes = { documentPictureInPicture: { requestWindow: async () => window } };
    expect(pipSupported(yes as unknown as Window)).toBe(true);
    expect(pipSupported({} as Window)).toBe(false);
  });
});

describe("copyStyles", () => {
  it("links a linked sheet by its absolute URL and copies an inline one as text", () => {
    const from = {
      styleSheets: [
        { href: "http://127.0.0.1:8760/assets/index-x.css", cssRules: [] },
        { href: null, cssRules: [{ cssText: ".a { color: red; }" }, { cssText: ".b { margin: 0px; }" }] },
        {
          href: null,
          get cssRules(): CSSRule[] {
            throw new DOMException("cross-origin", "SecurityError");
          },
        },
      ],
    } as unknown as Document;
    const to = document.implementation.createHTMLDocument("pip");
    copyStyles(from, to);
    const link = to.head.querySelector("link");
    expect(link?.rel).toBe("stylesheet");
    expect(link?.getAttribute("href")).toBe("http://127.0.0.1:8760/assets/index-x.css");
    const styles = to.head.querySelectorAll("style");
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toBe(".a { color: red; }\n.b { margin: 0px; }");
  });
});
