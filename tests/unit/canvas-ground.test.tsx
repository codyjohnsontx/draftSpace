import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ViewportControls } from "@/components/controls/viewport-controls";
import { createBoard, createRectangle } from "@/core/board/factory";
import { CANVAS_THEME_TOKENS } from "@/core/rendering/canvas-theme";
import { drawGuide, guideStep, GUIDE_UNIT } from "@/core/rendering/guide";
import { renderScene } from "@/core/rendering/render-scene";
import { readCanvasTheme } from "@/lib/browser/read-canvas-theme";
import { useBoardStore } from "@/stores/board-store";
import { testCanvasTheme } from "../helpers/canvas-theme";

/** A canvas context that records what was drawn and in which colours. */
function recordingContext() {
  const fills: string[] = [];
  let fillStyle = "";
  const context = {
    clearRect: vi.fn(), fillRect: vi.fn(), arc: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    setTransform: vi.fn(), setLineDash: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), rect: vi.fn(),
    roundRect: vi.fn(), ellipse: vi.fn(), quadraticCurveTo: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
    fill: vi.fn(() => { fills.push(fillStyle); }),
    get fillStyle() { return fillStyle; },
    set fillStyle(value: string) { fillStyle = value; },
    strokeStyle: "", lineWidth: 1, lineJoin: "miter", globalAlpha: 1, font: "", textAlign: "start", textBaseline: "alphabetic",
  };
  return { context, fills };
}

describe("the canvas ground", () => {
  it("is not painted by the renderer, whatever the board's stored pattern", () => {
    for (const backgroundPattern of ["dots", "grid", "none"] as const) {
      const { context } = recordingContext();
      const board = { ...createBoard(), preferences: { backgroundPattern, gridSize: 20, snapToGrid: false, restoreViewport: true } };
      renderScene({ context: context as unknown as CanvasRenderingContext2D, board, viewport: { x: 0, y: 0, zoom: 1 }, elements: [], canvasSize: { width: 1440, height: 900 }, draftShape: null, theme: testCanvasTheme });
      // Cleared so the CSS ground shows through, and nothing put down on top of it: the stipple
      // this replaced cost one arc and one fill per dot, about twenty thousand a frame.
      expect(context.clearRect).toHaveBeenCalledWith(0, 0, 1440, 900);
      expect(context.fillRect).not.toHaveBeenCalled();
      expect(context.arc).not.toHaveBeenCalled();
      expect(context.fill).not.toHaveBeenCalled();
      expect(context.stroke).not.toHaveBeenCalled();
    }
  });

  it("draws the app's own colours from the theme it is handed", () => {
    const { context, fills } = recordingContext();
    const board = createBoard();
    const labelled = { ...createRectangle({ x: 0, y: 0, width: 160, height: 100 }), label: "Ingest" };
    renderScene({ context: context as unknown as CanvasRenderingContext2D, board, viewport: { x: 0, y: 0, zoom: 1 }, elements: [labelled], canvasSize: { width: 800, height: 600 }, draftShape: { type: "rectangle", bounds: { x: 200, y: 0, width: 80, height: 60 } }, theme: testCanvasTheme });
    expect(context.fillText).toHaveBeenCalledWith("Ingest", 80, 50, expect.any(Number));
    expect(fills).toContain(testCanvasTheme.draftFill);
    expect(context.strokeStyle).toBe(testCanvasTheme.draftStroke);
  });

  it("reads every theme colour from a custom property", () => {
    const root = document.createElement("div");
    for (const [key, token] of Object.entries(CANVAS_THEME_TOKENS)) root.style.setProperty(token, ` value-of-${key} `);
    document.body.append(root);
    const theme = readCanvasTheme(root);
    for (const key of Object.keys(CANVAS_THEME_TOKENS)) expect(theme[key as keyof typeof theme]).toBe(`value-of-${key}`);
    root.remove();
  });
});

