import { vi } from "vitest";

export type RecordedFill = { fillStyle: string; alpha: number; composite: string; shadowColor: string; shadowBlur: number; shadowOffsetY: number };
export type RecordedStroke = { strokeStyle: string; lineWidth: number };

/**
 * A canvas context that records what was drawn and the state it was drawn in, for tests that
 * call the renderer directly. `save` and `restore` are no-ops, so a test reads the state each
 * call was made with rather than what the canvas would have been left in.
 */
export function recordingContext() {
  const fills: RecordedFill[] = [];
  const strokes: RecordedStroke[] = [];
  const state = { fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, globalCompositeOperation: "source-over", shadowColor: "transparent", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, lineJoin: "miter", font: "", textAlign: "start", textBaseline: "alphabetic" };
  const context = Object.assign(state, {
    clearRect: vi.fn(), fillRect: vi.fn(), arc: vi.fn(), arcTo: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    setTransform: vi.fn(), setLineDash: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), rect: vi.fn(),
    roundRect: vi.fn(), ellipse: vi.fn(), quadraticCurveTo: vi.fn(), fillText: vi.fn(),
    fill: vi.fn(() => { fills.push({ fillStyle: state.fillStyle, alpha: state.globalAlpha, composite: state.globalCompositeOperation, shadowColor: state.shadowColor, shadowBlur: state.shadowBlur, shadowOffsetY: state.shadowOffsetY }); }),
    stroke: vi.fn(() => { strokes.push({ strokeStyle: state.strokeStyle, lineWidth: state.lineWidth }); }),
  });
  return { context, canvas: context as unknown as CanvasRenderingContext2D, fills, strokes };
}
