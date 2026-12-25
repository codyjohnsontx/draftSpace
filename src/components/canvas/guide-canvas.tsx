"use client";

import { useEffect, useRef } from "react";
import type { Viewport } from "@/core/board/types";
import { drawGuide, guideStep } from "@/core/rendering/guide";
import { useDevicePixelRatio } from "@/hooks/use-device-pixel-ratio";
import { readCanvasTheme } from "@/lib/browser/read-canvas-theme";

type Props = {
  /** Whether something is being dragged. The guide is on screen only while it is. */
  active: boolean;
  viewport: Viewport;
  /** The grid a drag is aligned against, in board units. */
  unit: number;
  width: number;
  height: number;
};

/**
 * The guide a drag is aligned against. It has a canvas of its own, under the scene, for two
 * reasons: the scene never has to redraw to fade it, and it can be drawn at the display's true
 * pixel ratio rather than the capped one the scene renders at. It holds no bitmap between
 * drags - the canvas is sized when a drag starts and emptied once the guide has faded out.
 */
/**
 * How long after a drag ends the bitmap is let go. It only has to outlast the fade in
 * `.guide-canvas`; a timer rather than `transitionend` because that event is not sent when the
 * fade is cut short, and with reduced motion it is cut to nothing.
 */
const RELEASE_AFTER_MS = 400;

export function GuideCanvas({ active, viewport, unit, width, height }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const color = useRef<string | null>(null);
  const pixelRatio = useDevicePixelRatio();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !active || width <= 0 || height <= 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const deviceWidth = Math.max(1, Math.round(width * pixelRatio)); const deviceHeight = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== deviceWidth) canvas.width = deviceWidth;
    if (canvas.height !== deviceHeight) canvas.height = deviceHeight;
    drawGuide({ context, viewport, width: deviceWidth, height: deviceHeight, step: guideStep(unit, viewport.zoom), pixelRatio, color: color.current ??= readCanvasTheme().guide });
  }, [active, height, pixelRatio, unit, viewport, width]);

  // The bitmap is only worth holding while the guide can be seen.
  useEffect(() => {
    if (active) return;
    const timer = setTimeout(() => { const canvas = ref.current; if (canvas) { canvas.width = 0; canvas.height = 0; } }, RELEASE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [active]);

  return <canvas data-testid="guide-canvas" ref={ref} className="guide-canvas" aria-hidden="true" width={0} height={0} data-active={active || undefined} />;
}
