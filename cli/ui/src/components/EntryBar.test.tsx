import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fixture from "../../demo/roba.json";
import type { KeyActivator } from "../activators";
import { decorFor } from "../decor";
import type { Behavior, Layer } from "../types";
import Keyboard from "./Keyboard";

// The violet "you would press this to be here" bar on a key that also carries
// a hold badge (英数: tap 英数, hold SETTING). The badge used to sit in the
// top-left corner under a centred bar, which looked shifted; both are centred
// now, and the bar keeps to the straight part of the cap's top edge (a longer
// one ran into the rounded corners). Checked on the drawn markup.

const layers = fixture.state.keymap.layers as unknown as Layer[];
const behaviors = fixture.state.behaviors as unknown as Behavior[];
const layout = fixture.state.layout;
const none = () => {};
const POS = 37; // 英数, a layer-tap with the SETTING badge

function drawn(activators: KeyActivator[]) {
  const html = renderToStaticMarkup(
    <Keyboard
      layout={layout}
      layer={layers[0]}
      base={layers[0]}
      selection={null}
      onSelect={none}
      combos={[]}
      showCombos={false}
      encoder={null}
      decor={decorFor(layout)}
      hoverCombo={null}
      onHoverCombo={none}
      onTrackball={none}
      activators={activators}
      behaviors={behaviors}
      keycodes={fixture.state.keycodes}
      layers={layers}
      macros={null}
    />,
  );
  return new DOMParser().parseFromString(html, "text/html");
}

const translate = (el: Element | null): [number, number] => {
  const m = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(el?.getAttribute("transform") ?? "");
  if (!m) throw new Error("no translate on " + el?.outerHTML.slice(0, 80));
  return [Number(m[1]), Number(m[2])];
};

describe("the layer-entry bar", () => {
  it("is drawn on the key that enters the layer, and only there", () => {
    expect(drawn([]).querySelectorAll("rect.fill-violet-400")).toHaveLength(0);
    const act: KeyActivator = { kind: "key", layer: 0, pos: POS, how: "tap", behavior: "lt" };
    expect(drawn([act]).querySelectorAll("rect.fill-violet-400")).toHaveLength(1);
  });

  it("is centred with the hold badge, above it, clear of the cap's corners", () => {
    const act: KeyActivator = { kind: "key", layer: 0, pos: POS, how: "tap", behavior: "lt" };
    const bar = drawn([act]).querySelector("rect.fill-violet-400")!;
    const key = bar.closest("g")!.parentElement!; // the key's own <g>
    const cap = key.querySelector("rect")!; // the cap is the key's first shape
    const badge = key.querySelector("rect.cap-badge")!;
    const [cx, cy] = translate(badge.parentElement!.parentElement); // the legend, centred on the cap
    const [bx, by] = translate(badge.parentElement); // the badge, from the centre
    const n = (el: Element, a: string) => Number(el.getAttribute(a));
    const barMid = n(bar, "x") + n(bar, "width") / 2;
    const badgeMid = cx + bx + n(badge, "width") / 2;
    expect(barMid).toBeCloseTo(cx, 6); // the bar is centred on the cap
    expect(badgeMid).toBeCloseTo(cx, 6); // and so is the badge
    const gap = cy + by - (n(bar, "y") + n(bar, "height"));
    expect(gap).toBeGreaterThanOrEqual(1); // not touching
    expect(gap).toBeLessThanOrEqual(3); // still reads as the top of the cap
    const rx = n(cap, "rx");
    expect(n(bar, "x")).toBeGreaterThanOrEqual(n(cap, "x") + rx); // clear of the left corner
    expect(n(bar, "x") + n(bar, "width")).toBeLessThanOrEqual(n(cap, "x") + n(cap, "width") - rx); // and the right
  });
});
