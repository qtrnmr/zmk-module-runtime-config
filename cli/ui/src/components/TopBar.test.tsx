import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PIP_UNSUPPORTED } from "../pip";
import type { State } from "../types";
import TopBar from "./TopBar";

const STATE = {
  device: { name: "roBa", lock_state: "UNLOCKED", serial_port: "/dev/x" },
  layout: { name: "Default", keys: [] },
  keymap: { available_layers: 0, max_layer_name_length: 20, layers: [] },
  behaviors: [],
  keycodes: {},
  backup_log_path: "",
} as unknown as State;

function render(el: HTMLElement) {
  const root = createRoot(el);
  act(() =>
    root.render(
      <TopBar
        state={STATE}
        busy={false}
        onRefresh={() => {}}
        loadingFeatures={false}
        practice={false}
        onPractice={() => {}}
        pipOpen={false}
        onPip={() => {}}
      />,
    ),
  );
  return root;
}

describe("the 小窓 button", () => {
  let el: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    el = document.createElement("div");
    document.body.appendChild(el);
  });
  afterEach(() => {
    delete window.documentPictureInPicture;
    el.remove();
  });

  it("is off, and says why, in a browser without Document Picture-in-Picture", () => {
    const root = render(el);
    const button = el.querySelector<HTMLButtonElement>("[data-pip-button]")!;
    expect(button.disabled).toBe(true);
    expect(button.parentElement?.title).toBe(PIP_UNSUPPORTED);
    expect(el.textContent).toContain("Chrome / Edge のみ");
    act(() => root.unmount());
  });

  it("is on where the API exists", () => {
    window.documentPictureInPicture = { requestWindow: async () => window, window: null };
    const root = render(el);
    const button = el.querySelector<HTMLButtonElement>("[data-pip-button]")!;
    expect(button.disabled).toBe(false);
    expect(el.textContent).not.toContain("Chrome / Edge のみ");
    act(() => root.unmount());
  });
});
