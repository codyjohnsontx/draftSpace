import { expect, test, type Page } from "@playwright/test";

const workspace = (page: Page) => page.getByRole("main", { name: "Draftspace infinite canvas" });
const STAMP = "2026-07-24T00:00:00.000Z";

/** One canvas pixel at a point in the window, as [r, g, b, a]. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.getByTestId("scene-canvas").evaluate((canvas: HTMLCanvasElement, at) => {
    const context = canvas.getContext("2d")!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width; const scaleY = canvas.height / rect.height;
    return Array.from(context.getImageData(Math.round((at.x - rect.left) * scaleX), Math.round((at.y - rect.top) * scaleY), 1, 1).data);
  }, { x, y });
}

/** The board's stored elements, read once autosave has had time to write them. */
async function storedElements(page: Page): Promise<Record<string, unknown>[]> {
  await page.waitForTimeout(800);
  return page.evaluate(() => new Promise<Record<string, unknown>[]>((resolve, reject) => {
    const open = indexedDB.open("draftspace");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const all = db.transaction("boards").objectStore("boards").getAll();
      all.onsuccess = () => { db.close(); resolve((all.result as { elements: Record<string, Record<string, unknown>> }[]).flatMap((board) => Object.values(board.elements))); };
      all.onerror = () => { db.close(); reject(all.error); };
    };
  }));
}

/** A board as it was stored before shapes had depth or a theme stroke: one rectangle with a literal 2pt outline and no `depth` at all. */
async function seedStoredBoard(page: Page) {
  const board = {
    fileFormat: "draftspace/board", schemaVersion: 3, id: "stored-before-theme", name: "Stored before the theme",
    createdAt: STAMP, updatedAt: STAMP, viewport: { x: 0, y: 0, zoom: 1 },
    preferences: { backgroundPattern: "dots", gridSize: 20, snapToGrid: false, restoreViewport: true },
    elementIds: ["old"],
    elements: { old: {
      id: "old", type: "rectangle", nodeKind: "plain", layer: 0, label: "", x: 260, y: 180, width: 200, height: 120,
      rotation: 0, groupIds: [], locked: false, hidden: false, opacity: 1, strokeColor: "#292724", strokeWidth: 2, strokeStyle: "solid",
      fillColor: "#f4eadf", fillStyle: "solid", roughness: 0, boundTextId: null, createdAt: STAMP, updatedAt: STAMP, cornerRadius: 10,
    } },
    connectorIds: [], connectors: {},
  };
  await page.goto("/");
  await expect(workspace(page)).toHaveAttribute("data-board-ready", "true");
  await page.evaluate(async (doc) => {
    localStorage.setItem("draftspace:last-board", doc.id);
    await new Promise((resolve, reject) => {
      const open = indexedDB.open("draftspace");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("boards", "readwrite");
        tx.objectStore("boards").put(doc);
        tx.oncomplete = () => { db.close(); resolve(null); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, board);
  await page.reload();
  await expect(workspace(page)).toHaveAttribute("data-element-count", "1");
}

test("a new shape takes the board theme: a 3pt ink outline, a solid lip and a cast shadow", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(workspace(page)).toHaveAttribute("data-board-ready", "true");
  await page.keyboard.press("r");
  await page.mouse.move(260, 180); await page.mouse.down(); await page.mouse.move(460, 300); await page.mouse.up();
  await expect(workspace(page)).toHaveAttribute("data-element-count", "1");

  // The face: the default fill, and the outline in ink on its top edge.
  await expect.poll(() => pixel(page, 360, 240)).toEqual([244, 234, 223, 255]);
  const outline = await pixel(page, 360, 180);
  expect(outline[3]).toBe(255);
  expect(Math.max(outline[0], outline[1], outline[2])).toBeLessThan(90);

  // The lip: opaque, the fill's own colour made darker, hanging 8 units below the face.
  const lip = await pixel(page, 360, 304);
  expect(lip[3]).toBe(255);
  expect(lip[0]).toBeLessThan(230);
  expect(lip[0]).toBeGreaterThan(150);
  // Its bottom edge is outlined in the same ink as the face.
  const lipEdge = await pixel(page, 360, 308);
  expect(lipEdge[3]).toBe(255);
  expect(Math.max(lipEdge[0], lipEdge[1], lipEdge[2])).toBeLessThan(90);

  // The shadow: translucent, on the paper below the lip, and gone a short way further down.
  const shadow = await pixel(page, 360, 318);
  expect(shadow[3]).toBeGreaterThan(8);
  expect(shadow[3]).toBeLessThan(160);
  expect(await pixel(page, 360, 420)).toEqual([0, 0, 0, 0]);
  await page.screenshot({ path: testInfo.outputPath("shape-on-the-board-theme.png") });

  // Stored on the theme rather than as a colour: no stroke colour of its own.
  const [element] = await storedElements(page);
  expect(element).toMatchObject({ strokeColor: null, strokeWidth: 3, depth: 8, fillColor: "#f4eadf" });
});

test("a board stored before the theme is drawn exactly as it was", async ({ page }, testInfo) => {
  await seedStoredBoard(page);
  await expect.poll(() => pixel(page, 360, 240)).toEqual([244, 234, 223, 255]);
  // Its 2pt outline ends at the box: no lip below it and no shadow under that.
  expect(await pixel(page, 360, 304)).toEqual([0, 0, 0, 0]);
  expect(await pixel(page, 360, 318)).toEqual([0, 0, 0, 0]);
  await page.screenshot({ path: testInfo.outputPath("board-stored-before-the-theme.png") });

  // A shape drawn on it now takes the theme, and the old one beside it is left alone.
  await page.keyboard.press("r");
  await page.mouse.move(600, 180); await page.mouse.down(); await page.mouse.move(800, 300); await page.mouse.up();
  await expect(workspace(page)).toHaveAttribute("data-element-count", "2");
  await expect.poll(async () => (await pixel(page, 700, 304))[3]).toBe(255);
  expect(await pixel(page, 360, 304)).toEqual([0, 0, 0, 0]);
  const elements = await storedElements(page);
  expect(elements.find((element) => element.id === "old")).toMatchObject({ strokeColor: "#292724", strokeWidth: 2 });
  expect(elements.find((element) => element.id !== "old")).toMatchObject({ strokeColor: null, strokeWidth: 3, depth: 8 });
});
