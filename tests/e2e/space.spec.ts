import { expect, test, type Page } from "@playwright/test";

const STAMP = "2026-07-24T00:00:00.000Z";

// Firefox on Linux CI reports top-bar buttons as "not stable" while the software WebGL view churns;
// dispatch the click directly there, matching the 2D style-inspector spec. Real users are unaffected.
async function pressButton(page: Page, browserName: string, name: string) {
  const button = page.getByRole("button", { name });
  await expect(button).toBeVisible();
  if (browserName === "firefox") {
    await button.dispatchEvent("click");
    return;
  }
  await button.click();
}

function shape(id: string, type: string, nodeKind: string, layer: number, label: string, x: number, y: number, width: number, height: number, fill: string) {
  return {
    id, type, nodeKind, layer, label, x, y, width, height,
    rotation: 0, groupIds: [], locked: false, hidden: false, opacity: 1,
    strokeColor: "#292724", strokeWidth: 2, strokeStyle: "solid",
    fillColor: fill, fillStyle: "solid", roughness: 0, boundTextId: null,
    createdAt: STAMP, updatedAt: STAMP,
    ...(type === "rectangle" ? { cornerRadius: 12 } : {}),
  };
}

function connector(id: string, fromId: string, toId: string, kind: string) {
  return {
    id, from: { elementId: fromId, port: "auto" }, to: { elementId: toId, port: "auto" },
    kind, label: null, strokeColor: "#b85f3f", strokeWidth: 2, locked: false,
    createdAt: STAMP, updatedAt: STAMP,
  };
}

const elements = [
  shape("shopper", "ellipse", "actor", 2, "Shopper", 80, 30, 150, 90, "#f4eadf"),
  shape("storefront", "rectangle", "service", 1, "Storefront", 60, 260, 170, 100, "#fffdfa"),
  shape("orders", "rectangle", "service", 1, "Orders API", 380, 260, 180, 100, "#d97757"),
  shape("ordersdb", "ellipse", "datastore", 0, "Orders DB", 680, 400, 170, 110, "#3f7f78"),
  shape("events", "rectangle", "queue", 0, "Events", 680, 110, 190, 80, "#fffdfa"),
];
const connectors = [
  connector("c1", "shopper", "storefront", "sync"),
  connector("c2", "storefront", "orders", "sync"),
  connector("c3", "orders", "ordersdb", "data"),
  connector("c4", "orders", "events", "async"),
];
type SeedShape = ReturnType<typeof shape>;
function boardOf(id: string, name: string, shapes: SeedShape[], edges: ReturnType<typeof connector>[] = []) {
  return {
    fileFormat: "draftspace/board", schemaVersion: 3, id, name,
    createdAt: STAMP, updatedAt: STAMP, viewport: { x: 0, y: 0, zoom: 1 },
    preferences: { backgroundPattern: "dots", gridSize: 20, snapToGrid: true, restoreViewport: true },
    elementIds: shapes.map((element) => element.id),
    elements: Object.fromEntries(shapes.map((element) => [element.id, element])),
    connectorIds: edges.map((entry) => entry.id),
    connectors: Object.fromEntries(edges.map((entry) => [entry.id, entry])),
  };
}
const seededBoard = boardOf("space-e2e", "Space e2e board", elements, connectors);

async function seedBoard(page: Page, board: ReturnType<typeof boardOf> = seededBoard) {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-board-ready", "true");
  await page.evaluate(async (doc) => {
    localStorage.setItem("draftspace:last-board", doc.id as string);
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
  }, board as unknown as Record<string, unknown>);
  await page.reload();
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", String(board.elementIds.length));
}

/** Past this many radians off vertical the scene draws its tier slabs; at or below it, a flat plan. */
const TIER_TILT_THRESHOLD = 0.3;
const OPENING_PIXELS_PER_UNIT = 22;

type SpaceCamera = { tilt: number; azimuth: number; targetX: number; targetZ: number; pixelsPerUnit: number };
type Projector = { camera: SpaceCamera; canvas: { x: number; y: number; width: number; height: number }; point(boardX: number, boardY: number, layer: number): { x: number; y: number } };

/**
 * The camera as the scene has it now, and where it puts a board point on the page. The scene
 * mirrors its camera onto the canvas as `data-space-view`; the projection is worked out here from
 * that, so a drag that lands on the node it was aimed at is what proves the attribute is true.
 */
