import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DEFAULT_SPACE_VIEW, FIT_MARGIN, PIXELS_PER_UNIT_RANGE, TIER_HEIGHT, TIER_TILT_THRESHOLD, fitViewToContent, placeSpaceCamera, type SpaceView } from "@/features/space/scene";
import { SPACE_UNIT_SCALE } from "@/features/scene3d/node-kit";

type Box = { x: number; y: number; width: number; height: number; rotation: number; layer: number; nodeKind: "service" | "datastore" | "actor" | "queue"; hidden: boolean };
const box = (x: number, y: number, width: number, height: number, layer = 0, nodeKind: Box["nodeKind"] = "service"): Box => ({ x, y, width, height, rotation: 0, layer, nodeKind, hidden: false });

const LAPTOP = { width: 1440, height: 900 };

/**
 * Where the footprint of each box lands on screen, through the same camera placement the scene
 * renders with - so this is the fitted view judged by what it would draw, not by its own maths.
 * Footprints only, and unturned ones: what a node's height and rotation add is judged against
 * the meshes themselves in tests/unit/space-ground.test.tsx.
 */
function footprintOnScreen(boxes: Box[], view: SpaceView, size: { width: number; height: number }) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
  placeSpaceCamera(camera, view, size);
  camera.updateMatrixWorld();
  const points = boxes.flatMap((entry) => [entry.x, entry.x + entry.width].flatMap((x) => [entry.y, entry.y + entry.height].map((y) => {
    const ndc = new THREE.Vector3(x * SPACE_UNIT_SCALE, entry.layer * TIER_HEIGHT, y * SPACE_UNIT_SCALE).project(camera);
    return { x: (ndc.x + 1) / 2 * size.width, y: (1 - ndc.y) / 2 * size.height };
  })));
  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function expectInsideMargins(bounds: ReturnType<typeof footprintOnScreen>, size: { width: number; height: number }) {
  expect(bounds.left).toBeGreaterThanOrEqual(FIT_MARGIN.left - 0.5);
  expect(bounds.right).toBeLessThanOrEqual(size.width - FIT_MARGIN.right + 0.5);
  expect(bounds.top).toBeGreaterThanOrEqual(FIT_MARGIN.top - 0.5);
  expect(bounds.bottom).toBeLessThanOrEqual(size.height - FIT_MARGIN.bottom + 0.5);
}

describe("the view the 3D space opens in", () => {
  it("is tilted far enough to draw the tiers", () => {
    // At or below the threshold the tier slabs are switched off and the view is a flat plan.
    expect(DEFAULT_SPACE_VIEW.tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
  });

  it("leaves an empty board on the origin at the opening zoom", () => {
    expect(fitViewToContent([], LAPTOP, { ...DEFAULT_SPACE_VIEW })).toEqual(DEFAULT_SPACE_VIEW);
  });

  it("ignores hidden shapes, so a board of nothing but those is treated as empty", () => {
    const hidden = { ...box(9000, 9000, 200, 120), hidden: true };
    expect(fitViewToContent([hidden], LAPTOP, { ...DEFAULT_SPACE_VIEW })).toEqual(DEFAULT_SPACE_VIEW);
  });

  it("takes a camera left on another board back to the origin when there is nothing to frame", () => {
    const moved = { tilt: 0.9, azimuth: 0.8, targetX: 190, targetZ: 130, pixelsPerUnit: 9 };
    const hidden = { ...box(9000, 9000, 200, 120), hidden: true };
    for (const nothing of [[], [hidden]]) {
      expect(fitViewToContent(nothing, LAPTOP, moved)).toEqual({ tilt: 0.9, azimuth: 0.8, targetX: 0, targetZ: 0, pixelsPerUnit: 22 });
    }
  });

  it("centres a single shape without zooming in on it", () => {
    const only = [box(300, 300, 200, 120)];
    const view = fitViewToContent(only, LAPTOP, { ...DEFAULT_SPACE_VIEW });
    expect(view.pixelsPerUnit).toBe(DEFAULT_SPACE_VIEW.pixelsPerUnit);
    const bounds = footprintOnScreen(only, view, LAPTOP);
    expectInsideMargins(bounds, LAPTOP);
    // Centred in the room the margins leave, not in the raw canvas the top bar overlaps.
    expect((bounds.left + bounds.right) / 2).toBeCloseTo((FIT_MARGIN.left + LAPTOP.width - FIT_MARGIN.right) / 2, 0);
  });

  it("brings content drawn far from the origin on screen", () => {
    const far = [box(6080, 4030, 150, 90, 2, "actor"), box(6060, 4260, 170, 100, 1), box(6680, 4400, 170, 110, 0, "datastore")];
    // Under the opening view the nearest of these is some 4000px off the right of a laptop screen.
    expect(footprintOnScreen(far, { ...DEFAULT_SPACE_VIEW }, LAPTOP).left).toBeGreaterThan(LAPTOP.width);
    expectInsideMargins(footprintOnScreen(far, fitViewToContent(far, LAPTOP, { ...DEFAULT_SPACE_VIEW }), LAPTOP), LAPTOP);
  });

  it("zooms out for a board wider than the window, on a phone as well as a laptop", () => {
    const cases = [
      { size: LAPTOP, boxes: [box(-1500, -400, 200, 120), box(2600, 900, 200, 120, 2), box(400, 1800, 200, 120, 1)] },
      { size: { width: 390, height: 844 }, boxes: [box(-400, -400, 200, 120), box(900, 300, 200, 120, 2), box(200, 900, 200, 120, 1)] },
    ];
    for (const { size, boxes } of cases) {
      const view = fitViewToContent(boxes, size, { ...DEFAULT_SPACE_VIEW });
      expect(view.pixelsPerUnit).toBeLessThan(DEFAULT_SPACE_VIEW.pixelsPerUnit);
      expect(view.pixelsPerUnit).toBeGreaterThan(PIXELS_PER_UNIT_RANGE.min);
      expectInsideMargins(footprintOnScreen(boxes, view, size), size);
    }
  });

  it("keeps the tilt and azimuth it was given, and still frames the content after an orbit", () => {
    const content = [box(2000, -3000, 300, 200, 1), box(2600, -2500, 200, 120, 0)];
    const orbited = { ...DEFAULT_SPACE_VIEW, tilt: 0.9, azimuth: 0.8 };
    const view = fitViewToContent(content, LAPTOP, orbited);
    expect(view.tilt).toBe(0.9);
    expect(view.azimuth).toBe(0.8);
    expectInsideMargins(footprintOnScreen(content, view, LAPTOP), LAPTOP);
  });

  it("stops at the furthest zoom the view allows instead of shrinking a huge board to nothing", () => {
    const huge = [box(-40000, -40000, 200, 120), box(40000, 40000, 200, 120)];
    expect(fitViewToContent(huge, LAPTOP, { ...DEFAULT_SPACE_VIEW }).pixelsPerUnit).toBe(PIXELS_PER_UNIT_RANGE.min);
  });
});
