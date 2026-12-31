import type { CanvasElement } from "@/core/elements/types";

/**
 * The paths a raised shape is drawn with, beyond its own face. A raised shape is its face
 * swept straight down by the height of its lip, so its silhouette is the face's upper outline,
 * two vertical sides, and the face's lower outline again one lip lower.
 *
 * None of these calls `beginPath`: the shadow pass puts every silhouette on the board into
 * one path, so the caller decides where a path starts.
 */
type PathContext = Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "arcTo" | "ellipse" | "closePath">;

const cornerRadius = (element: CanvasElement): number =>
  element.type === "rectangle" ? Math.max(0, Math.min(element.cornerRadius, element.width / 2, element.height / 2)) : 0;

/** The left and right ends of a shape's lower outline, `offset` below where the face has them. */
function lowerEnds(element: CanvasElement, offset: number): { left: number; right: number; y: number } {
  const y = element.type === "rectangle" ? element.y + element.height - cornerRadius(element) : element.y + element.height / 2;
  return { left: element.x, right: element.x + element.width, y: y + offset };
}

/** Continues the current subpath along a shape's lower outline, left to right, `offset` below the face's. */
function lowerOutline(context: PathContext, element: CanvasElement, offset: number): void {
  const { x, width, height } = element;
  const bottom = element.y + height + offset;
  if (element.type === "rectangle") {
    const radius = cornerRadius(element);
    context.arcTo(x, bottom, x + radius, bottom, radius);
    context.lineTo(x + width - radius, bottom);
    context.arcTo(x + width, bottom, x + width, bottom - radius, radius);
  } else if (element.type === "ellipse") {
    // Canvas angles run clockwise on screen, so counter-clockwise from the left point is the way round through the bottom.
    context.ellipse(x + width / 2, element.y + height / 2 + offset, width / 2, height / 2, 0, Math.PI, 0, true);
  } else {
    context.lineTo(x + width / 2, bottom);
    context.lineTo(x + width, element.y + height / 2 + offset);
  }
}

/** The same outline walked back, right to left. */
function lowerOutlineReversed(context: PathContext, element: CanvasElement): void {
  const { x, width, height } = element;
  const bottom = element.y + height;
  if (element.type === "rectangle") {
    const radius = cornerRadius(element);
    context.arcTo(x + width, bottom, x + width - radius, bottom, radius);
    context.lineTo(x + radius, bottom);
    context.arcTo(x, bottom, x, bottom - radius, radius);
  } else if (element.type === "ellipse") {
    context.ellipse(x + width / 2, element.y + height / 2, width / 2, height / 2, 0, 0, Math.PI, false);
  } else {
    context.lineTo(x + width / 2, bottom);
    context.lineTo(x, element.y + height / 2);
  }
}

/**
 * The lip alone, as a closed band between the face's lower outline and the same outline one
 * lip lower. It stops at the face rather than running under it, so a translucent shape shows
 * its own fill through its face and not the darker edge behind it.
 */
export function lipBandPath(context: PathContext, element: CanvasElement, lip: number): void {
  const top = lowerEnds(element, 0);
  context.moveTo(top.left, top.y);
  context.lineTo(top.left, top.y + lip);
  lowerOutline(context, element, lip);
  context.lineTo(top.right, top.y);
  lowerOutlineReversed(context, element);
  context.closePath();
}

/** The lip's outer edge - down one side, along the bottom and up the other - left open where it meets the face's own outline. */
export function lipEdgePath(context: PathContext, element: CanvasElement, lip: number): void {
  const top = lowerEnds(element, 0);
  context.moveTo(top.left, top.y);
  context.lineTo(top.left, top.y + lip);
  lowerOutline(context, element, lip);
  context.lineTo(top.right, top.y);
}

/**
 * The whole silhouette, face and lip together. This is what casts the shadow.
 *
 * It is built from whole native shapes wherever one will do, because every silhouette on the
 * board goes into one path and `arcTo` gets slower the longer the path it is adding to: a
 * thousand outlines built corner by corner cost 11 ms a frame where a thousand `roundRect`s cost
 * 0.2 ms, and `ellipse` is slow in the same way. A rounded rectangle swept down by its lip is a
 * taller rounded rectangle, so that one is exact. So is an ellipse: its corners are quarter
 * ellipses half the box wide and half the box high, and sweeping it down only parts the top
 * pair from the bottom pair by the lip.
 */
export function silhouettePath(context: PathContext & Pick<CanvasRenderingContext2D, "rect"> & { roundRect?: CanvasRenderingContext2D["roundRect"] }, element: CanvasElement, lip: number): void {
  const { x, y, width, height } = element;
  const ends = lowerEnds(element, 0);
  if (element.type === "rectangle") {
    const radius = cornerRadius(element);
    if (typeof context.roundRect === "function") { context.roundRect(x, y, width, height + lip, radius); return; }
    // A browser without `roundRect`, as `roundedRectPath` allows for: the same outline by hand.
    context.moveTo(x + radius, y);
    context.lineTo(x + width - radius, y);
    context.arcTo(x + width, y, x + width, y + radius, radius);
    context.lineTo(ends.right, ends.y + lip);
    context.arcTo(x + width, y + height + lip, x + width - radius, y + height + lip, radius);
    context.lineTo(x + radius, y + height + lip);
    context.arcTo(x, y + height + lip, x, ends.y + lip, radius);
    context.lineTo(x, y + radius);
    context.arcTo(x, y, x + radius, y, radius);
    context.closePath();
  } else if (element.type === "ellipse") {
    if (typeof context.roundRect === "function") { context.roundRect(x, y, width, height + lip, { x: width / 2, y: height / 2 }); return; }
    // By hand it is two ellipses and the band between them, as three overlapping subpaths drawn
    // the same way round, which the nonzero fill rule joins into one.
    for (const offset of [0, lip]) {
      // An arc joins itself to the subpath before it with a line, so each ellipse starts its own.
      context.moveTo(ends.right, ends.y + offset);
      context.ellipse(x + width / 2, ends.y + offset, width / 2, height / 2, 0, 0, Math.PI * 2);
      context.closePath();
    }
    context.rect(x, ends.y, width, lip);
  } else {
    context.moveTo(x + width / 2, y);
    context.lineTo(ends.right, ends.y);
    context.lineTo(ends.right, ends.y + lip);
    context.lineTo(x + width / 2, y + height + lip);
    context.lineTo(ends.left, ends.y + lip);
    context.lineTo(ends.left, ends.y);
    context.closePath();
  }
}