async function spaceProjector(page: Page): Promise<Projector> {
  const canvasElement = page.getByTestId("space-canvas");
  await expect(canvasElement).toHaveAttribute("data-space-view", /tilt/);
  const camera = JSON.parse((await canvasElement.getAttribute("data-space-view"))!) as SpaceCamera;
  const canvas = (await canvasElement.boundingBox())!;
  const scale = 1 / 34;
  const tierHeight = 3;
  const right = { x: Math.cos(camera.azimuth), y: 0, z: -Math.sin(camera.azimuth) };
  const up = { x: -Math.sin(camera.azimuth) * Math.cos(camera.tilt), y: Math.sin(camera.tilt), z: -Math.cos(camera.azimuth) * Math.cos(camera.tilt) };
  return {
    camera, canvas,
    point(boardX, boardY, layer) {
      const world = { x: boardX * scale - camera.targetX, y: layer * tierHeight, z: boardY * scale - camera.targetZ };
      return {
        x: canvas.x + canvas.width / 2 + (world.x * right.x + world.z * right.z) * camera.pixelsPerUnit,
        y: canvas.y + canvas.height / 2 - (world.x * up.x + world.y * up.y + world.z * up.z) * camera.pixelsPerUnit,
      };
    },
  };
}

/** The screen box every shape's footprint falls inside, and the part of the page left clear for it. */
async function footprintAndRoom(page: Page, projector: Projector, shapes: SeedShape[]) {
  const corners = shapes.flatMap((entry) => [entry.x, entry.x + entry.width].flatMap((x) => [entry.y, entry.y + entry.height].map((y) => projector.point(x, y, entry.layer))));
  const footprint = {
    left: Math.min(...corners.map((corner) => corner.x)), right: Math.max(...corners.map((corner) => corner.x)),
    top: Math.min(...corners.map((corner) => corner.y)), bottom: Math.max(...corners.map((corner) => corner.y)),
  };
  const bar = (await page.locator(".top-bar").boundingBox())!;
  const hint = (await page.locator(".space-hint").boundingBox())!;
  const room = { left: projector.canvas.x, right: projector.canvas.x + projector.canvas.width, top: bar.y + bar.height, bottom: hint.y };
  return { footprint, room };
}

function expectInView({ footprint, room }: Awaited<ReturnType<typeof footprintAndRoom>>) {
  expect(footprint.left, "left edge of the content").toBeGreaterThanOrEqual(room.left);
  expect(footprint.right, "right edge of the content").toBeLessThanOrEqual(room.right);
  expect(footprint.top, "top of the content, against the bottom of the top bar").toBeGreaterThanOrEqual(room.top);
  expect(footprint.bottom, "bottom of the content, against the top of the hint").toBeLessThanOrEqual(room.bottom);
}

/** Switches to the 3D view and reports whether this engine could draw it. */
async function enterSpace(page: Page, browserName: string, projectName: string) {
  await pressButton(page, browserName, "Switch to 3D space");
  const space = page.getByRole("main", { name: "Draftspace 3D space" });
  await expect(space).toHaveAttribute("data-space-ready", /webgl|fallback/, { timeout: 15_000 });
  const ready = await space.getAttribute("data-space-ready");
  if (projectName === "chromium") expect(ready).toBe("webgl");
  return ready === "webgl";
}

const readStoredX = (page: Page, boardId: string, elementId: string) => page.evaluate(([board, element]) => new Promise<number>((resolve, reject) => {
  const open = indexedDB.open("draftspace");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const get = open.result.transaction("boards").objectStore("boards").get(board);
    get.onsuccess = () => resolve((get.result as { elements: Record<string, { x: number }> }).elements[element].x);
    get.onerror = () => reject(get.error);
  };
}), [boardId, elementId] as const);
const readOrdersX = (page: Page) => readStoredX(page, "space-e2e", "orders");

