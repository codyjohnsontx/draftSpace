import type { Viewport } from "@/core/board/types";

/** The guide's unit in board units when nothing is snapping: an 8pt grid. */
export const GUIDE_UNIT = 8;

/** The closest two guide lines may come on screen, in CSS pixels. */
const MIN_SCREEN_SPACING = 8;

/**
 * How far apart the guide's lines are, in board units. The unit doubles as the board is zoomed
 * out so the lines never crowd closer than they are at 100%: one fixed spacing reads as grain
 * at 40% and says nothing about scale at 250%, which is what the stipple this replaced did.
 */
export function guideStep(unit: number, zoom: number): number {
  if (!(unit > 0) || !(zoom > 0)) return GUIDE_UNIT;
  let step = unit;
  while (step * zoom < MIN_SCREEN_SPACING) step *= 2;
  return step;
}

export interface DrawGuideInput {
  context: Pick<CanvasRenderingContext2D, "setTransform" | "clearRect" | "beginPath" | "rect" | "fill" | "fillStyle">;
  viewport: Viewport;
  /** The canvas's size in device pixels. */
  width: number;
  height: number;
  /** Line spacing in board units. */
  step: number;
  pixelRatio: number;
  color: string;
}

/**
 * Draws the guide in device pixels. Every line is a whole number of device pixels wide and
 * starts on a device pixel, so it is the same crisp hairline on a 1x, 1.5x or 3x display rather
 * than a line that antialiases differently on each. The whole grid is one path and one fill.
 */
export function drawGuide({ context, viewport, width, height, step, pixelRatio, color }: DrawGuideInput): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  const spacing = step * viewport.zoom * pixelRatio;
  if (!(spacing >= 1)) return;
  const thickness = Math.max(1, Math.round(pixelRatio));
  const first = (origin: number) => ((origin * pixelRatio) % spacing + spacing) % spacing;
  const firstX = first(viewport.x); const firstY = first(viewport.y);
  context.beginPath();
  for (let index = 0; firstX + index * spacing < width; index += 1) context.rect(Math.round(firstX + index * spacing - thickness / 2), 0, thickness, height);
  for (let index = 0; firstY + index * spacing < height; index += 1) context.rect(0, Math.round(firstY + index * spacing - thickness / 2), width, thickness);
  context.fillStyle = color;
  context.fill();
}
