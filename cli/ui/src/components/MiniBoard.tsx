import { useMemo } from "react";
import { bounds, toBoxes } from "../geometry";
import type { Layer, LayoutKey } from "../types";
import { KeyLabel } from "./Keyboard";

const PAD = 6;
const G = 3;

/**
 * The board, legends only: no selection, no tooltips, no combos. Drawn in the
 * same layout units as the main board, so the SVG's viewBox does the shrinking
 * and the 小窓 can be any size.
 */
export default function MiniBoard({
  layout,
  layer,
  base,
}: {
  layout: { keys: LayoutKey[] };
  layer: Layer;
  /** For ▽ keys: they show, dimmed, what they fall through to. */
  base: Layer;
}) {
  const boxes = useMemo(() => toBoxes(layout.keys), [layout.keys]);
  const { minX, minY, maxX, maxY } = useMemo(() => bounds(boxes), [boxes]);
  if (!boxes.length) return null;
  const viewBox = [minX - PAD, minY - PAD, maxX - minX + PAD * 2, maxY - minY + PAD * 2].join(" ");

  return (
    <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
      {boxes.map((b) => {
        const label = layer.bindings[b.pos]?.label;
        if (!label) return null;
        const transparent = "text" in label && label.text === "▽";
        const ghost = transparent ? base.bindings[b.pos]?.label : undefined;
        return (
          <g key={b.pos} transform={`rotate(${b.deg} ${b.cx} ${b.cy})`}>
            <rect
              x={b.x + G}
              y={b.y + G}
              width={b.w - 2 * G}
              height={b.h - 2 * G}
              rx={7}
              strokeWidth={1}
              className={transparent ? "fill-zinc-900/60 stroke-zinc-800" : "fill-zinc-800 stroke-zinc-700"}
            />
            <g transform={`translate(${b.x + b.w / 2} ${b.y + b.h / 2})`}>
              {ghost ? <KeyLabel label={ghost} dim /> : <KeyLabel label={label} />}
            </g>
          </g>
        );
      })}
    </svg>
  );
}
