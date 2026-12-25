/**
 * The colours the canvas draws with that belong to the app rather than to the document.
 * A shape's fill is the document's and is stored on the shape; the ink a label is set in,
 * or the line a drag is aligned against, is the app's, and is read from the token layer in
 * `src/app/globals.css` so the canvas and the chrome around it cannot drift apart.
 */
export interface CanvasTheme {
  /** A shape's label. */
  ink: string;
  /** An edge's name, which sits beside the line rather than on a shape. */
  mutedInk: string;
  /** The shape a drag is still drawing, before it is committed. */
  draftFill: string;
  draftStroke: string;
  /** The guide a drag is aligned against. */
  guide: string;
}

/** Which custom property each colour is read from. */
export const CANVAS_THEME_TOKENS: Readonly<Record<keyof CanvasTheme, string>> = {
  ink: "--ink",
  mutedInk: "--muted",
  draftFill: "--accent-soft",
  draftStroke: "--accent",
  guide: "--guide-line",
};
