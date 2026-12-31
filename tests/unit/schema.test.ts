import { describe, expect, it } from "vitest";
import { createBoard, createRectangle, createShape } from "@/core/board/factory";
import { DEFAULT_SHAPE_DEPTH } from "@/core/elements/types";
import { boardSchema } from "@/schemas/board-schema";

describe("board schema", () => {
  it("round trips a valid board", () => {
    const board = createBoard(); const element = createRectangle({ x: 1, y: 2, width: 100, height: 60 }); board.elementIds.push(element.id); board.elements[element.id] = element;
    expect(boardSchema.parse(JSON.parse(JSON.stringify(board)))).toEqual(board);
  });
  it("accepts every supported shape with shared defaults", () => {
    const board = createBoard();
    const shapes = (["rectangle", "ellipse", "diamond"] as const).map((type, index) => createShape(type, { x: index * 120, y: 2, width: 100, height: 60 }));
    for (const shape of shapes) { board.elementIds.push(shape.id); board.elements[shape.id] = shape; }
    expect(boardSchema.parse(board)).toEqual(board);
    expect(shapes.map(({ type, fillColor, strokeColor, strokeWidth }) => ({ type, fillColor, strokeColor, strokeWidth }))).toEqual([
      { type: "rectangle", fillColor: "#f4eadf", strokeColor: null, strokeWidth: 3 },
      { type: "ellipse", fillColor: "#f4eadf", strokeColor: null, strokeWidth: 3 },
      { type: "diamond", fillColor: "#f4eadf", strokeColor: null, strokeWidth: 3 },
    ]);
    // A new shape is on the board theme: no stroke colour of its own, and raised off the paper.
    expect(shapes.every((shape) => shape.depth === DEFAULT_SHAPE_DEPTH)).toBe(true);
  });
  it("parses a shape stored before shapes had depth as flat, with the outline it was given", () => {
    const board = createBoard();
    const stored: Record<string, unknown> = { ...createRectangle({ x: 0, y: 0, width: 100, height: 60 }), strokeColor: "#292724", strokeWidth: 2 };
    delete stored.depth;
    const id = stored.id as string;
    const parsed = boardSchema.parse({ ...board, elementIds: [id], elements: { [id]: stored } });
    // No version bump: the field defaults, so the document is still the version it was stored at.
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.elements[id]).toMatchObject({ depth: 0, strokeColor: "#292724", strokeWidth: 2 });
  });
  it("rejects a depth that is negative or far past anything the canvas draws", () => {
    const board = createBoard(); const shape = createRectangle({ x: 0, y: 0, width: 100, height: 60 });
    const withDepth = (depth: number) => boardSchema.safeParse({ ...board, elementIds: [shape.id], elements: { [shape.id]: { ...shape, depth } } }).success;
    expect(withDepth(0)).toBe(true);
    expect(withDepth(64)).toBe(true);
    expect(withDepth(-1)).toBe(false);
    expect(withDepth(65)).toBe(false);
  });
  it("rejects missing ordered elements", () => { const board = createBoard(); board.elementIds.push("missing"); expect(boardSchema.safeParse(board).success).toBe(false); });
  it("rejects ordered IDs inherited from the element-map prototype", () => {
    const board = createBoard(); board.elementIds.push("toString");
    const result = boardSchema.safeParse(board);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues).toContainEqual(expect.objectContaining({ message: "Missing element toString" }));
  });
  it("rejects unsupported versions", () => expect(boardSchema.safeParse({ ...createBoard(), schemaVersion: 4 }).success).toBe(false));
});
