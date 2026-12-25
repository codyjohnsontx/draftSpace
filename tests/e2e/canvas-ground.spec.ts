import { expect, test, type Locator, type Page } from "@playwright/test";

const workspace = (page: Page) => page.getByRole("main", { name: "Draftspace infinite canvas" });

async function openWithRectangle(page: Page) {
  await page.goto("/");
  await expect(workspace(page)).toHaveAttribute("data-board-ready", "true");
  await page.keyboard.press("r");
  await page.mouse.move(260, 180); await page.mouse.down(); await page.mouse.move(460, 300); await page.mouse.up();
  await expect(workspace(page)).toHaveAttribute("data-element-count", "1");
}

/** One row of the guide's bitmap, as the runs of drawn pixels it holds: where each starts and how long it is. */
async function guideRuns(guide: Locator, cssY: number) {
  return guide.evaluate((canvas: HTMLCanvasElement, y) => {
    const context = canvas.getContext("2d");
    if (!context || !canvas.width) return { width: canvas.width, clientWidth: canvas.clientWidth, runs: [] as { start: number; length: number }[] };
    const scale = canvas.width / canvas.clientWidth;
    const { data } = context.getImageData(0, Math.round(y * scale), canvas.width, 1);
    const runs: { start: number; length: number }[] = [];
    for (let x = 0; x < canvas.width; x += 1) {
      if (!data[x * 4 + 3]) continue;
      const last = runs[runs.length - 1];
      if (last && last.start + last.length === x) last.length += 1; else runs.push({ start: x, length: 1 });
    }
    return { width: canvas.width, clientWidth: canvas.clientWidth, runs };
  }, cssY);
}

test("the ground is a CSS background from the token layer and the scene canvas paints none of it", async ({ page }) => {
  await openWithRectangle(page);
  const shell = page.locator(".draftspace-shell");
  const read = () => shell.evaluate((element) => {
    const before = getComputedStyle(element, "::before");
    return { image: getComputedStyle(element).backgroundImage, grainInk: before.backgroundColor, grain: before.maskImage || before.getPropertyValue("-webkit-mask-image") };
  });
  const ground = await read();
  expect(ground.image).toContain("radial-gradient");
  expect(ground.grain).toContain("data:image/svg+xml");

  // Re-tuning the tokens re-colours the ground and the grain: neither colour lives anywhere else.
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--ground-lit", "rgb(1, 2, 3)");
    document.documentElement.style.setProperty("--ink-rgb", "9 8 7");
  });
  const retuned = await read();
  expect(retuned.image).toContain("rgb(1, 2, 3)");
  expect(retuned.grainInk.replace(/\s/g, "")).toMatch(/^rgba\(9,8,7,/);

  // The scene holds the rectangle and nothing where the board is empty.
  const pixel = (x: number, y: number) => page.getByTestId("scene-canvas").evaluate((canvas: HTMLCanvasElement, at) => {
    const context = canvas.getContext("2d")!;
    const scale = canvas.width / canvas.clientWidth;
    return Array.from(context.getImageData(Math.round(at.x * scale), Math.round(at.y * scale), 1, 1).data);
  }, { x, y });
  expect((await pixel(360, 240))[3]).toBe(255);
  expect(await pixel(900, 560)).toEqual([0, 0, 0, 0]);
});

test("the guide is on screen only while something is being dragged", async ({ page }) => {
  await openWithRectangle(page);
  const guide = page.getByTestId("guide-canvas");
  await expect(guide).not.toHaveAttribute("data-active");
  await expect(guide).toHaveCSS("opacity", "0");
  // Drawing the rectangle was a drag, so the bitmap from that one is let go first.
  await expect.poll(async () => (await guideRuns(guide, 4)).width).toBe(0);

  // A marquee places nothing, so it shows no guide.
  await page.mouse.move(900, 140); await page.mouse.down(); await page.mouse.move(1000, 240, { steps: 3 });
  await expect(page.locator(".marquee")).toBeVisible();
  await expect(guide).not.toHaveAttribute("data-active");
  await page.mouse.up();

  // Pressing on a shape starts a move before anything has moved. That is a click so far, not a
  // drag, so the guide waits - given long enough here that a guide which came up would be seen.
  await page.mouse.move(360, 240); await page.mouse.down();
  await page.waitForTimeout(250);
  await expect(guide).not.toHaveAttribute("data-active");
  expect((await guideRuns(guide, 4)).width).toBe(0);

  await page.mouse.move(400, 270, { steps: 4 });
  await expect(guide).toHaveAttribute("data-active", "true");
  await expect(guide).toHaveCSS("opacity", "1");
  const drawn = await guideRuns(guide, 4);
  expect(drawn.runs.length).toBeGreaterThan(20);

  await page.mouse.up();
  await expect(guide).not.toHaveAttribute("data-active");
  await expect(guide).toHaveCSS("opacity", "0");
  // Faded out, it holds no bitmap until the next drag.
  await expect.poll(async () => (await guideRuns(guide, 4)).width).toBe(0);
});

