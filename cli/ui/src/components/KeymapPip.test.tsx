import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { State } from "../types";
import KeymapPip from "./KeymapPip";

/** Records what the component asks for; the test fires the events. */
class FakeEventSource {
  static all: FakeEventSource[] = [];
  listeners = new Map<string, ((e: MessageEvent) => void)[]>();
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(name: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  emit(name: string, data: object) {
    for (const fn of this.listeners.get(name) ?? []) fn({ data: JSON.stringify(data) } as MessageEvent);
  }
}

const cap = (pos: number, text: string) => ({
  pos,
  behavior_id: 1,
  param1: 0,
  param2: 0,
  label: { text, behavior: "Key Press" },
});
const STATE = {
  device: { name: "t", lock_state: "UNLOCKED", serial_port: "" },
  layout: {
    name: "t",
    keys: [0, 1].map((pos) => ({ pos, x: pos * 100, y: 0, w: 100, h: 100, r: 0, rx: 0, ry: 0 })),
  },
  keymap: {
    available_layers: 0,
    max_layer_name_length: 20,
    layers: [
      { index: 0, id: 0, name: "DEFAULT", bindings: [cap(0, "Q"), cap(1, "W")] },
      { index: 1, id: 1, name: "NUM", bindings: [cap(0, "1"), cap(1, "2")] },
    ],
  },
  behaviors: [],
  keycodes: {},
  backup_log_path: "",
} as unknown as State;

describe("KeymapPip", () => {
  let el: HTMLDivElement;
  const saved = globalThis.EventSource;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    FakeEventSource.all = [];
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    el = document.createElement("div");
    document.body.appendChild(el);
  });
  afterEach(() => {
    globalThis.EventSource = saved;
    el.remove();
  });

  it("listens to layer events only, follows them, and stops listening when closed", () => {
    const root = createRoot(el);
    act(() => root.render(<KeymapPip state={STATE} />));
    expect(FakeEventSource.all.map((s) => s.url)).toEqual(["/api/events?types=layers"]);
    const src = FakeEventSource.all[0];
    expect(el.textContent).toContain("DEFAULT");

    act(() => src.emit("layers", { mask: 0b11, highest: 1, ids: [0, 1] }));
    expect(el.querySelector("header")?.textContent).toContain("NUM");
    expect(el.textContent).toContain("追従中");

    act(() => root.unmount()); // the window was closed: its stream must go too
    expect(src.closed).toBe(true);
  });

  it("offers a hand-picked layer when the firmware cannot follow", () => {
    const root = createRoot(el);
    act(() => root.render(<KeymapPip state={STATE} />));
    act(() => FakeEventSource.all[0].emit("unavailable", { error: "no zmk__monitor" }));
    const select = el.querySelector("select");
    expect(select).not.toBeNull();
    act(() => {
      select!.value = "1";
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(el.querySelector("header")?.textContent).toContain("NUM");
    act(() => root.unmount());
  });
});