describe("the drag guide", () => {
  it("is an 8pt grid at 100% and never crowds closer than that on screen", () => {
    expect(GUIDE_UNIT).toBe(8);
    expect(guideStep(8, 1)).toBe(8);
    expect(guideStep(8, 2.5)).toBe(8);
    expect(guideStep(8, .5)).toBe(16);
    expect(guideStep(8, .4)).toBe(32);
    expect(guideStep(8, .1)).toBe(128);
    // With snapping on it is the grid the drag lands on.
    expect(guideStep(20, 1)).toBe(20);
    for (const zoom of [.1, .25, .4, .75, 1, 1.15, 3, 8]) expect(guideStep(8, zoom) * zoom).toBeGreaterThanOrEqual(8);
  });

  it("falls back to its unit rather than looping on a spacing that can never be reached", () => {
    expect(guideStep(0, 1)).toBe(GUIDE_UNIT);
    expect(guideStep(8, 0)).toBe(GUIDE_UNIT);
    expect(guideStep(Number.NaN, 1)).toBe(GUIDE_UNIT);
  });

  it("is one path and one fill however many lines it holds", () => {
    const { context, fills } = recordingContext();
    drawGuide({ context, viewport: { x: 0, y: 0, zoom: 1 }, width: 1440, height: 900, step: 8, pixelRatio: 1, color: "guide-color" });
    expect(context.beginPath).toHaveBeenCalledTimes(1);
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(fills).toEqual(["guide-color"]);
    expect(context.stroke).not.toHaveBeenCalled();
    expect(context.rect).toHaveBeenCalledTimes(1440 / 8 + Math.ceil(900 / 8));
  });

  it.each([1, 1.25, 1.5, 2, 2.625, 3])("puts every line on whole device pixels at a pixel ratio of %s", (pixelRatio) => {
    const { context } = recordingContext();
    const width = Math.round(1440 * pixelRatio); const height = Math.round(900 * pixelRatio);
    drawGuide({ context, viewport: { x: 13.5, y: -7.25, zoom: 1.15 }, width, height, step: 8, pixelRatio, color: "guide-color" });
    const thickness = Math.max(1, Math.round(pixelRatio));
    const rects = context.rect.mock.calls as [number, number, number, number][];
    expect(rects.length).toBeGreaterThan(0);
    for (const [x, y, w, h] of rects) {
      expect(Number.isInteger(x)).toBe(true);
      expect(Number.isInteger(y)).toBe(true);
      // A vertical line is `thickness` wide and the canvas tall; a horizontal one the reverse.
      expect([[thickness, height], [width, thickness]]).toContainEqual([w, h]);
    }
    // Lines follow the board: the first vertical one is where board x = 0 falls, or a whole step from it.
    const spacing = 8 * 1.15 * pixelRatio;
    const firstVertical = rects.find(([, , w]) => w === thickness)!;
    const offset = (firstVertical[0] + thickness / 2 - 13.5 * pixelRatio) / spacing;
    expect(Math.abs(offset - Math.round(offset)) * spacing).toBeLessThanOrEqual(.5);
  });

  it("draws nothing when its lines would be closer than a device pixel", () => {
    const { context } = recordingContext();
    drawGuide({ context, viewport: { x: 0, y: 0, zoom: .01 }, width: 100, height: 100, step: 8, pixelRatio: 1, color: "guide-color" });
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 100, 100);
    expect(context.fill).not.toHaveBeenCalled();
  });
});

describe("the drag guide control", () => {
  beforeEach(() => { useBoardStore.getState().setBoard(createBoard()); });

  it("switches the guide off and on, and reads a board stored with the old stipple as on", () => {
    const stored = () => useBoardStore.getState().board!.preferences.backgroundPattern;
    render(<ViewportControls size={{ width: 800, height: 600 }} />);
    const control = screen.getByRole("button", { name: "Drag guide" });
    expect(stored()).toBe("grid");
    expect(control).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(control);
    expect(stored()).toBe("none");
    expect(control).toHaveAttribute("aria-pressed", "false");
    expect(control).toHaveAccessibleDescription(/Off/);
    fireEvent.click(control);
    expect(stored()).toBe("grid");

    const legacy = createBoard();
    useBoardStore.getState().setBoard({ ...legacy, preferences: { ...legacy.preferences, backgroundPattern: "dots" } });
    expect(screen.getByRole("button", { name: "Drag guide" })).toHaveAttribute("aria-pressed", "true");
  });
});
