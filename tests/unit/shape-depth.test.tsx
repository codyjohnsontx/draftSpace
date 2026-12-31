import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StyleInspector } from "@/components/inspector/style-inspector";
import { createBoard, createConnector, createShape } from "@/core/board/factory";
import { connectorPolyline, routeConnector } from "@/core/connectors/routing";
import { DEFAULT_SHAPE_DEPTH, shapeLip, type CanvasElement } from "@/core/elements/types";
import { renderScene } from "@/core/rendering/render-scene";
import { silhouettePath } from "@/core/rendering/shape-depth";
import { emptyHistory } from "@/features/history/history";
import { createShapeMesh } from "@/features/scene3d/shape-mesh";
import { useBoardStore } from "@/stores/board-store";
import { useSessionStore } from "@/stores/session-store";
import { DEFAULT_INSPECTOR_PREFERENCES, useUiPreferencesStore } from "@/stores/ui-preferences-store";
import { testCanvasTheme } from "../helpers/canvas-theme";
import { recordingContext } from "../helpers/recording-context";

const bounds = { x: 100, y: 100, width: 200, height: 80 };
const raised = (type: "rectangle" | "ellipse" | "diamond" = "rectangle", overrides: Partial<CanvasElement> = {}): CanvasElement => ({ ...createShape(type, bounds), ...overrides } as CanvasElement);
/** A shape as a board stored before the theme carries it: a literal outline and no depth. */
const stored = (overrides: Partial<CanvasElement> = {}): CanvasElement => raised("rectangle", { strokeColor: "#123456", strokeWidth: 2, depth: 0, ...overrides });

function draw(elements: CanvasElement[], options: { zoom?: number; pixelRatio?: number } = {}) {
  const recording = recordingContext();
  const board = createBoard();
  renderScene({ context: recording.canvas, board, viewport: { x: 0, y: 0, zoom: options.zoom ?? 1 }, elements, canvasSize: { width: 1280, height: 720 }, draftShape: null, theme: testCanvasTheme, pixelRatio: options.pixelRatio });
  return recording;
}

describe("a shape's lip", () => {
  it("is the shape's depth, and nothing for a flat shape or an outline", () => {
    expect(DEFAULT_SHAPE_DEPTH).toBe(8);
    expect(shapeLip(raised())).toBe(8);
    expect(shapeLip(stored())).toBe(0);
    // An outline has no body to extrude.
    expect(shapeLip(raised("rectangle", { fillColor: null }))).toBe(0);
  });

  it("never takes more than half of a small shape", () => {
    expect(shapeLip(raised("rectangle", { height: 10 }))).toBe(5);
    expect(shapeLip(raised("rectangle", { height: 16 }))).toBe(8);
  });
});

describe("drawing a shape on the board theme", () => {
  it("draws a stored flat shape exactly as it always was: one fill, one outline, its own colours", () => {
    const { fills, strokes, context } = draw([stored()]);
    expect(fills).toEqual([expect.objectContaining({ fillStyle: "#f4eadf", composite: "source-over", shadowColor: "transparent" })]);
    expect(strokes).toEqual([{ strokeStyle: "#123456", lineWidth: 2 }]);
    expect(context.arcTo).not.toHaveBeenCalled();
  });

  it("outlines a new shape in 3pt of the theme's ink and stands it on a lip of its own fill, darkened", () => {
    const { fills, strokes } = draw([raised()]);
    const drawn = fills.filter((fill) => fill.composite === "source-over" && fill.shadowColor === "transparent").map((fill) => fill.fillStyle);
    // The lip: the shape's fill, then the theme's shade over it. Then the face.
    expect(drawn).toEqual(["#f4eadf", testCanvasTheme.lipShade, "#f4eadf"]);
    // The lip's outer edge and the face, in the same ink at the same weight.
    expect(strokes).toEqual([{ strokeStyle: testCanvasTheme.ink, lineWidth: 3 }, { strokeStyle: testCanvasTheme.ink, lineWidth: 3 }]);
  });

  it("keeps a colour someone picked for the outline of a raised shape", () => {
    const { strokes } = draw([raised("ellipse", { strokeColor: "#4f6fa8" })]);
    expect(strokes.map((stroke) => stroke.strokeStyle)).toEqual(["#4f6fa8", "#4f6fa8"]);
  });

  it.each(["rectangle", "ellipse", "diamond"] as const)("draws a lip for a raised %s", (type) => {
    const { fills } = draw([raised(type)]);
    expect(fills.map((fill) => fill.fillStyle)).toContain(testCanvasTheme.lipShade);
  });

  it("leaves an outline flat even when it carries depth", () => {
    const { fills, strokes } = draw([raised("rectangle", { fillColor: null })]);
    expect(fills).toEqual([]);
    expect(strokes).toEqual([{ strokeStyle: testCanvasTheme.ink, lineWidth: 3 }]);
  });
});

