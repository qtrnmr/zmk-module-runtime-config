import { describe, it, expect } from "vitest";
import { toBoxes, bounds, convexHull, plates, UNIT } from "./geometry";

describe("geometry", () => {
  it("scales and converts rotation", () => {
    const [b] = toBoxes([{ pos: 4, x: 437, y: 350, w: 100, h: 100, r: 1000, rx: 437, ry: 350 }]);
    expect(b).toEqual({
      pos: 4, x: 437 * UNIT, y: 350 * UNIT, w: 100 * UNIT, h: 100 * UNIT,
      deg: 10, cx: 437 * UNIT, cy: 350 * UNIT,
    });
  });

  it("uses key origin when rx/ry are 0", () => {
    const [b] = toBoxes([{ pos: 0, x: 100, y: 12, w: 100, h: 100, r: 0, rx: 0, ry: 0 }]);
    expect([b.cx, b.cy]).toEqual([100 * UNIT, 12 * UNIT]);
  });

  it("bounds include rotated corners", () => {
    const bx = toBoxes([{ pos: 0, x: 0, y: 0, w: 100, h: 100, r: 9000, rx: 0, ry: 0 }]);
    const bb = bounds(bx);
    expect(bb.minX).toBeCloseTo(-100 * UNIT, 3);
    expect(bb.maxY).toBeCloseTo(100 * UNIT, 3);
  });

  it("convexHull drops the points inside", () => {
    const hull = convexHull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [2, 8]]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual([5, 5]);
  });

  const key = (pos: number, x: number, y = 0, r = 0, rx = 0, ry = 0) =>
    ({ pos, x, y, w: 100, h: 100, r, rx, ry });

  it("a split board gets one plate per half, the trackball on its side", () => {
    // two keys a gap apart, plus a fanned thumb key on each side of the middle
    const boxes = toBoxes([key(0, 0), key(1, 500), key(2, 150, 100, 2000, 150, 100), key(3, 350, 100, -2000, 450, 100)]);
    const { hulls, split } = plates(boxes, [{ cx: 700 * UNIT, cy: 150 * UNIT, r: 20 * UNIT }]);
    expect(hulls).toHaveLength(2);
    expect(split).toBeCloseTo((bounds(boxes).minX + bounds(boxes).maxX) / 2, 5);
    const [left, right] = hulls;
    expect(Math.max(...left.map(([x]) => x))).toBeLessThan(split!);
    expect(Math.min(...right.map(([x]) => x))).toBeGreaterThan(split!);
    // the trackball widened the right plate
    expect(Math.max(...right.map(([x]) => x))).toBeCloseTo(720 * UNIT, 3);
  });

  it("a unibody board (a key across the middle) gets one plate", () => {
    const boxes = toBoxes([key(0, 0), key(1, 100), key(2, 200)]);
    const { hulls, split } = plates(boxes);
    expect(hulls).toHaveLength(1);
    expect(split).toBeNull();
  });
});
