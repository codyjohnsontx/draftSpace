import { CANVAS_THEME_TOKENS, type CanvasTheme } from "@/core/rendering/canvas-theme";

/**
 * Reads the canvas's colours off the token layer. A custom property's computed value has its
 * own `var()` references already substituted, so `rgb(var(--ink-rgb) / .09)` arrives as a
 * colour the canvas can be handed as it is.
 */
export function readCanvasTheme(root: Element = document.documentElement): CanvasTheme {
  const style = getComputedStyle(root);
  const theme = {} as CanvasTheme;
  for (const key of Object.keys(CANVAS_THEME_TOKENS) as (keyof CanvasTheme)[]) theme[key] = style.getPropertyValue(CANVAS_THEME_TOKENS[key]).trim();
  return theme;
}