describe("the silhouette that casts a shadow", () => {
  it("is one native rounded rectangle, a lip taller, for a rectangle", () => {
    // Not an outline built corner by corner: every silhouette on the board shares one path, and
    // arcTo slows down as that path grows, which is the difference between 0.2 ms and 11 ms a
    // frame at a thousand shapes.
    const { context, canvas } = recordingContext();
    silhouettePath(canvas, raised("rectangle", { cornerRadius: 10 }), 8);
    expect(context.roundRect.mock.calls).toEqual([[100, 100, 200, 88, 10]]);
    expect(context.arcTo).not.toHaveBeenCalled();
  });

  it("falls back to the same outline by hand where the browser has no roundRect", () => {
    const { context } = recordingContext();
    silhouettePath({ ...context, roundRect: undefined } as unknown as CanvasRenderingContext2D, raised("rectangle", { cornerRadius: 10 }), 8);
    expect(context.arcTo).toHaveBeenCalledTimes(4);
    expect(context.closePath).toHaveBeenCalledTimes(1);
    // The bottom corners sit a lip below where the face has them.
    expect(context.arcTo.mock.calls[1]).toEqual([300, 188, 290, 188, 10]);
  });

  it("is one native rounded rectangle for an ellipse too, its corners quarter ellipses", () => {
    // ellipse() slows down in a long path just as arcTo does: 26 ms a frame at a thousand shapes.
    const { context, canvas } = recordingContext();
    silhouettePath(canvas, raised("ellipse"), 8);
    expect(context.roundRect.mock.calls).toEqual([[100, 100, 200, 88, { x: 100, y: 40 }]]);
    expect(context.ellipse).not.toHaveBeenCalled();
  });

  it("is two ellipses and the band between them where the browser has no roundRect, each its own subpath", () => {
    const { context } = recordingContext();
    silhouettePath({ ...context, roundRect: undefined } as unknown as CanvasRenderingContext2D, raised("ellipse"), 8);
    expect(context.ellipse.mock.calls).toEqual([[200, 140, 100, 40, 0, 0, Math.PI * 2], [200, 148, 100, 40, 0, 0, Math.PI * 2]]);
    // Without its own moveTo an arc is joined to the subpath before it by a stray line.
    expect(context.moveTo.mock.calls).toEqual([[300, 140], [300, 148]]);
    expect(context.rect.mock.calls).toEqual([[100, 140, 200, 8]]);
  });

  it("is the diamond with its two lower edges dropped by the lip", () => {
    const { context, canvas } = recordingContext();
    silhouettePath(canvas, raised("diamond"), 8);
    expect([context.moveTo.mock.calls[0], ...context.lineTo.mock.calls]).toEqual([[200, 100], [300, 140], [300, 148], [200, 188], [100, 148], [100, 140]]);
  });
});

