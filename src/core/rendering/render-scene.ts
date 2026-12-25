import type { BoardDocument, Viewport } from "@/core/board/types";
import { arrowsAtSource, arrowsAtTarget, type Bounds, type CanvasElement, type Connector, type Point, type ShapeType } from "@/core/elements/types";
import { connectorPolyline, polylineMidpoint, type ElementPreview } from "@/core/connectors/routing";
import type { CanvasTheme } from "./canvas-theme";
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

export function renderScene({ context, board, viewport, elements, connectors, elementPreview = null, canvasSize, draftShape, theme }: RenderSceneInput): RenderSceneResult {
  const { width, height } = canvasSize;
  // The canvas is cleared, not filled: the ground is a CSS background behind it (`--ground` in
  // `globals.css`), so the scene pays nothing for it and it is the same on every display.
  context.clearRect(0, 0, width, height);

  context.save();
  context.translate(viewport.x, viewport.y);
  context.scale(viewport.zoom, viewport.zoom);
  for (const connector of connectors ?? boardConnectors(board)) drawConnector(context, board, connector, theme, elementPreview);
  let renderedElementCount = 0;
  for (const element of elements) {
    if (element.hidden) continue;
    renderedElementCount += 1;
    context.globalAlpha = element.opacity;
    context.fillStyle = element.fillColor ?? "transparent";
    context.strokeStyle = element.strokeColor;
    context.lineWidth = element.strokeWidth;
    context.setLineDash(element.strokeStyle === "dashed" ? [8, 6] : element.strokeStyle === "dotted" ? [2, 5] : []);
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
