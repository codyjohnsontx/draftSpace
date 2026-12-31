import type { BoardDocument, Viewport } from "@/core/board/types";
import { arrowsAtSource, arrowsAtTarget, shapeLip, type Bounds, type CanvasElement, type Connector, type Point, type ShapeType } from "@/core/elements/types";
import { intersectsBounds, worldViewportBounds } from "@/core/geometry/visibility";
import { connectorPolyline, polylineMidpoint, type ElementPreview } from "@/core/connectors/routing";
import type { CanvasTheme } from "./canvas-theme";
import { lipBandPath, lipEdgePath, silhouettePath } from "./shape-depth";
import { shapePath } from "./shape-path";

export interface ShapeDraft { type: ShapeType; bounds: Bounds }

export interface RenderSceneInput {
  context: CanvasRenderingContext2D;
  board: BoardDocument;
  viewport: Viewport;
  elements: CanvasElement[];
  /** The edges to draw, in order. Defaults to the board's own - a style being previewed passes them restyled. */
  connectors?: readonly Connector[];
  /** The boxes a gesture is drawing its elements at, so an edge follows a shape while it is moved rather than on release. */
  elementPreview?: ElementPreview | null;
  canvasSize: { width: number; height: number };
  draftShape: ShapeDraft | null;
  /** The app's own colours, read from the token layer by the caller. */
  theme: CanvasTheme;
  /** Canvas pixels per CSS pixel. A shadow's blur and offset ignore the canvas transform, so they are scaled by hand. */
  pixelRatio?: number;
}

export interface RenderSceneResult { renderedElementCount: number }

const CONNECTOR_DASH: Record<Connector["kind"], number[]> = { sync: [], async: [9, 7], data: [2, 5] };

/** The board's edges in draw order, which is what a caller that is previewing no edge style gets. */
export const boardConnectors = (board: Pick<BoardDocument, "connectorIds" | "connectors">): Connector[] =>
  board.connectorIds.flatMap((id) => board.connectors[id] ? [board.connectors[id]] : []);

function drawConnector(context: CanvasRenderingContext2D, board: BoardDocument, connector: Connector, theme: CanvasTheme, preview?: ElementPreview | null): void {
  const points = connectorPolyline(board, connector, preview);
  if (!points || points.length < 2) return;
  context.globalAlpha = 1;
  context.strokeStyle = connector.strokeColor;
  context.lineWidth = connector.strokeWidth;
  context.lineJoin = "round";
  context.setLineDash(CONNECTOR_DASH[connector.kind]);
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) context.lineTo(points[index].x, points[index].y);
  context.stroke();
  context.setLineDash([]);
  // A head is drawn at whichever ends the edge says it points at, aimed along the route's own run into that end.
  if (arrowsAtTarget(connector.arrows)) drawArrowhead(context, points[points.length - 2], points[points.length - 1], connector.strokeColor, connector.strokeWidth);
  if (arrowsAtSource(connector.arrows)) drawArrowhead(context, points[1], points[0], connector.strokeColor, connector.strokeWidth);
  const named = connector.label ? polylineMidpoint(points) : null;
  if (connector.label && named) {
    // A name sits off the line rather than on it: above a horizontal run, beside a vertical one.
    const offset = connector.strokeWidth / 2 + 4;
    context.fillStyle = theme.mutedInk;
    context.font = "600 11px system-ui, sans-serif";
    context.textAlign = named.horizontal ? "center" : "left";
    context.textBaseline = named.horizontal ? "bottom" : "middle";
    context.fillText(connector.label, named.point.x + (named.horizontal ? 0 : offset), named.point.y - (named.horizontal ? offset : 0));
  }
}

/**
 * How long an edge's head is along the line, in board units. A head has to grow
 * with the ink it caps or a wide edge ends in a barb narrower than itself; the
 * default 2-unit edge keeps the 9 units every arrowhead has always been drawn at.
 */
export const arrowheadSize = (strokeWidth: number): number => 6 + strokeWidth * 1.5;

function drawArrowhead(context: CanvasRenderingContext2D, fromPoint: Point, tip: Point, color: string, strokeWidth: number): void {
  const angle = Math.atan2(tip.y - fromPoint.y, tip.x - fromPoint.x);
  const size = arrowheadSize(strokeWidth);
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(tip.x, tip.y);
  context.lineTo(tip.x - size * Math.cos(angle - Math.PI / 6), tip.y - size * Math.sin(angle - Math.PI / 6));
  context.lineTo(tip.x - size * Math.cos(angle + Math.PI / 6), tip.y - size * Math.sin(angle + Math.PI / 6));
  context.closePath();
  context.fill();
}

/** How far below a raised shape its shadow falls, and how soft its edge is, in board units. */
const SHADOW_DROP = 10;
const SHADOW_BLUR = 22;