describe("cast shadows", () => {
  const shadowFills = (fills: ReturnType<typeof draw>["fills"]) => fills.filter((fill) => fill.shadowColor !== "transparent");
  const erasures = (fills: ReturnType<typeof draw>["fills"]) => fills.filter((fill) => fill.composite === "destination-out");

  it("are not drawn at all for a board of flat shapes", () => {
    const { fills, context } = draw([stored(), stored({ x: 400 })]);
    expect(shadowFills(fills)).toEqual([]);
    expect(erasures(fills)).toEqual([]);
    expect(context.shadowBlur).toBe(0);
  });

  it("are one fill for every raised shape in view, however many there are", () => {
    const many = Array.from({ length: 1000 }, (_, index) => raised("rectangle", { id: `shape-${index}`, x: (index % 40) * 30, y: Math.floor(index / 40) * 24, width: 24, height: 18 }));
    const { fills } = draw(many);
    // The blur is paid for once a frame, not once a shape.
    expect(shadowFills(fills)).toHaveLength(1);
    expect(shadowFills(fills)[0]).toMatchObject({ shadowColor: testCanvasTheme.shadow, alpha: 1 });
    // The fill that cast it is erased again, so only the shadow is left on the transparent canvas.
    expect(erasures(fills)).toHaveLength(1);
    expect(erasures(fills)[0]).toMatchObject({ shadowColor: "transparent", alpha: 1 });
  });

  it("scale with the zoom and the pixel ratio, because a canvas shadow ignores the transform", () => {
    const base = shadowFills(draw([raised()]).fills)[0];
    const scaled = shadowFills(draw([raised()], { zoom: 2, pixelRatio: 1.5 }).fills)[0];
    expect(base.shadowBlur).toBeGreaterThan(0);
    expect(scaled.shadowBlur).toBe(base.shadowBlur * 3);
    expect(scaled.shadowOffsetY).toBe(base.shadowOffsetY * 3);
  });

  it("are as faint as the shape that casts them", () => {
    const { fills } = draw([raised(), raised("ellipse", { x: 400, opacity: .5 })]);
    expect(shadowFills(fills).map((fill) => fill.alpha).sort()).toEqual([.5, 1]);
  });

  it("are all drawn before any is erased, so one opacity cannot cut its outline out of another's shadow", () => {
    // Faint first, then opaque, then faint again: whatever order the opacities are met in, an
    // erasure that came between two shadows would remove part of the one drawn before it.
    const { fills } = draw([raised("rectangle", { id: "a", opacity: .5 }), raised("rectangle", { id: "b", x: 120, y: 40 }), raised("ellipse", { id: "c", x: 60, y: 20, opacity: .5 })]);
    const steps = fills.filter((fill) => fill.shadowColor !== "transparent" || fill.composite === "destination-out").map((fill) => fill.composite === "destination-out" ? "erase" : "shadow");
    expect(steps).toEqual(["shadow", "shadow", "erase"]);
    expect(erasures(fills)[0]).toMatchObject({ shadowColor: "transparent", alpha: 1 });
  });

  it("are neither cast nor cut by a shape with no opacity", () => {
    const alone = draw([raised("rectangle", { opacity: 0 })]).fills;
    expect(shadowFills(alone)).toEqual([]);
    expect(erasures(alone)).toEqual([]);
    // Over another shape's shadow it draws nothing, so it must not put a hole in that shadow:
    // the erasure is of the visible shape's outline alone, as it is when that shape is by itself.
    const outlinesErased = (elements: Parameters<typeof draw>[0]) => {
      const { context, fills } = draw(elements);
      const erased = context.fill.mock.invocationCallOrder[fills.findIndex((fill) => fill.composite === "destination-out")];
      return context.roundRect.mock.calls.filter((_, index) => context.roundRect.mock.invocationCallOrder[index] < erased);
    };
    const withUnseen = outlinesErased([raised("rectangle", { id: "seen" }), raised("rectangle", { id: "unseen", x: 20, y: 60, opacity: 0 })]);
    expect(withUnseen).toHaveLength(1);
    expect(withUnseen).toEqual(outlinesErased([raised("rectangle", { id: "seen" })]));
  });

  it("skip shapes that are hidden, off screen, or have no body", () => {
    const { fills } = draw([raised("rectangle", { hidden: true }), raised("rectangle", { x: 5000 }), raised("rectangle", { fillColor: null })]);
    expect(shadowFills(fills)).toEqual([]);
  });

  it("are cast by a shape whose face is above the view while its lip reaches into it", () => {
    // The face ends 40 units above the top edge, past the 32 the shadow can reach, and the
    // 64-unit lip below it ends 24 units inside the view.
    const lipInView = raised("rectangle", { y: -240, height: 200, depth: 64 });
    expect(shadowFills(draw([lipInView]).fills)).toHaveLength(1);
    // The same shape further up, lip and shadow both short of the view, casts nothing.
    expect(shadowFills(draw([{ ...lipInView, y: -400 }]).fills)).toEqual([]);
  });
});