test("the guide stays off when the board has it switched off", async ({ page }) => {
  await openWithRectangle(page);
  const control = page.getByRole("button", { name: "Drag guide" });
  await expect(control).toHaveAttribute("aria-pressed", "true");
  await control.click();
  await expect(control).toHaveAttribute("aria-pressed", "false");
  await page.mouse.move(360, 240); await page.mouse.down(); await page.mouse.move(400, 270, { steps: 4 });
  await expect(page.locator(".selection-frame")).toBeVisible();
  await expect(page.getByTestId("guide-canvas")).not.toHaveAttribute("data-active");
  await page.mouse.up();
});

test("the guide stays an 8pt grid with snapping on", async ({ page }) => {
  await openWithRectangle(page);
  await page.getByRole("button", { name: "Snap to grid" }).click();
  const guide = page.getByTestId("guide-canvas");
  await page.mouse.move(360, 240); await page.mouse.down(); await page.mouse.move(400, 270, { steps: 4 });
  await expect(guide).toHaveCSS("opacity", "1");
  const { width, clientWidth, runs } = await guideRuns(guide, 4);
  const whole = runs.filter((run) => run.start > 0 && run.start + run.length < width);
  expect(whole.length).toBeGreaterThan(20);
  expect((whole[1].start - whole[0].start) * clientWidth / width).toBe(8);
  await page.mouse.up();
});

test("the join screen stands on the board's ground", async ({ page }) => {
  const ground = (selector: string) => page.locator(selector).evaluate((element) => {
    const before = getComputedStyle(element, "::before");
    return { image: getComputedStyle(element).backgroundImage, ink: before.backgroundColor, grain: before.maskImage || before.getPropertyValue("-webkit-mask-image") };
  });
  await page.goto("/");
  await expect(workspace(page)).toHaveAttribute("data-board-ready", "true");
  const board = await ground(".draftspace-shell");
  await page.goto("/join");
  await expect(page.locator(".join-room-page")).toBeVisible();
  expect(await ground(".join-room-page")).toEqual(board);
});

test("app text is set only in the 400, 600 and 700 weights", async ({ page }) => {
  // Every element with text of its own, as the browser resolves it: `strong` is relative by default.
  const strays = () => page.evaluate(() => Array.from(document.body.querySelectorAll<HTMLElement>("*"))
    .filter((element) => element.checkVisibility() && Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()))
    .map((element) => ({ text: element.textContent, weight: getComputedStyle(element).fontWeight }))
    .filter(({ weight }) => !["400", "600", "700"].includes(weight)));
  await openWithRectangle(page);
  await expect(page.getByText("Draftspace", { exact: true })).toBeVisible();
  expect(await strays()).toEqual([]);
  await page.goto("/join");
  await expect(page.getByText("Draftspace", { exact: true })).toBeVisible();
  expect(await strays()).toEqual([]);
});

test.describe("at a device pixel ratio of 3", () => {
  test.use({ deviceScaleFactor: 3 });

  test("the guide is drawn at the display's own resolution, on whole device pixels", async ({ page }) => {
    await openWithRectangle(page);
    const guide = page.getByTestId("guide-canvas");
    await page.mouse.move(360, 240); await page.mouse.down(); await page.mouse.move(400, 270, { steps: 4 });
    await expect(guide).toHaveCSS("opacity", "1");
    const { width, clientWidth, runs } = await guideRuns(guide, 4);
    // Three device pixels to the CSS pixel, where the scene canvas stops at two.
    expect(width).toBe(clientWidth * 3);
    // An 8pt grid at 100%: a line every 24 device pixels, each exactly 3 wide, none smeared across a boundary.
    // The line at the board's origin straddles the canvas's left edge, so it is measured from the second on.
    const whole = runs.filter((run) => run.start > 0 && run.start + run.length < width);
    expect(whole.length).toBeGreaterThan(20);
    for (const run of whole) expect(run.length).toBe(3);
    for (let index = 1; index < whole.length; index += 1) expect(whole[index].start - whole[index - 1].start).toBe(24);
    await page.mouse.up();
  });
});