test.describe("3D space view", () => {
  test("edits the same board document as the 2D canvas", async ({ browserName, page }, testInfo) => {
    test.slow();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await seedBoard(page);
    await pressButton(page, browserName, "Switch to 3D space");
    const space = page.getByRole("main", { name: "Draftspace 3D space" });
    await expect(space).toHaveAttribute("data-space-ready", /webgl|fallback/, { timeout: 15_000 });
    const ready = await space.getAttribute("data-space-ready");
    if (testInfo.project.name === "chromium") expect(ready).toBe("webgl");

    if (ready === "webgl") {
      await page.waitForTimeout(700);
      await testInfo.attach("space-topdown", { body: await page.screenshot(), contentType: "image/png" });

      // Drag the Orders API node one grid-chunk up-left and wait for the document to change.
      const from = (await spaceProjector(page)).point(380 + 90, 260 + 50, 1);
      const before = await readOrdersX(page);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x - 140, from.y - 100, { steps: 14 });
      await page.mouse.up();
      await expect.poll(() => readOrdersX(page), { timeout: 15_000 }).not.toBe(before);

      // Connectors survived the move.
      const connectorCount = await page.evaluate(() => new Promise<number>((resolve) => {
        const open = indexedDB.open("draftspace");
        open.onsuccess = () => {
          const get = open.result.transaction("boards").objectStore("boards").get("space-e2e");
          get.onsuccess = () => resolve((get.result as { connectorIds: string[] }).connectorIds.length);
        };
      }));
      expect(connectorCount).toBe(4);
      await testInfo.attach("space-after-drag", { body: await page.screenshot(), contentType: "image/png" });
    }

    // Back to the whiteboard — same document, same shapes.
    await pressButton(page, browserName, "Switch to 2D canvas");
    await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "5");
    expect(pageErrors).toEqual([]);
  });

  // The first frame is the one that shows what this view is for. It used to open 8 degrees off
  // vertical - under the tilt at which the tier slabs are drawn at all - looking at the world
  // origin whatever the board held, so a board came up as a flat plan pushed into a corner.
  test("opens tilted far enough to show its tiers, with the whole board in view", async ({ browserName, page }, testInfo) => {
    test.slow();
    await seedBoard(page);
    if (!await enterSpace(page, browserName, testInfo.project.name)) return;

    const projector = await spaceProjector(page);
    expect(projector.camera.tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
    const framed = await footprintAndRoom(page, projector, elements);
    expectInView(framed);
    // In view is not enough: this board sits near the origin and was on screen all along, only
    // pushed off to the right with most of the window empty. Framed means centred.
    expect(Math.abs((framed.footprint.left + framed.footprint.right) / 2 - (framed.room.left + framed.room.right) / 2), "distance of the content from the middle of the window").toBeLessThan(2);
    await testInfo.attach("space-opening-view", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("frames a board drawn far from the origin", async ({ browserName, page }, testInfo) => {
    test.slow();
    const far = elements.map((element) => ({ ...element, x: element.x + 6000, y: element.y + 4000 }));
    await seedBoard(page, boardOf("space-far", "Far from the origin", far, connectors));
    if (!await enterSpace(page, browserName, testInfo.project.name)) return;

    const projector = await spaceProjector(page);
    expect(projector.camera.tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
    expectInView(await footprintAndRoom(page, projector, far));

    // And the board really is where the camera says: a drag aimed at a node there moves it.
    const orders = far.find((element) => element.id === "orders")!;
    const from = projector.point(orders.x + orders.width / 2, orders.y + orders.height / 2, orders.layer);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 140, from.y - 100, { steps: 14 });
    await page.mouse.up();
    await expect.poll(() => readStoredX(page, "space-far", "orders"), { timeout: 15_000 }).not.toBe(orders.x);
  });

  test("centres a single shape at the opening zoom and leaves an empty board on the origin", async ({ browserName, page }, testInfo) => {
    test.slow();
    const only = [shape("solo", "rectangle", "service", 0, "Only shape", 1800, 1400, 200, 120, "#d97757")];
    await seedBoard(page, boardOf("space-one", "One shape", only));
    if (!await enterSpace(page, browserName, testInfo.project.name)) return;

    const single = await spaceProjector(page);
    expect(single.camera.tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
    // Framed, not magnified: one small shape does not get blown up to fill the window.
    expect(single.camera.pixelsPerUnit).toBe(OPENING_PIXELS_PER_UNIT);
    expectInView(await footprintAndRoom(page, single, only));

    await pressButton(page, browserName, "Switch to 2D canvas");
    await seedBoard(page, boardOf("space-empty", "Nothing yet", []));
    if (!await enterSpace(page, browserName, testInfo.project.name)) return;
    const empty = (await spaceProjector(page)).camera;
    expect(empty.tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
    expect([empty.targetX, empty.targetZ, empty.pixelsPerUnit]).toEqual([0, 0, OPENING_PIXELS_PER_UNIT]);
  });

  test("connector rendering keeps the 2D whiteboard intact", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await seedBoard(page);
    // The seeded board renders connectors on the 2D canvas without breaking interaction.
    await page.mouse.click(200, 200);
    expect(pageErrors).toEqual([]);
  });
});