describe("an edge meeting a raised shape", () => {
  const board = createBoard();
  const upper = raised("rectangle", { id: "upper", x: 100, y: 100 });
  const lower = raised("rectangle", { id: "lower", x: 100, y: 400 });
  board.elementIds = [upper.id, lower.id];
  board.elements = { upper, lower };

  it("leaves from the bottom of the lip when it leaves downward", () => {
    const points = connectorPolyline(board, createConnector({ elementId: "upper", port: "auto" }, { elementId: "lower", port: "auto" }))!;
    expect(points[0]).toEqual({ x: 200, y: 100 + 80 + DEFAULT_SHAPE_DEPTH });
    // The north side of the shape below is on the silhouette already.
    expect(points[points.length - 1]).toEqual({ x: 200, y: 400 });
  });

  it("arrives at the bottom of the lip when it arrives from below", () => {
    const points = connectorPolyline(board, createConnector({ elementId: "lower", port: "auto" }, { elementId: "upper", port: "auto" }))!;
    expect(points[points.length - 1]).toEqual({ x: 200, y: 100 + 80 + DEFAULT_SHAPE_DEPTH });
  });

  it("is routed to the box itself by the 3D view, which draws real slabs and passes no lip", () => {
    const points = routeConnector(upper, lower, { from: { elementId: "upper", port: "auto" }, to: { elementId: "lower", port: "auto" } });
    expect(points[0]).toEqual({ x: 200, y: 180 });
  });
});

describe("the 3D view", () => {
  it("outlines a shape on the board theme in ink", () => {
    const group = createShapeMesh(raised())!;
    const colors: number[] = [];
    group.traverse((child) => { const material = (child as { material?: { linewidth?: number; color?: { getHex(): number } } }).material; if (material?.linewidth !== undefined && material.color) colors.push(material.color.getHex()); });
    expect(colors).toEqual([0x292724]);
  });
});

describe("the style inspector on a shape that takes the theme's ink", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key), clear: () => values.clear() });
    const board = createBoard(); const shape = raised();
    board.elementIds = [shape.id]; board.elements = { [shape.id]: shape };
    useBoardStore.setState({ board, history: emptyHistory(), revision: 0 });
    useSessionStore.setState({ selectedIds: [shape.id], stylePreview: null });
    useUiPreferencesStore.setState({ hydrated: true, inspector: { ...DEFAULT_INSPECTOR_PREFERENCES, mode: "sidebar" } });
  });

  it("shows Ink as the stroke and 3 as the width, and stores a literal once a colour is picked", () => {
    render(<StyleInspector />);
    expect(screen.getByRole("button", { name: "Set stroke to Ink" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Set stroke width to 3" })).toHaveAttribute("aria-pressed", "true");
    const element = () => Object.values(useBoardStore.getState().board!.elements)[0];
    expect(element().strokeColor).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set stroke to Teal" }));
    expect(element().strokeColor).toBe("#3f7f78");
    // Picking a colour changes the outline only: the shape keeps its depth.
    expect(element().depth).toBe(DEFAULT_SHAPE_DEPTH);
  });
});
