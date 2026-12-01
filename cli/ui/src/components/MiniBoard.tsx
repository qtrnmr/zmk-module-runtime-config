import { useMemo } from "react";
import { isLayerKey } from "../board";
import { decorFor } from "../decor";
import { bounds, toBoxes, UNIT } from "../geometry";
import { pcbBounds } from "../pcbCase";
import type { Behavior, Layer, LayoutKey } from "../types";
import { KeyLabel, Plates } from "./Keyboard";

const PAD = 14;
const G = 3;

/**
 * The board, legends only: no selection, no tooltips, no combos. Drawn in the
 * same layout units, with the same caps, plates and accent as the main board
 * (the tokens in index.css), so the SVG's viewBox does the shrinking and the
 * 小窓 can be any size.
 */
export default function MiniBoard({
  layout,
  layer,
  base,
  behaviors,
}: {
  layout: { name: string; keys: LayoutKey[] };
  layer: Layer;
  /** For ▽ keys: they show, dimmed, what they fall through to. */
  base: Layer;
  /** To tell the layer keys (drawn in the accent colour) from the rest. */
  behaviors: Behavior[];
}) {
  const boxes = useMemo(() => toBoxes(layout.keys), [layout.keys]);
  const byId = useMemo(() => new Map(behaviors.map((b) => [b.id, b])), [behaviors]);
  const decor = decorFor(layout);
  const tb = decor?.trackball;
  const extra = useMemo(
    () => (tb ? [{ cx: tb.cx * UNIT, cy: tb.cy * UNIT, r: tb.r * UNIT }] : []),
    [tb],
  );
  if (!boxes.length) return null;
  let { minX, minY, maxX, maxY } = bounds(boxes);
  for (const c of extra) {
    minX = Math.min(minX, c.cx - c.r);
    minY = Math.min(minY, c.cy - c.r);
    maxX = Math.max(maxX, c.cx + c.r);
    maxY = Math.max(maxY, c.cy + c.r);
  }
  if (decor?.pcb) {
    const p = pcbBounds(decor.pcb);
    minX = Math.min(minX, p.minX * UNIT);
    minY = Math.min(minY, p.minY * UNIT);
    maxX = Math.max(maxX, p.maxX * UNIT);
    maxY = Math.max(maxY, p.maxY * UNIT);
  }
  const area = { minX: minX - PAD, minY: minY - PAD, maxX: maxX + PAD, maxY: maxY + PAD };
  const viewBox = [area.minX, area.minY, area.maxX - area.minX, area.maxY - area.minY].join(" ");

  return (
    <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
      <Plates boxes={boxes} extra={extra} pcb={decor?.pcb} />
      {extra.map((c, i) => (
        <circle key={i} cx={c.cx} cy={c.cy} r={c.r} className="cap-dim" strokeWidth={1} />
      ))}
      {boxes.map((b) => {
        const binding = layer.bindings[b.pos];
        const label = binding?.label;
        if (!label) return null;
        const transparent = "text" in label && label.text === "▽";
        const ghost = transparent ? base.bindings[b.pos]?.label : undefined;
        const accent = !transparent && isLayerKey(binding, byId);
        return (
          <g key={b.pos} transform={`rotate(${b.deg} ${b.cx} ${b.cy})`}>
            <rect
              x={b.x + G}
              y={b.y + G}
              width={b.w - 2 * G}
              height={b.h - 2 * G}
              rx={7}
              strokeWidth={1}
              className={transparent ? "cap-dim" : accent ? "cap-accent" : "cap"}
            />
            <g transform={`translate(${b.x + b.w / 2} ${b.y + b.h / 2})`}>
              {ghost ? (
                <KeyLabel label={ghost} tone="dim" />
              ) : (
                <KeyLabel label={label} tone={accent ? "accent" : "normal"} />
              )}
            </g>
          </g>
        );
      })}
    </svg>
  );
}
