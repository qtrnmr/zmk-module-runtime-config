import { describe, expect, it } from "vitest";
import { ROBA_CASE } from "./caseOutline";
import { ROBA_TRACKBALL } from "./caseTrackball";
import { decorFor } from "./decor";

describe("decorFor", () => {
  it("knows the roBa layout by name and key count", () => {
    const d = decorFor({ name: "Default", keys: new Array(43) });
    expect(d?.encoders).toEqual([{ sensor: 0, pos: 15 }]);
    // the case is the generated one from the PCB (demo/kicad_layout.py) and
    // the ball the one fitted from the photo (demo/photo-fit.mjs fit), not
    // numbers written by hand
    expect(d?.trackball).toBe(ROBA_TRACKBALL);
    expect(d?.pcb).toBe(ROBA_CASE);
  });
  it("returns undefined for an unknown layout", () => {
    expect(decorFor({ name: "Default", keys: new Array(42) })).toBeUndefined();
  });
});
