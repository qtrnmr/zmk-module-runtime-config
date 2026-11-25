import { comboKeysText, labelText } from "../board";
import type { Combos, Layer, Selection } from "../types";
import { layerLabel } from "../types";

/**
 * Every combo the firmware knows, in the コンボ tab under the board: the board
 * only draws the ones active on the current layer, so this is the one place
 * you can see that a chord exists but is scoped to another layer.
 * The tab (BoardTabs) holds the "盤面に表示" switch.
 */
export default function ComboList({
  combos,
  layers,
  base,
  currentLayer,
  selected,
  hover,
  onHover,
  onSelect,
}: {
  /** null while /api/features is still in flight. */
  combos: Combos | null;
  layers: Layer[];
  base: Layer | undefined;
  currentLayer: number;
  selected: number | null;
  hover: number | null;
  onHover(index: number | null): void;
  onSelect(sel: Selection): void;
}) {
  if (combos && !combos.available) return null;
  const entries = combos?.available ? combos.entries : [];

  return !combos ? (
    <p className="px-3 py-2 text-xs text-zinc-500">読み込み中…</p>
  ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-0.5">
          {entries.map((c) => {
            const scoped = c.layers.length > 0;
            const active = !scoped || c.layers.includes(currentLayer);
            const on = c.layers
              .map((i) => {
                const l = layers.find((x) => x.index === i);
                return l ? layerLabel(l) : String(i);
              })
              .join(", ");
            const isSel = selected === c.index;
            return (
              <li key={c.index}>
                <button
                  onMouseEnter={() => onHover(c.index)}
                  onMouseLeave={() => onHover(null)}
                  onClick={() => onSelect({ kind: "combo", index: c.index })}
                  title={`コンボ ${c.index}${scoped ? ` · 有効レイヤー: ${on}` : ""}`}
                  className={
                    "flex w-full items-baseline gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition-colors " +
                    (isSel
                      ? "bg-zinc-800 font-medium text-zinc-100 ring-1 ring-zinc-700"
                      : hover === c.index
                        ? "bg-zinc-800 text-zinc-100"
                        : active
                          ? "text-zinc-200 hover:bg-zinc-800"
                          : "text-zinc-500 hover:bg-zinc-800")
                  }
                >
                  <span className="shrink-0 font-mono">{comboKeysText(c, base)}</span>
                  <span className="text-zinc-600">→</span>
                  <span className="truncate">{labelText(c.effective.label, "?")}</span>
                  {!active && (
                    <span
                      className={
                        "ml-auto max-w-[96px] shrink-0 truncate text-[10px] text-zinc-500"
                      }
                    >
                      {on}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
          {!entries.length && (
            <li className="px-2 py-1 text-xs text-zinc-500">コンボはありません</li>
          )}
        </ul>
  );
}
