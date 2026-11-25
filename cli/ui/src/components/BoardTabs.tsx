import { useEffect, useState, type ComponentProps } from "react";
import { layerKeyRows } from "../activators";
import ComboList from "./ComboList";
import LayerKeyList from "./LayerKeyList";

type TabId = "combos" | "layerkeys";
const TAB_KEY = "zmkrt.boardTab";

/**
 * The card under the board (after conductor studio's tabs): the lists that
 * used to sit under the layer card — every combo, every layer-switch key —
 * one tab each, with a count. Lists flow into columns, so the card stays
 * short and the board keeps the height.
 */
export default function BoardTabs({
  combo,
  layerKeys,
  showCombos,
  onToggleCombos,
}: {
  combo: ComponentProps<typeof ComboList>;
  layerKeys: ComponentProps<typeof LayerKeyList>;
  /** Whether the board draws combo links. */
  showCombos: boolean;
  onToggleCombos(v: boolean): void;
}) {
  const combos = combo.combos;
  const comboCount = combos?.available ? combos.entries.length : 0;
  const keyCount = layerKeyRows(layerKeys.byTarget).length;
  // A keyboard without the combos RPC gets no tab rather than an empty one
  // that suggests it simply has no combos.
  const tabs: { id: TabId; label: string; count: number }[] = [
    ...(combos && !combos.available ? [] : [{ id: "combos" as const, label: "コンボ", count: comboCount }]),
    ...(keyCount ? [{ id: "layerkeys" as const, label: "レイヤー切替キー", count: keyCount }] : []),
  ];
  const [tab, setTab] = useState<TabId>(() => {
    try {
      return localStorage.getItem(TAB_KEY) === "layerkeys" ? "layerkeys" : "combos";
    } catch {
      return "combos";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* a private window: the tab is simply not remembered */
    }
  }, [tab]);

  if (!tabs.length) return null;
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <section className="mx-4 mb-3 flex max-h-52 shrink-0 flex-col overflow-hidden rounded-2xl border border-zinc-700/70 bg-zinc-900 shadow-sm">
      <nav className="flex items-stretch border-b border-zinc-800 px-2 text-xs">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-selected={current === t.id}
            role="tab"
            className={
              "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 transition-colors " +
              (current === t.id
                ? "border-zinc-100 font-medium text-zinc-100"
                : "border-transparent text-zinc-500 hover:text-zinc-300")
            }
          >
            {t.label}
            <span className="rounded-full bg-zinc-800 px-1.5 py-px font-mono text-[10px] text-zinc-400">
              {t.count}
            </span>
          </button>
        ))}
        {current === "combos" && (
          <label
            title="盤面にコンボの線とピルを描く"
            className="ml-auto flex cursor-pointer items-center gap-1.5 pr-2 text-[11px] text-zinc-400"
          >
            盤面に表示
            <span
              className={
                "relative inline-block h-4 w-7 rounded-full transition-colors " +
                (showCombos ? "bg-zinc-100" : "bg-zinc-700")
              }
            >
              <input
                type="checkbox"
                checked={showCombos}
                onChange={(e) => onToggleCombos(e.target.checked)}
                className="peer absolute inset-0 cursor-pointer opacity-0"
              />
              <span
                className={
                  "absolute top-0.5 h-3 w-3 rounded-full bg-zinc-900 shadow transition-all " +
                  (showCombos ? "left-3.5" : "left-0.5")
                }
              />
            </span>
          </label>
        )}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {current === "combos" ? <ComboList {...combo} /> : <LayerKeyList {...layerKeys} />}
      </div>
    </section>
  );
}
