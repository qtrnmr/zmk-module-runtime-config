import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fixture from "../../demo/roba.json";
import type { KeyActivator } from "../activators";
import { decorFor } from "../decor";
import type { Behavior, Layer } from "../types";
import Keyboard from "./Keyboard";

// The violet "you would press this to be here" bar on a key that also carries
// a hold badge (英数: tap 英数, hold SETTING). It sat 1px right of the badge
// and touched it; it now shares the badge's left edge with a gap above it.
// Checked on the drawn markup, not on a copy of the arithmetic.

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

  it("shares the hold badge's left edge and leaves a gap above it", () => {
    const act: KeyActivator = { kind: "key", layer: 0, pos: POS, how: "tap", behavior: "lt" };
    const bar = drawn([act]).querySelector("rect.fill-violet-400")!;
    const key = bar.closest("g")!.parentElement!; // the key's own <g>
    const badge = key.querySelector("rect.cap-badge")!;
    const [cx, cy] = translate(badge.parentElement!.parentElement); // the legend, centred on the cap
    const [bx, by] = translate(badge.parentElement); // the badge, from the centre
    const barX = Number(bar.getAttribute("x"));
    const barY = Number(bar.getAttribute("y"));
    const barH = Number(bar.getAttribute("height"));
    expect(barX).toBeCloseTo(cx + bx, 6); // same left edge
    const gap = cy + by - (barY + barH);
    expect(gap).toBeGreaterThanOrEqual(1); // not touching
    expect(gap).toBeLessThanOrEqual(3); // still reads as the top of the cap
  });
});
