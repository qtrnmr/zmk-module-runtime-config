import { describe, expect, it } from "vitest";
import { ROBA_CASE, ROBA_TRACKBALL } from "./caseOutline";
import { decorFor } from "./decor";

describe("decorFor", () => {
  it("knows the roBa layout by name and key count", () => {
    const d = decorFor({ name: "Default", keys: new Array(43) });
    expect(d?.encoders).toEqual([{ sensor: 0, pos: 15 }]);
    // the ball and the case are the ones fitted from the photo
    // (demo/trace-case.mjs fit), not numbers written by hand
    expect(d?.trackball).toBe(ROBA_TRACKBALL);
    expect(d?.outline).toBe(ROBA_CASE);
  });
  it("returns undefined for an unknown layout", () => {
    expect(decorFor({ name: "Default", keys: new Array(42) })).toBeUndefined();
  });
});