/**
 * The shadows raised shapes cast on the paper, as one pass under everything else. The
 * silhouettes in view that share an opacity go into a single path that is filled once with a
 * shadow, so the blur is paid for once an opacity rather than once a shape. The fills that cast
 * the shadows are then erased by filling the silhouettes again: the canvas is transparent over
 * a CSS ground, so erasing leaves exactly the shadow, and nothing dark is left behind a shape
 * that is itself translucent.
 * Shapes are grouped by opacity so a faint shape casts a faint shadow, and a shape with no
 * opacity at all takes no part. Every group's shadow is drawn before anything is erased, and
 * the erasing is one fill of every silhouette: erasing group by group would let a later group
 * cut its outline out of an earlier group's shadow and not the other way round, so what showed
 * through a translucent shape would depend on the order the opacities were first met in.
 */
function drawCastShadows(context: CanvasRenderingContext2D, elements: readonly CanvasElement[], viewport: RenderSceneInput["viewport"], canvasSize: RenderSceneInput["canvasSize"], theme: CanvasTheme, pixelRatio: number): void {
  const reach = SHADOW_DROP + SHADOW_BLUR;
  const visible = worldViewportBounds(viewport, canvasSize, reach * viewport.zoom);
  let groups: Map<number, CanvasElement[]> | null = null;
  for (const element of elements) {
    if (element.hidden || element.opacity <= 0) continue;
    // What casts the shadow is the silhouette, a lip taller than the face, so that is what is
    // tested: a tall lip can reach into view below a face that is still above it.
    const lip = shapeLip(element);
    if (!lip || !intersectsBounds({ x: element.x, y: element.y, width: element.width, height: element.height + lip }, visible)) continue;
    groups ??= new Map();
    const group = groups.get(element.opacity);
    if (group) group.push(element); else groups.set(element.opacity, [element]);
  }
  if (!groups) return;
  const scale = viewport.zoom * pixelRatio;
  context.save();
  context.fillStyle = theme.ink;
  context.shadowColor = theme.shadow;
  context.shadowBlur = SHADOW_BLUR * scale;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = SHADOW_DROP * scale;
  for (const [opacity, group] of groups) {
    context.beginPath();
    for (const element of group) silhouettePath(context, element, shapeLip(element));
    context.globalAlpha = opacity;
    context.fill();
  }
  // One group is the usual board, and its path is still the current one. Only a board that
  // mixes opacities pays for a second path, of every silhouette.
  if (groups.size > 1) {
    context.beginPath();
    for (const group of groups.values()) for (const element of group) silhouettePath(context, element, shapeLip(element));
  }
  context.globalAlpha = 1;
  context.shadowColor = "transparent";
  context.globalCompositeOperation = "destination-out";
  context.fill();
  context.globalCompositeOperation = "source-over";
  context.restore();
}

export function renderScene({ context, board, viewport, elements, connectors, elementPreview = null, canvasSize, draftShape, theme, pixelRatio = 1 }: RenderSceneInput): RenderSceneResult {
  const { width, height } = canvasSize;
  // The canvas is cleared, not filled: the ground is a CSS background behind it (`--ground` in
  // `globals.css`), so the scene pays nothing for it and it is the same on every display.
  context.clearRect(0, 0, width, height);

  context.save();
  context.translate(viewport.x, viewport.y);
  context.scale(viewport.zoom, viewport.zoom);
  drawCastShadows(context, elements, viewport, canvasSize, theme, pixelRatio);
  for (const connector of connectors ?? boardConnectors(board)) drawConnector(context, board, connector, theme, elementPreview);
  let renderedElementCount = 0;
  for (const element of elements) {
    if (element.hidden) continue;
    renderedElementCount += 1;
    context.globalAlpha = element.opacity;
    context.strokeStyle = element.strokeColor ?? theme.ink;
    context.lineWidth = element.strokeWidth;
    context.setLineDash(element.strokeStyle === "dashed" ? [8, 6] : element.strokeStyle === "dotted" ? [2, 5] : []);
    const lip = shapeLip(element);
    if (lip && element.fillColor) {
      // The edge the shape stands on: its own fill, darkened, and outlined like the face above it.
      context.beginPath();
      lipBandPath(context, element, lip);
      context.fillStyle = element.fillColor;
      context.fill();
      context.fillStyle = theme.lipShade;
      context.fill();
      context.beginPath();
      lipEdgePath(context, element, lip);
      context.stroke();
    }
    context.fillStyle = element.fillColor ?? "transparent";
    shapePath(context, element.type, element, element.type === "rectangle" ? element.cornerRadius : 0);
    if (element.fillColor) context.fill();
    context.stroke();
    if (element.label) {
      context.setLineDash([]);
      context.fillStyle = theme.ink;
      context.font = "600 13px system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(element.label, element.x + element.width / 2, element.y + element.height / 2, Math.max(element.width - 12, 24));
    }
  }
  if (draftShape) {
    context.globalAlpha = .72;
    context.fillStyle = theme.draftFill;
    context.strokeStyle = theme.draftStroke;
    context.lineWidth = 2 / viewport.zoom;
    context.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    shapePath(context, draftShape.type, draftShape.bounds, draftShape.type === "rectangle" ? 10 : 0);
    context.fill(); context.stroke();
  }
  context.restore();
  return { renderedElementCount };
}
