import type { CanvasTheme } from "@/core/rendering/canvas-theme";

/**
 * A canvas theme for tests that call the renderer directly. The values are deliberately not the
 * app's: a test that wants to know a colour came from the theme can tell it from a document colour.
 */
export const testCanvasTheme: CanvasTheme = {
  ink: "theme-ink",
  mutedInk: "theme-muted-ink",
  draftFill: "theme-draft-fill",
  draftStroke: "theme-draft-stroke",
  guide: "theme-guide",
  lipShade: "theme-lip-shade",
  shadow: "theme-shadow",
};
