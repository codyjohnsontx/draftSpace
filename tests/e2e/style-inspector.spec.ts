import { expect, test, type Page } from "@playwright/test";

// Firefox on Linux CI mis-hit-tests DOM overlaid on the accelerated canvas layer and reports the
// canvas as intercepting clicks that land fine for real users, so it activates buttons directly.
async function pressButton(page: Page, browserName: string, name: string) {
  const button = page.getByRole("button", { name });
  if (browserName === "firefox") {
    await expect(button).toBeVisible();
    await button.dispatchEvent("click");
    return;
  }
  await button.click();
}

/**
 * Reveals a colour the floating bar has no room to show. Six of the ten are on the bar; the rest,
 * the recent colours and the eyedropper sit behind the palette button beside them, so a test that
 * wants one of those has to open it exactly as a person would.
 */
async function openPalette(page: Page, browserName: string, control: "fill" | "stroke") {
  await pressButton(page, browserName, `More ${control} colors`);
}

/**
 * Every control the floating bar is drawing that a person cannot get to - named and measured, so a
 * failure says which one went and where. There are two budgets and each fails silently in its own
 * way. Sideways the bar wraps, so a control it cannot fit costs it a row; one that instead spills
 * past its edge is clipped away by `overflow: hidden` on the document or painted over the header
 * beside it. Upright the bar is held to the room between the top bar and the tool rail and its
 * groups scroll inside it; a bar left to grow instead slides up behind the top bar, where a
 * control is in the DOM, has a box, and answers a press with the top bar.
 *
 * So each control is first brought into view the way a focus or a drag would bring it, and then
 * has to pass three questions: inside the bar and the window sideways, inside the port it scrolls
 * in and below the top bar upright, and - the one the boxes cannot answer - whether a press at
 * its centre lands on it. The bar itself is held to the same room, because a bar that has left it
 * has taken its header's buttons with it.
 */
async function escapingControls(bar: ReturnType<Page["locator"]>) {
  return bar.evaluate((sheet) => {
    const frame = sheet.getBoundingClientRect();
    const ceiling = document.querySelector(".top-bar")!.getBoundingClientRect().bottom;
    const describe = (control: Element) => control.getAttribute("aria-label") ?? control.tagName.toLowerCase();
    const span = (from: number, to: number) => `${Math.round(from)}..${Math.round(to)}`;
    const lost: string[] = [];
    if (frame.top < ceiling || frame.bottom > window.innerHeight) {
      lost.push(`the bar itself at y ${span(frame.top, frame.bottom)}, between the top bar ending at ${Math.round(ceiling)} and a window ${window.innerHeight}px tall`);
    }
    for (const control of sheet.querySelectorAll(".inspector-group, button, input")) {
      // A popover is meant to leave the bar - that is the point of opening above it.
      if (control.closest(".color-popover")) continue;
      control.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = control.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      // The header's buttons do not scroll, so the bar is the only box they have to stay in.
      const port = control.closest(".inspector-controls")?.getBoundingClientRect() ?? frame;
      if (box.left < frame.left - 1 || box.right > frame.right + 1 || box.left < 0 || box.right > window.innerWidth) {
        lost.push(`${describe(control)} at x ${span(box.left, box.right)} of bar ${span(frame.left, frame.right)} in ${window.innerWidth}px`);
      }
      if (box.top < port.top - 1 || box.bottom > port.bottom + 1 || box.top < ceiling || box.bottom > window.innerHeight) {
        lost.push(`${describe(control)} at y ${span(box.top, box.bottom)} of port ${span(port.top, port.bottom)}, under a top bar ending at ${Math.round(ceiling)} in ${window.innerHeight}px`);
      }
      const pressed = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!pressed || !control.contains(pressed)) {
        lost.push(`${describe(control)} at y ${span(box.top, box.bottom)}: a press at its centre lands on ${pressed ? pressed.className || pressed.tagName.toLowerCase() : "nothing"}`);
      }
    }
    return lost;
  });
}

/** How much of its groups the bar's port is keeping back, having first been put where it opens. */
const rewindBar = (bar: ReturnType<Page["locator"]>) =>
  bar.locator(".inspector-controls").evaluate((port) => { port.scrollTop = 0; return port.scrollHeight - port.clientHeight; });

/**
 * What the bar says about its own scroll, and where it says it. The scrollbar is hidden - it would
 * take 15px from a column 174px wide and re-wrap it - so these marks are the only sign that the
 * port holds more than it shows, and three things can go wrong with one. It can claim the wrong
 * edges. It can be drawn inside the port, where it covers whichever control is passing under it,
 * and one of those is a colour chip that must not be shown paler than it applies. And it can be
 * somewhere nobody sees it: off the bar, behind the top bar, past the window, or beside the port
 * rather than on it.
 */
const barMarks = (bar: ReturnType<Page["locator"]>) =>
  bar.evaluate((sheet) => {
    const frame = sheet.getBoundingClientRect();
    const port = sheet.querySelector(".inspector-controls")!.getBoundingClientRect();
    const ceiling = document.querySelector(".top-bar")!.getBoundingClientRect().bottom;
    const marks = [...sheet.querySelectorAll(".inspector-more")];
    const edge = (mark: Element) => mark.getAttribute("data-edge");
    return {
      edges: marks.map(edge),
      overdrawn: marks.filter((mark) => {
        const box = mark.getBoundingClientRect();
        return box.left < port.right && box.right > port.left && box.top < port.bottom && box.bottom > port.top;
      }).map(edge),
      unseen: marks.filter((mark) => {
        const box = mark.getBoundingClientRect();
        return box.width <= 0 || box.height <= 0 || box.top < Math.max(frame.top, ceiling) || box.bottom > Math.min(frame.bottom, window.innerHeight)
          || box.left < port.left || box.right > port.right;
      }).map(edge),
    };
  });

/**
 * Both budgets at one size: no control lost on either axis, and a bar that says so when its port
 * is keeping groups back, at the edge they are behind, and says nothing when it is not.
 */
async function expectBarWithinBudget(bar: ReturnType<Page["locator"]>, where: string) {
  expect(await escapingControls(bar), where).toEqual([]);
  const hidden = await rewindBar(bar);
  await expect.poll(() => barMarks(bar), { message: `${where}: what the bar says it is hiding, and where it says it` })
    .toEqual({ edges: hidden > 1 ? ["below"] : [], overdrawn: [], unseen: [] });
  if (hidden <= 1) return hidden;
  // An edge still reading "more below" once the port has reached its end is the same lie the other way up.
  await bar.locator(".inspector-controls").evaluate((port) => { port.scrollTop = port.scrollHeight; });
  await expect.poll(() => barMarks(bar), { message: `${where}: scrolled to the end` })
    .toEqual({ edges: ["above"], overdrawn: [], unseen: [] });
  await rewindBar(bar);
  return hidden;
}

/**
 * Every size this file measures the bar at. The first six are the width budget - a laptop down to
 * a phone, on a window tall enough that the bar's height is not in question. The next six are the
 * sizes the palette disclosure is measured at further down, so the bar is known to be in order
 * under each of those measurements. The last two are the ones the bar used to lose controls at:
 * eight of its twenty-seven behind the top bar on a phone turned on its side, five on a short one.
 */
const BAR_SIZES = [
  ...[1440, 1366, 1280, 1024, 375, 360].map((width) => ({ width, height: 720 })),
  { width: 389, height: 780 }, { width: 400, height: 780 }, { width: 430, height: 780 }, { width: 452, height: 780 },
  { width: 375, height: 667 }, { width: 390, height: 844 },
  { width: 640, height: 360 }, { width: 360, height: 600 },
];

async function setRange(page: Page, name: string, value: number) {
  const slider = page.getByRole("slider", { name });
  await slider.evaluate((element, nextValue) => {
    const input = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(nextValue));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
  await expect(slider).toHaveAttribute("aria-valuetext", new RegExp(`^${value}`));
  await slider.dispatchEvent("pointerup");
}

type StoredBoard = { elements: Record<string, Record<string, unknown>>; connectorIds: string[]; connectors: Record<string, Record<string, unknown>> };

/** The last-opened board exactly as IndexedDB holds it; both projections below read through this. */
async function readStoredBoard(page: Page): Promise<StoredBoard> {
  return page.evaluate(async () => new Promise<StoredBoard>((resolve, reject) => {
    const id = localStorage.getItem("draftspace:last-board");
    // Without an id there is nothing to ask IndexedDB for, and get(null) would throw where no
    // reject can see it, leaving this promise hanging until the test times out with nothing to read.
    if (!id) { reject(new Error("no board is open: draftspace:last-board is not set")); return; }
    const request = indexedDB.open("draftspace");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const get = database.transaction("boards").objectStore("boards").get(id);
      get.onsuccess = () => {
        database.close();
        if (!get.result) { reject(new Error(`no stored board for id ${id}`)); return; }
        resolve(get.result);
      };
      get.onerror = () => { database.close(); reject(get.error); };
    };
  }));
}

async function readStoredElements(page: Page) {
  return (await readStoredBoard(page)).elements;
}

test("styles a selected shape with one-entry continuous edits", async ({ browserName, page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.keyboard.press("r");
  await page.mouse.move(250, 180); await page.mouse.down(); await page.mouse.move(450, 300); await page.mouse.up();

  const inspector = page.getByRole("toolbar", { name: "Style inspector" });
  await expect(inspector).toBeVisible();
  await openPalette(page, browserName, "fill");
  await pressButton(page, browserName, "Set fill to Blue");
  await openPalette(page, browserName, "stroke");
  await pressButton(page, browserName, "Set stroke to Plum");
  await pressButton(page, browserName, "Set stroke width to 4");
  await pressButton(page, browserName, "Set stroke style to dotted");
  await setRange(page, "Opacity", 45);
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveAttribute("aria-valuetext", "45%");

  await pressButton(page, browserName, "Undo");
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveAttribute("aria-valuetext", "100%");
  await pressButton(page, browserName, "Redo");
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveAttribute("aria-valuetext", "45%");
  await setRange(page, "Corner radius", 36);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(800, 400);
  await page.screenshot({ path: testInfo.outputPath("style-inspector-floating.png") });

  await expect.poll(async () => Object.values(await readStoredElements(page))[0]).toMatchObject({ fillColor: "#4f6fa8", strokeColor: "#7b5f86", strokeWidth: 4, strokeStyle: "dotted", opacity: .45, cornerRadius: 36 });
  await page.reload();
  // The board rehydrates from IndexedDB after mount, so the click needs the shape to exist first.
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "1");
  await page.mouse.click(350, 240);
  await expect(page.getByRole("button", { name: "Set fill to Blue" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveAttribute("aria-valuetext", "45%");
});

test("switches and persists inspector layouts", async ({ browserName, page }, testInfo) => {
  test.skip(browserName !== "chromium", "Detailed responsive layout coverage runs in Chromium.");
  await page.goto("/");
  const canvas = page.getByRole("main", { name: "Draftspace infinite canvas" });
  await expect(canvas).toBeVisible();
  const fullWidth = (await canvas.boundingBox())!.width;

  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Right sidebar/ }).click();
  const sidebar = page.getByRole("complementary", { name: "Style inspector" });
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByText("Select a shape or a connector to edit its style.")).toBeVisible();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeLessThan(fullWidth - 250);
  await page.screenshot({ path: testInfo.outputPath("style-inspector-sidebar.png") });

  await sidebar.getByRole("button", { name: "Floating inspector" }).click();
  await expect(sidebar).toHaveCount(0);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(fullWidth);
  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Right sidebar/ }).click();
  await expect(page.getByRole("complementary", { name: "Style inspector" })).toBeVisible();

  const reopenedSidebar = page.getByRole("complementary", { name: "Style inspector" });
  await reopenedSidebar.getByRole("button", { name: "Hidden inspector" }).click();
  await expect(reopenedSidebar).toHaveCount(0);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(fullWidth);
  await page.getByRole("button", { name: "Inspector layout" }).click();
  await expect(page.getByRole("menuitemradio", { name: /Hidden/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitem", { name: /Show inspector/ }).click();
  await expect(page.getByRole("complementary", { name: "Style inspector" })).toBeVisible();

  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Floating/ }).click();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(fullWidth);
  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Hidden/ }).click();
  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Right sidebar/ }).click();
  await expect(page.getByRole("complementary", { name: "Style inspector" })).toBeVisible();

  await page.setViewportSize({ width: 820, height: 700 });
  await expect(page.locator(".save-status > span")).toBeHidden();
  const topBarBox = (await page.getByRole("banner", { name: "Board controls" }).boundingBox())!;
  const topActionsBox = (await page.locator(".top-actions").boundingBox())!;
  expect(topActionsBox.x + topActionsBox.width).toBeLessThanOrEqual(topBarBox.x + topBarBox.width);
  const viewportControlsBox = (await page.locator(".viewport-controls").boundingBox())!;
  const toolRailBox = (await page.getByRole("navigation", { name: "Drawing tools" }).boundingBox())!;
  expect(viewportControlsBox.y + viewportControlsBox.height).toBeLessThan(toolRailBox.y);
  await page.screenshot({ path: testInfo.outputPath("style-inspector-compact-dock.png") });

  await page.setViewportSize({ width: 600, height: 700 });
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(600);
  await page.screenshot({ path: testInfo.outputPath("style-inspector-overlay.png") });
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Style inspector" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("draftspace:inspector-preferences")!).mode)).toBe("sidebar");
});

test("fits every floating control inside the bar at a laptop width", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "One engine is enough for a width budget.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();

  // A rectangle is the widest single shape: it is the only one that adds a Corners group.
  await page.keyboard.press("r");
  await page.mouse.move(250, 180); await page.mouse.down(); await page.mouse.move(450, 300); await page.mouse.up();
  const bar = page.getByRole("toolbar", { name: "Style inspector" });
  await expect(bar).toBeVisible();

  // Going over budget used to hide the controls at the right-hand end with no scrollbar, fade or
  // chevron to say so - 159px of them at this size - so the only way to catch it is to measure.
  // Measuring the bar's own box says nothing: `width: max-content` under a `max-width` keeps it
  // on screen however far its contents run past it. What has to hold is that no control escapes
  // the bar it is drawn on, or the window - and at this size, with one row, that nothing scrolls.
  expect(await expectBarWithinBudget(bar, "Rectangle at 1440x900"), "groups the laptop bar is keeping back").toBeLessThanOrEqual(1);

  // Six of the ten colours are on the bar and the other four are behind the palette button, so
  // the whole palette is still reachable - this is a disclosure, not a smaller set of colours.
  await expect(bar.locator(".color-group").first().locator(".color-swatch")).toHaveCount(7); // "none" + six
  await page.getByRole("button", { name: "More fill colors" }).click();
  const disclosed = page.getByRole("group", { name: "More fill colors" });
  await expect(disclosed.getByRole("button")).toHaveCount(4);
  for (const name of ["Sage", "Teal", "Blue", "Plum"]) {
    await expect(disclosed.getByRole("button", { name: `Set fill to ${name}` })).toBeVisible();
  }
});

test("keeps every floating control reachable on both axes from a laptop down to a short phone", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "One engine is enough for a layout budget.");
  const AUTHORING = { width: 1280, height: 800 };
  await page.setViewportSize(AUTHORING);
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();

  await page.keyboard.press("r");
  await page.mouse.move(150, 180); await page.mouse.down(); await page.mouse.move(280, 260, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("r");
  await page.mouse.move(480, 180); await page.mouse.down(); await page.mouse.move(610, 260, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("r");
  await page.mouse.move(150, 380); await page.mouse.down(); await page.mouse.move(280, 460, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("e");
  await page.mouse.move(480, 380); await page.mouse.down(); await page.mouse.move(610, 460, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("c");
  await page.mouse.move(280, 220); await page.mouse.down(); await page.mouse.move(480, 220, { steps: 10 }); await page.mouse.up();
  await page.keyboard.press("c");
  await page.mouse.move(280, 420); await page.mouse.down(); await page.mouse.move(480, 420, { steps: 10 }); await page.mouse.up();
  await expect.poll(async () => (await readStoredConnectors(page)).length).toBe(2);
  await page.keyboard.press("v");

  const bar = page.getByRole("toolbar", { name: "Style inspector" });
  // The header sizes itself from this label, and the label is what picks the control set, so the
  // widest bar is not the widest shape - it is whichever of these draws the widest group. Every
  // branch of `selectionLabel` gets measured rather than the one a shape happens to take.
  const selections: { label: string; select: () => Promise<void> }[] = [
    { label: "Rectangle", select: async () => { await page.mouse.click(215, 220); } },
    { label: "Ellipse", select: async () => { await page.mouse.click(545, 420); } },
    { label: "2 mixed shapes", select: async () => {
      await page.mouse.click(215, 220);
      await page.keyboard.down("Shift"); await page.mouse.click(545, 420); await page.keyboard.up("Shift");
    } },
    { label: "Connector", select: async () => { await page.mouse.click(380, 220); } },
    { label: "2 connectors", select: async () => {
      await page.mouse.click(380, 220);
      await page.keyboard.down("Shift"); await page.mouse.click(380, 420); await page.keyboard.up("Shift");
    } },
  ];

  const canvas = page.getByRole("main", { name: "Draftspace infinite canvas" });
  for (const { label, select } of selections) {
    await page.setViewportSize(AUTHORING);
    // The canvas eases to its new width, and a press sent before it gets there lands beside it.
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(AUTHORING.width);
    await page.keyboard.press("Escape");
    await select();
    await expect(bar).toBeVisible();
    await expect(bar.getByText(label, { exact: true })).toBeVisible();

    for (const { width, height } of BAR_SIZES) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => (await bar.boundingBox())!.width).toBeLessThanOrEqual(width);
      const hidden = await expectBarWithinBudget(bar, `${label} at ${width}x${height}`);
      // The two short windows are only a measurement of the scroll if the bar is in fact scrolling
      // there: a bar that fitted would pass every check above without the height budget existing.
      if (label === "Rectangle" && height <= 600) expect(hidden, `${label} at ${width}x${height}: groups the port is keeping back`).toBeGreaterThan(1);
    }
  }

  // The palette button is what makes the four colours behind it reachable at all, so a phone
  // losing it off the right-hand edge loses everything behind it, not just the button.
  await page.setViewportSize(AUTHORING);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(AUTHORING.width);
  await page.keyboard.press("Escape");
  await page.mouse.click(215, 220);
  await page.setViewportSize({ width: 375, height: 720 });
  const trigger = page.getByRole("button", { name: "More fill colors" });
  const triggerBox = (await trigger.boundingBox())!;
  expect(triggerBox.x).toBeGreaterThanOrEqual(0);
  expect(triggerBox.x + triggerBox.width).toBeLessThanOrEqual(375);
  await trigger.click();
  await expect(page.getByRole("group", { name: "More fill colors" }).getByRole("button", { name: "Set fill to Plum" })).toBeVisible();

  // The disclosure is the one thing on the bar allowed to leave the bar, so it is measured against
  // the window on BOTH axes and against its own trigger. `toBeVisible()` cannot stand in for any of
  // it: a popover the viewport has clipped away, or one opened at the far end of the bar from the
  // button that opened it, is still visible to the DOM. The widths are where the colour row wraps
  // so the trigger starts a row, which is when a popover hung to its left reaches the near edge;
  // the tall-and-narrow pairs are where a popover placed against the bar rather than the trigger
  // ends up above the top of the window; and the two short ones are where the bar scrolls its
  // groups, which is where a scroll port would clip the popover if the popover belonged to it.
  for (const { width, height, control } of [
    { width: 389, height: 780, control: "stroke" },
    { width: 400, height: 780, control: "stroke" },
    { width: 430, height: 780, control: "fill" },
    { width: 452, height: 780, control: "fill" },
    { width: 375, height: 720, control: "fill" },
    { width: 375, height: 667, control: "fill" },
    { width: 375, height: 667, control: "stroke" },
    { width: 640, height: 360, control: "fill" },
    { width: 640, height: 360, control: "stroke" },
    { width: 360, height: 600, control: "fill" },
    { width: 360, height: 600, control: "stroke" },
  ]) {
    await page.setViewportSize({ width, height });
    await rewindBar(bar);
    const where = `${control} popover at ${width}x${height}`;
    const disclose = page.getByRole("button", { name: `More ${control} colors` });
    await expect(disclose).toBeVisible();
    const opened = page.getByRole("group", { name: `More ${control} colors` });
    if (await opened.count() === 0) await disclose.click();
    // The panel eases in over 140ms, moving as it does, and a box read part-way is not its place.
    await opened.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
    const trigger = (await disclose.boundingBox())!;
    const popover = (await opened.boundingBox())!;
    expect(Math.round(popover.x), `${where}: left edge`).toBeGreaterThanOrEqual(0);
    expect(Math.round(popover.x + popover.width), `${where}: right edge`).toBeLessThanOrEqual(width);
    expect(Math.round(popover.y), `${where}: top edge`).toBeGreaterThanOrEqual(0);
    expect(Math.round(popover.y + popover.height), `${where}: bottom edge`).toBeLessThanOrEqual(height);
    // Attached to the button that opened it, not to the bar: the two share a right edge, and the
    // panel ends one gap above the button's top.
    expect(Math.round(popover.x + popover.width), `${where}: attached to its trigger`)
      .toBeCloseTo(Math.round(trigger.x + trigger.width), -1);
    expect(Math.round(popover.y + popover.height), `${where}: hung just above its trigger`)
      .toBeCloseTo(Math.round(trigger.y - 8), -1);
    // A box inside the window is not a panel anyone can use: a port that clips it leaves the box
    // where it was and paints none of it, so every chip is pressed where the panel puts it.
    const shown = await readDisclosure(opened);
    expect(shown.eyedropper, `${where}: the eyedropper reachable`).toBe(true);
    expect(shown.unreachable, `${where}: every chip reachable`).toEqual([]);
    await disclose.click();
  }
});

/** Picks a colour the palette does not carry, through the disclosure's own input. */
async function pickCustomColor(page: Page, label: string, hex: string) {
  const input = page.getByLabel(label);
  await input.focus();
  await input.evaluate((element, value) => {
    const picker = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(picker, value);
    picker.dispatchEvent(new Event("input", { bubbles: true }));
  }, hex);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await input.blur();
}

/** The six a phone can reach only through the disclosure's own input, in the order it takes them. */
const CUSTOM_COLORS = ["#123456", "#654321", "#abcdef", "#0f0f0f", "#112233", "#445566"];

/**
 * What the disclosure's own "there is more" mark is saying, and where it is drawn. Three things
 * can go wrong with a mark and each is measured: the edges it claims - nothing at all when the
 * grid is showing everything it holds - the chips it is drawn over, and whether the user can see
 * it. Never over a chip, because an overlay on the port's edge washes the single row a one-row
 * port is showing and a washed chip on a colour picker reads as a paler colour than it applies;
 * and never above the top bar, which covers the top of a panel that has grown past its room, so
 * a mark put up there is lost with it.
 */
const markPlacement = (popover: ReturnType<Page["locator"]>) =>
  popover.evaluate((panel) => {
    const marks = [...panel.querySelectorAll(".color-popover-more")];
    const boxes = marks.map((mark) => mark.getBoundingClientRect());
    const grid = panel.querySelector(".color-row") as HTMLElement;
    const port = grid.getBoundingClientRect();
    const ceiling = document.querySelector(".top-bar")!.getBoundingClientRect().bottom;
    const name = (chip: Element) => chip.getAttribute("aria-label") ?? chip.querySelector("input")?.getAttribute("aria-label") ?? chip.tagName;
    return {
      edges: marks.map((mark) => mark.getAttribute("data-edge")),
      // Each chip taken where it is painted rather than where it is laid out: a scrolled grid puts
      // whole rows outside its port, and a row that is not painted at all cannot be painted over.
      overdrawn: [...grid.children].filter((chip) => {
        const box = chip.getBoundingClientRect();
        const painted = {
          left: Math.max(box.left, port.left), right: Math.min(box.right, port.right),
          top: Math.max(box.top, port.top), bottom: Math.min(box.bottom, port.bottom),
        };
        return painted.left < painted.right && painted.top < painted.bottom && boxes.some((mark) =>
          mark.left < painted.right && mark.right > painted.left && mark.top < painted.bottom && mark.bottom > painted.top);
      }).map(name),
      covered: marks.filter((_, index) => boxes[index].top < ceiling).map((mark) => mark.getAttribute("data-edge")),
    };
  });

/** Puts the grid back where it opens, so what it is hiding is read from the top of its scroll. */
const rewind = (popover: ReturnType<Page["locator"]>) =>
  popover.evaluate((panel) => { (panel.querySelector(".color-row") as HTMLElement).scrollTop = 0; });

/**
 * What the disclosure is showing, measured rather than counted: its own box, the scroll port
 * against the grid held inside it, and whether a press at each chip's centre would land on that
 * chip once the grid has brought it into view. The top bar is what makes that last question
 * different from mere presence - a row grown up behind it is in the DOM and answers
 * `elementFromPoint` with the bar - and so is the popover's own surface, which a row the grid
 * spills rather than scrolls is painted outside of.
 */
async function readDisclosure(popover: ReturnType<Page["locator"]>) {
  return popover.evaluate((panel) => {
    const grid = panel.querySelector(".color-row") as HTMLElement;
    const surface = panel.getBoundingClientRect();
    const reachable = (chip: Element) => {
      chip.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = chip.getBoundingClientRect();
      const pressed = document.elementFromPoint(Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2));
      return box.top >= surface.top - 1 && box.bottom <= surface.bottom + 1 && !!pressed && chip.contains(pressed);
    };
    const name = (chip: Element) => chip.getAttribute("aria-label") ?? chip.querySelector("input")?.getAttribute("aria-label") ?? chip.tagName;
    const chips = [...grid.children];
    return {
      box: { left: Math.round(surface.left), right: Math.round(surface.right), top: Math.round(surface.top), bottom: Math.round(surface.bottom) },
      chips: chips.length,
      port: grid.clientHeight,
      content: grid.scrollHeight,
      unreachable: chips.filter((chip) => !reachable(chip)).map(name),
      eyedropper: reachable(grid.querySelector(".custom-color")!),
    };
  });
}

// Five 28px chips, the 8px gutter between two of them and the port's own 4px above and below:
// 36px buys a row, and every height below is stated in rows because that is what a user counts.
const ROW = 36;

// Three windows, because measuring the room rather than naming a row count is the fix, and they get
// different answers. On 375x667 the bar is held under the top bar and scrolls the last 30px of its
// groups; its palette button sits in the second row of chips with 79px above it, against the 58px
// the panel's heading, padding and its gap from the trigger want before a single chip and the 36px
// a row of chips then takes, so one row is genuinely all that fits and the grid scrolls inside it.
// On 390x844, a current phone, the whole grid stands above the trigger with nothing to scroll at
// all. No constant says both, which is why the disclosure measures. They run a context apart
// because recent colours outlive a reload, and six of them is where each one ends.
// 640x360 - any phone turned on its side - is the third, and the one this matrix could not speak for
// while the bar had no height budget: the bar grew to 234px, started at y=2, and put the palette
// button itself under the top bar with nothing to open from it. The bar now stands in the 168px it
// has and scrolls, so the button is on screen and the disclosure opens. Its room is the worst of
// the three - the button is in the bar's first row, 46px under the top bar - so it gets the one
// row, and its heading is behind the top bar. Every chip in that row still has to answer a press.
for (const { width, height, rows } of [
  { width: 375, height: 667, rows: { 0: 1, 1: 1, 6: 1 } },
  { width: 390, height: 844, rows: { 0: 1, 1: 2, 6: 3 } },
  { width: 640, height: 360, rows: { 0: 1, 1: 1, 6: 1 } },
] as const) {
  test(`fits the ${width}x${height} palette disclosure to the room genuinely above its trigger`, async ({ browserName, page }) => {
    test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
    await page.keyboard.press("r");
    await page.mouse.move(120, 150); await page.mouse.down(); await page.mouse.move(240, 240, { steps: 5 }); await page.mouse.up();
    await expect(page.getByRole("toolbar", { name: "Style inspector" })).toBeVisible();

    const disclose = page.getByRole("button", { name: "More fill colors" });
    const popover = page.getByRole("group", { name: "More fill colors" });
    await disclose.click();

    // On a phone the eyedropper is only reachable through this disclosure, so a recent colour can
    // only ever arrive this way - and the colour picked is also the fill the shape now carries, so
    // it takes a slot on the bar and leaves the disclosure. Six is the limit `updateRecentColors`
    // keeps, which makes five recents, five curated colours and the eyedropper - eleven chips over
    // three rows - the most this grid can ever hold, against the five a fresh board's holds.
    let picked = 0;
    for (const recents of [0, 1, 6] as const) {
      while (picked < recents) await pickCustomColor(page, "Custom fill color", CUSTOM_COLORS[picked++]);
      const where = `${width}x${height} with ${recents} recent colours`;
      const shown = await readDisclosure(popover);
      const trigger = (await disclose.boundingBox())!;

      expect(shown.chips, `${where}: chips in the grid`).toBe(recents === 0 ? 5 : recents + 5);
      expect(shown.port, `${where}: rows on show`).toBe(rows[recents] * ROW);
      expect(shown.content, `${where}: rows held`).toBe(Math.ceil(shown.chips / 5) * ROW);

      // Inside the window on both axes, and still hung off the button that opened it.
      expect(shown.box.top, `${where}: top edge`).toBeGreaterThanOrEqual(0);
      expect(shown.box.bottom, `${where}: bottom edge`).toBeLessThanOrEqual(height);
      expect(shown.box.left, `${where}: left edge`).toBeGreaterThanOrEqual(0);
      expect(shown.box.right, `${where}: right edge`).toBeLessThanOrEqual(width);
      expect(shown.box.right, `${where}: attached to its trigger`).toBeCloseTo(Math.round(trigger.x + trigger.width), -1);

      // The eyedropper first and on its own, because it is emitted last: it is the chip a grid that
      // cannot reach its far end costs before any other, and on a phone it is the only way to a
      // colour the palette does not carry. Then every chip, pressable where the grid puts it.
      expect(shown.eyedropper, `${where}: the eyedropper reachable`).toBe(true);
      expect(shown.unreachable, `${where}: every chip reachable`).toEqual([]);

      // And the panel says so when it is keeping chips back, and says nothing when it is not - a
      // port exactly one row tall with a hidden scrollbar is otherwise a palette with the
      // eyedropper missing from it.
      await rewind(popover);
      await expect.poll(() => markPlacement(popover), { message: `${where}: what the panel says it is hiding, and where it says it` })
        .toEqual({ edges: shown.content > shown.port ? ["below"] : [], overdrawn: [], covered: [] });
    }

    // Which way round it is hiding them, too: an edge still reading "more below" once the user has
    // scrolled to the end is the same lie the other way up.
    const scrolled = await popover.evaluate((panel) => {
      const grid = panel.querySelector(".color-row") as HTMLElement;
      grid.scrollTop = grid.scrollHeight;
      return grid.scrollTop > 0;
    });
    await expect.poll(() => markPlacement(popover), { message: `${width}x${height}: scrolled to the end` })
      .toEqual({ edges: scrolled ? ["above"] : [], overdrawn: [], covered: [] });

    // And one chip pressed for real from the far end of the grid, which is what a scrolled port has
    // to survive: Playwright brings it into view itself and refuses to click what is painted over.
    await popover.getByRole("button", { name: "Set fill to recent color #123456" }).click();
    await expect.poll(async () => Object.values(await readStoredElements(page)).at(0)?.fillColor).toBe("#123456");
  });
}

/** Where a control is against the port it scrolls in: inside it, or cut off by one of its edges. */
const insidePort = (control: ReturnType<Page["locator"]>) =>
  control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const port = element.closest(".inspector-controls")!.getBoundingClientRect();
    return box.top >= port.top - 1 && box.bottom <= port.bottom + 1;
  });

test.describe("the floating bar's own scroll", () => {
  // A finger is one of the three ways in, and the browser only takes touches from a context that
  // says it has a touch screen.
  test.use({ hasTouch: true });

  // The two windows the bar used to lose controls at. A height budget that only clipped would
  // pass every box measurement in the sweep above and leave the same controls out of reach, so
  // the scroll is driven here the three ways a person has of driving it.
  for (const { width, height } of [{ width: 640, height: 360 }, { width: 360, height: 600 }]) {
    test(`scrolls the ${width}x${height} bar by wheel, touch and keyboard`, async ({ browserName, page }) => {
      test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
      await page.keyboard.press("r");
      await page.mouse.move(120, 150); await page.mouse.down(); await page.mouse.move(240, 240, { steps: 5 }); await page.mouse.up();
      const bar = page.getByRole("toolbar", { name: "Style inspector" });
      await expect(bar).toBeVisible();
      const port = bar.locator(".inspector-controls");
      const scrolled = () => port.evaluate((element) => element.scrollTop);
      const where = `${width}x${height}`;

      expect(await rewindBar(bar), `${where}: groups the port is keeping back`).toBeGreaterThan(1);
      const last = page.getByRole("slider", { name: "Corner radius" });
      expect(await insidePort(last), `${where}: the last control starts out below the port`).toBe(false);

      // The wheel, over the bar. The canvas under it zooms and pans on a wheel of its own, so the
      // board must not have moved: a bar that passed the wheel through would do both at once.
      const frame = (await port.boundingBox())!;
      const selection = page.locator(".selection-frame");
      const drawn = await selection.boundingBox();
      await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
      await page.mouse.wheel(0, 40);
      await expect.poll(scrolled, { message: `${where}: scrolled by the wheel` }).toBeGreaterThan(0);
      expect(await selection.boundingBox(), `${where}: where the shape is drawn after a wheel on the bar`).toEqual(drawn);
      await rewindBar(bar);

      // A finger, dragged up the bar from its first row. Sent as real touch input rather than as
      // synthetic events, because only the browser's own gesture recognition scrolls a port.
      const start = (await bar.locator(".inspector-group legend").first().boundingBox())!;
      const touch = await page.context().newCDPSession(page);
      const finger = { x: Math.round(start.x + start.width / 2), y: Math.round(start.y + start.height / 2) };
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
      for (let step = 1; step <= 8; step += 1) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: finger.x, y: finger.y - step * 8 }] });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect.poll(scrolled, { message: `${where}: scrolled by a finger` }).toBeGreaterThan(0);
      // And a drag is not a press: the chips the finger travelled over applied nothing.
      await expect(bar, `${where}: the selection survives a drag over the bar`).toBeVisible();
      await rewindBar(bar);

      // The keyboard, from the first control. The arrow keys are the canvas's - they nudge the
      // shape that is selected - so the page keys are what scroll, and they take the port to both
      // of its ends.
      const first = page.getByRole("button", { name: "Remove fill" });
      await first.focus();
      await page.keyboard.press("PageDown");
      await expect.poll(scrolled, { message: `${where}: scrolled by Page Down` }).toBeGreaterThan(0);
      await expect.poll(() => barMarks(bar), { message: `${where}: the marks after Page Down` }).toMatchObject({ overdrawn: [], unseen: [] });
      await page.keyboard.press("PageUp");
      await expect.poll(scrolled, { message: `${where}: scrolled back by Page Up` }).toBe(0);

      // Focus alone has to be enough, because Tab is how a keyboard gets to a control at all: each
      // control the focus lands on is inside the port by the time it has the focus, all the way to
      // the last one, and all the way back.
      const controls = await port.locator("button, input").count();
      const visited: string[] = [];
      for (let stop = 1; stop < controls; stop += 1) {
        await page.keyboard.press("Tab");
        const focused = page.locator(":focus");
        visited.push(`${await focused.getAttribute("aria-label")}: ${await insidePort(focused) ? "in view" : "cut off"}`);
      }
      expect(visited.filter((stop) => !stop.endsWith("in view")), `${where}: controls Tab reached but did not bring into view`).toEqual([]);
      await expect(last, `${where}: Tab ends on the last control`).toBeFocused();
      expect(await scrolled(), `${where}: Tab scrolled the port to reach it`).toBeGreaterThan(0);
      await first.focus();
      expect(await insidePort(first), `${where}: focus brings the first control back`).toBe(true);

      // And a control brought into view is one that works: the slider at the far end of the port,
      // driven where the scroll left it.
      await last.focus();
      expect(await insidePort(last), `${where}: focus brings the last control into view`).toBe(true);
      await setRange(page, "Corner radius", 24);
      await expect.poll(async () => Object.values(await readStoredElements(page)).at(0)?.cornerRadius).toBe(24);
    });
  }
});

/** Where an open panel hangs from the button that opened it: the right edges they share, and the gap between them. */
async function panelHang(page: Page, control: "fill" | "stroke") {
  const trigger = (await page.getByRole("button", { name: `More ${control} colors` }).boundingBox())!;
  const panel = (await page.getByRole("group", { name: `More ${control} colors` }).boundingBox())!;
  return { right: Math.round(panel.x + panel.width - (trigger.x + trigger.width)), gap: Math.round(trigger.y - (panel.y + panel.height)), top: Math.round(panel.y) };
}

test("keeps an open palette on its trigger while the bar scrolls, or closes it", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
  await page.setViewportSize({ width: 360, height: 600 });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.keyboard.press("r");
  await page.mouse.move(120, 150); await page.mouse.down(); await page.mouse.move(240, 240, { steps: 5 }); await page.mouse.up();
  const bar = page.getByRole("toolbar", { name: "Style inspector" });
  await expect(bar).toBeVisible();
  const port = bar.locator(".inspector-controls");
  const scrollTo = (top: number) => port.evaluate((element, to) => { element.scrollTop = to; return element.scrollTop; }, top);
  expect(await rewindBar(bar)).toBeGreaterThan(1);

  // The panel is positioned against the bar so that the port cannot clip it, which also means the
  // port does not carry it: left alone it would stay where it opened while its trigger scrolled
  // away underneath. Both corners it hangs by are measured, before and after the scroll.
  const hang = (control: "fill" | "stroke") => panelHang(page, control);

  // The stroke trigger stays inside the port over the whole of its scroll, so its panel stays
  // open the whole way and is on its trigger at each end. The pointer is taken off the bar first:
  // a chip lifts a pixel under it, and the scroll is about to move a different one there.
  await page.getByRole("button", { name: "More stroke colors" }).click();
  await page.mouse.move(4, 300);
  const stroke = page.getByRole("group", { name: "More stroke colors" });
  await expect(stroke).toBeVisible();
  // Polled, here and below: the panel eases in over 140ms, and a box read part-way is not its place.
  await expect.poll(() => hang("stroke"), { message: "the stroke panel as it opens" }).toMatchObject({ right: 0, gap: 8 });
  expect(await scrollTo(20)).toBe(20);
  await expect.poll(() => hang("stroke"), { message: "the stroke panel after a short scroll" }).toMatchObject({ right: 0, gap: 8 });
  await port.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => hang("stroke"), { message: "the stroke panel at the end of the scroll" }).toMatchObject({ right: 0, gap: 8 });
  expect((await hang("stroke")).top, "the stroke panel still inside the window").toBeGreaterThanOrEqual(0);
  expect((await readDisclosure(stroke)).unreachable, "every stroke chip reachable where the scroll left the panel").toEqual([]);
  await page.getByRole("button", { name: "More stroke colors" }).click();
  await expect(stroke).toHaveCount(0);

  // The fill trigger is in the rows the scroll takes out of the port. Its panel follows for as
  // long as it has somewhere to be, and closes rather than hang off a button nobody can see or be
  // carried past the top of the window.
  await rewindBar(bar);
  await page.getByRole("button", { name: "More fill colors" }).click();
  await page.mouse.move(4, 300);
  const fill = page.getByRole("group", { name: "More fill colors" });
  await expect(fill).toBeVisible();
  expect(await scrollTo(20)).toBe(20);
  await expect.poll(() => hang("fill"), { message: "the fill panel after a short scroll" }).toMatchObject({ right: 0, gap: 8 });
  expect((await hang("fill")).top, "the fill panel still inside the window").toBeGreaterThanOrEqual(0);
  await port.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(fill, "the fill panel once its trigger has left the port").toHaveCount(0);
  // Closing it this way drops nothing else: the bar and the selection it belongs to are still here.
  await expect(bar).toBeVisible();
  await expect(page.getByRole("button", { name: "More fill colors" })).toHaveAttribute("aria-expanded", "false");

  // And opened from a trigger the scroll has left at the top of the port, where a panel hung
  // above it would start past the top of the window: the port gives the scroll back first, so the
  // panel opens inside the window and on its trigger.
  expect(await scrollTo(60)).toBe(60);
  const raised = (await page.getByRole("button", { name: "More fill colors" }).boundingBox())!;
  const shown = (await port.boundingBox())!;
  expect(raised.y, "the fill trigger is inside the port, at its top").toBeGreaterThanOrEqual(shown.y);
  expect(raised.y, "and too near the top of the window for the panel above it").toBeLessThan(96);
  await page.getByRole("button", { name: "More fill colors" }).click();
  await page.mouse.move(4, 300);
  await expect(fill).toBeVisible();
  await expect.poll(() => hang("fill"), { message: "the fill panel opened from a raised trigger" }).toMatchObject({ right: 0, gap: 8 });
  expect((await hang("fill")).top, "the fill panel opened inside the window").toBeGreaterThanOrEqual(0);
  expect(await port.evaluate((element) => element.scrollTop), "the scroll the port gave back").toBeLessThan(60);
  expect((await readDisclosure(fill)).unreachable, "every fill chip reachable").toEqual([]);
});

// The panel goes where its trigger goes, and the trigger is still inside the port when the one row
// of chips above it has gone behind the top bar: on screen as far as the DOM can tell, and
// answering a press with the top bar. So a scroll with the panel open is taken two pixels at a
// time, and at every stop the panel has either closed or still has every chip where a press
// reaches it. 360x600 is where the fill trigger has the most scroll above it; on 640x360 it is in
// the bar's first row, 46px under the top bar, and its chips are eight pixels from going. Closing
// this way is not a press somewhere else, so it may not cost the keyboard its place: focus left on
// the trigger stays there, focus that was on a chip goes back to it, and the scroll that closed
// the panel goes on.
for (const { width, height } of [{ width: 360, height: 600 }, { width: 640, height: 360 }]) {
  test(`closes an open ${width}x${height} palette before the bar's scroll takes its chips behind the top bar`, async ({ browserName, page }) => {
    test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
    await page.keyboard.press("r");
    await page.mouse.move(120, 150); await page.mouse.down(); await page.mouse.move(240, 240, { steps: 5 }); await page.mouse.up();
    const bar = page.getByRole("toolbar", { name: "Style inspector" });
    await expect(bar).toBeVisible();
    const port = bar.locator(".inspector-controls");
    const disclose = page.getByRole("button", { name: "More fill colors" });
    const fill = page.getByRole("group", { name: "More fill colors" });
    const end = await rewindBar(bar);
    expect(end, "groups the port is keeping back").toBeGreaterThan(1);
    // Closed, or open and on its trigger. "moving" is a scroll the panel has not caught up with yet.
    const panel = () => page.evaluate(() => {
      const opened = document.querySelector('[role="group"][aria-label="More fill colors"]');
      if (!opened) return "closed";
      const held = document.querySelector('button[aria-label="More fill colors"]')!.getBoundingClientRect();
      return Math.round(held.top - opened.getBoundingClientRect().bottom) === 8 ? "open" : "moving";
    });

    for (const focus of ["trigger", "chip"] as const) {
      const where = `focus on the ${focus}`;
      await rewindBar(bar);
      await disclose.click();
      await page.mouse.move(4, height / 2);
      await expect(fill, where).toBeVisible();
      // The panel eases in over 140ms, moving as it does, and a box read part-way is not its place.
      await fill.evaluate((opened) => Promise.all(opened.getAnimations().map((animation) => animation.finished)));
      if (focus === "chip") await fill.getByRole("button").first().evaluate((chip) => (chip as HTMLElement).focus({ preventScroll: true }));
      else await expect(disclose, `${where}: where a press on it leaves the focus`).toBeFocused();

      let closedAt = 0;
      for (let top = 2; top <= end && closedAt === 0; top += 2) {
        await port.evaluate((element, to) => { element.scrollTop = to; }, top);
        await expect.poll(panel, { message: `${where}: the panel after ${top}px of scroll` }).not.toBe("moving");
        if (await fill.count() === 0) closedAt = top;
        else expect((await readDisclosure(fill)).unreachable, `${where}: chips a press cannot reach, the panel open after ${top}px of scroll`).toEqual([]);
      }
      expect(closedAt, `${where}: the scroll at which the panel closed`).toBeGreaterThan(0);
      // Closed for its chips and not for its trigger, which is still in the port.
      expect(await disclose.evaluate((button) => {
        const box = button.getBoundingClientRect(), shown = button.closest(".inspector-controls")!.getBoundingClientRect();
        return box.bottom > shown.top && box.top < shown.bottom;
      }), `${where}: the trigger still in the port when the panel closed`).toBe(true);
      await expect(disclose, `${where}: the trigger says the panel is closed`).toHaveAttribute("aria-expanded", "false");
      await expect(disclose, `${where}: the focus once the panel has closed`).toBeFocused();
      expect(await port.evaluate((element) => element.scrollTop), `${where}: the scroll is where it had got to`).toBe(closedAt);
      expect(await port.evaluate((element, to) => { element.scrollTop = to; return element.scrollTop; }, closedAt + 2), `${where}: and it goes on`).toBe(closedAt + 2);
      // Closing it this way drops nothing else: the bar and the selection it belongs to are still here.
      await expect(bar).toBeVisible();
    }
  });
}

// A phone on its side with the browser's own chrome showing. The port is one row tall there, and the
// room the stroke panel would like above its trigger is more than the port has below it, so the
// scroll handed back on open must stop while the trigger is still in the port.
for (const { width, height } of [{ width: 640, height: 280 }, { width: 640, height: 305 }]) {
  test(`opens the stroke palette from a scrolled ${width}x${height} bar and keeps it open`, async ({ browserName, page }) => {
    test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
    await page.keyboard.press("r");
    await page.mouse.move(120, 150); await page.mouse.down(); await page.mouse.move(240, 240, { steps: 5 }); await page.mouse.up();
    const bar = page.getByRole("toolbar", { name: "Style inspector" });
    await expect(bar).toBeVisible();
    await page.setViewportSize({ width, height });
    expect(await rewindBar(bar)).toBeGreaterThan(1);

    const disclose = page.getByRole("button", { name: "More stroke colors" });
    const popover = page.getByRole("group", { name: "More stroke colors" });
    const frame = (await bar.locator(".inspector-controls").boundingBox())!;
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    const below = (await disclose.boundingBox())!.y + 28 - (frame.y + frame.height);
    expect(below, "the stroke trigger starts out below the port").toBeGreaterThan(0);
    await page.mouse.wheel(0, Math.ceil(below) + 20);
    await expect.poll(() => insidePort(disclose), { message: "the stroke trigger wheeled into view" }).toBe(true);

    for (const way of ["pointer", "keyboard"]) {
      if (way === "pointer") await disclose.click();
      else { await disclose.focus(); await page.keyboard.press("Enter"); }
      await page.mouse.move(4, height / 2);
      // Long enough for the scroll the open handed back to have been heard, which is what closed it.
      await page.waitForTimeout(300);
      await expect(popover, `opened by ${way}`).toBeVisible();
      expect(await insidePort(disclose), `opened by ${way}: the trigger wholly inside the port`).toBe(true);
      expect(await panelHang(page, "stroke"), `opened by ${way}: on its trigger`).toMatchObject({ right: 0, gap: 8 });
      expect((await readDisclosure(popover)).unreachable, `opened by ${way}: every chip reachable`).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(popover, `opened by ${way}: closed by Escape`).toHaveCount(0);
    }
  });
}

test("scrolls the palette inside the room a wide but short window leaves it", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "One engine is enough for a height budget.");
  await page.setViewportSize({ width: 800, height: 280 });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.keyboard.press("r");
  await page.mouse.move(120, 90); await page.mouse.down(); await page.mouse.move(240, 180, { steps: 5 }); await page.mouse.up();
  await expect(page.getByRole("toolbar", { name: "Style inspector" })).toBeVisible();
  await page.getByRole("button", { name: "More fill colors" }).click();
  const popover = page.getByRole("group", { name: "More fill colors" });
  for (const color of CUSTOM_COLORS) await pickCustomColor(page, "Custom fill color", color);

  const shown = await readDisclosure(popover);
  expect(shown.chips, "five recents, five curated and the eyedropper").toBe(11);
  expect(shown.unreachable, "every chip reachable").toEqual([]);
  await rewind(popover);
  await expect.poll(() => markPlacement(popover)).toEqual({ edges: ["below"], overdrawn: [], covered: [] });
  await popover.getByRole("button", { name: "Set fill to recent color #123456" }).click();
  await expect.poll(async () => Object.values(await readStoredElements(page)).at(0)?.fillColor).toBe("#123456");
});

test("keeps an open palette on its trigger when the selection reflows the bar", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "One engine is enough for a layout budget.");
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.keyboard.press("r");
  await page.mouse.move(150, 180); await page.mouse.down(); await page.mouse.move(280, 260, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press("e");
  await page.mouse.move(480, 180); await page.mouse.down(); await page.mouse.move(610, 260, { steps: 5 }); await page.mouse.up();
  const canvas = page.getByRole("main", { name: "Draftspace infinite canvas" });
  const bar = page.getByRole("toolbar", { name: "Style inspector" });

  // Sideways at 1440, where the group that arrives joins the one row there is, and upward at 800,
  // where it wraps onto a row of its own beneath the stroke trigger.
  for (const { width, control } of [{ width: 1440, control: "fill" }, { width: 800, control: "stroke" }] as const) {
    await page.setViewportSize({ width, height: 800 });
    // The canvas eases to its new width, and a press sent before it gets there lands beside it.
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(width);
    await page.keyboard.press("Escape");
    await page.mouse.click(545, 220);
    await expect(bar.getByText("Ellipse", { exact: true })).toBeVisible();
    const disclose = page.getByRole("button", { name: `More ${control} colors` });
    await disclose.click();
    await page.mouse.move(4, 400);
    await expect.poll(() => panelHang(page, control), { message: `${control} at ${width}: as it opens` }).toMatchObject({ right: 0, gap: 8 });
    const offset = async () => { const frame = (await bar.boundingBox())!, held = (await disclose.boundingBox())!; return { x: frame.x + frame.width - held.x, y: frame.y + frame.height - held.y }; };
    const before = await offset();

    await page.keyboard.press("Control+a");
    await expect(bar.getByText("2 mixed shapes", { exact: true })).toBeVisible();
    const after = await offset();
    expect(Math.hypot(after.x - before.x, after.y - before.y), `${control} at ${width}: how far the reflow moved the trigger on the bar`).toBeGreaterThan(20);
    await expect.poll(() => panelHang(page, control), { message: `${control} at ${width}: after the reflow` }).toMatchObject({ right: 0, gap: 8 });
    await disclose.click();
  }
});

test("handles mixed selections, rectangle-only corners, and recent custom colors", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "Detailed mixed-selection coverage runs in Chromium.");
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.keyboard.press("r");
  await page.mouse.move(180, 180); await page.mouse.down(); await page.mouse.move(340, 280); await page.mouse.up();
  await page.keyboard.press("e");
  await page.mouse.move(430, 180); await page.mouse.down(); await page.mouse.move(590, 280); await page.mouse.up();

  await openPalette(page, browserName, "fill");
  await pickCustomColor(page, "Custom fill color", "#123456");
  await page.keyboard.down("Shift"); await page.mouse.click(250, 230); await page.keyboard.up("Shift");
  await expect(page.getByText("2 mixed shapes")).toBeVisible();
  await expect(page.getByText("Mixed").first()).toBeVisible();
  await page.getByRole("button", { name: "Set stroke width to 8" }).click();
  await setRange(page, "Corner radius", 42);
  await expect(page.getByText("Rectangles only")).toBeVisible();
  await expect(page.getByRole("button", { name: "Set fill to recent color #123456" })).toBeVisible();

  await expect.poll(async () => {
    const elements = Object.values(await readStoredElements(page));
    return {
      strokeWidths: elements.map((element) => element.strokeWidth),
      rectangleCornerRadius: elements.find((element) => element.type === "rectangle")?.cornerRadius,
      ellipseHasCornerRadius: Object.hasOwn(elements.find((element) => element.type === "ellipse") ?? {}, "cornerRadius"),
    };
  }).toEqual({ strokeWidths: [8, 8], rectangleCornerRadius: 42, ellipseHasCornerRadius: false });
  expect(await page.evaluate(() => {
    const preference = JSON.parse(localStorage.getItem("draftspace:inspector-preferences")!);
    return { recentColors: preference.recentColors, boardPreferenceLeak: Object.values(preference).some((value) => value === "draftspace/board") };
  })).toEqual({ recentColors: ["#123456"], boardPreferenceLeak: false });
});

async function readStoredConnectors(page: Page) {
  const board = await readStoredBoard(page);
  return board.connectorIds.map((connectorId) => board.connectors[connectorId]);
}

test("styles and names a selected connector", async ({ browserName, page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();

  for (const left of [220, 560]) {
    await page.keyboard.press("r");
    await page.mouse.move(left, 200); await page.mouse.down(); await page.mouse.move(left + 140, 300, { steps: 5 }); await page.mouse.up();
  }
  await page.keyboard.press("c");
  await page.mouse.move(360, 250); await page.mouse.down(); await page.mouse.move(630, 250, { steps: 10 }); await page.mouse.up();
  await expect.poll(async () => (await readStoredConnectors(page)).length).toBe(1);

  // Taking the edge scopes the inspector to what an edge has: no fill, no text block, no box.
  await page.keyboard.press("v");
  await page.mouse.click(460, 250);
  await expect(page.locator(".connector-selection")).toHaveCount(1);
  const inspector = page.getByRole("toolbar", { name: "Style inspector" });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByText("Connector", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Set fill to Blue" })).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Opacity" })).toHaveCount(0);

  await openPalette(page, browserName, "stroke");
  await pressButton(page, browserName, "Set stroke to Teal");
  await pressButton(page, browserName, "Set connector width to 4");
  await pressButton(page, browserName, "Set connector kind to async");
  await expect.poll(async () => (await readStoredConnectors(page))[0]).toMatchObject({ strokeColor: "#3f7f78", strokeWidth: 4, kind: "async" });

  // An edge has no box to put a caret in, so it is named where the rest of its style is set.
  const label = page.getByRole("textbox", { name: "Connector label" });
  await label.fill("publishes");
  await label.press("Enter");
  await expect.poll(async () => (await readStoredConnectors(page))[0].label).toBe("publishes");
  await page.mouse.move(800, 480);
  await page.screenshot({ path: testInfo.outputPath("connector-style.png") });

  // Naming is its own entry, so one undo takes the name back and leaves the styling standing.
  await pressButton(page, browserName, "Undo");
  await expect.poll(async () => (await readStoredConnectors(page))[0]).toMatchObject({ label: null, kind: "async", strokeWidth: 4 });

  await page.reload();
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.mouse.click(460, 250);
  await expect(page.getByRole("button", { name: "Set connector kind to async" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Set connector width to 4" })).toHaveAttribute("aria-pressed", "true");
});

test("gives a docked edge's name the whole column", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "Detailed responsive layout coverage runs in Chromium.");
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  for (const left of [220, 560]) {
    await page.keyboard.press("r");
    await page.mouse.move(left, 200); await page.mouse.down(); await page.mouse.move(left + 140, 300, { steps: 5 }); await page.mouse.up();
  }
  await page.keyboard.press("c");
  await page.mouse.move(360, 250); await page.mouse.down(); await page.mouse.move(630, 250, { steps: 10 }); await page.mouse.up();
  await expect.poll(async () => (await readStoredConnectors(page)).length).toBe(1);
  await page.keyboard.press("v");
  await page.mouse.click(460, 250);

  await page.getByRole("button", { name: "Inspector layout" }).click();
  await page.getByRole("menuitemradio", { name: /Right sidebar/ }).click();
  const docked = page.getByRole("complementary", { name: "Style inspector" });
  await expect(docked).toBeVisible();

  // The width the floating bar holds this field to is a concession to a bar 359px wide on a phone,
  // and it must not follow the field into a panel that has room. Measured against the colour row
  // beside it rather than a number, so a scrollbar or a padding change moves both together.
  const column = (await docked.locator(".color-row").first().boundingBox())!;
  const named = (await docked.getByRole("textbox", { name: "Connector label" }).boundingBox())!;
  expect(Math.round(named.width)).toBe(Math.round(column.width));
});

/**
 * How much of the edge's own ink the canvas put down in a small window at one end
 * of the route, in device pixels. A head is drawn as a triangle back from the
 * anchor, so the window fills in when that end carries one and holds only the
 * line's own width when it does not - which is what proves the head was drawn
 * rather than only stored.
 */
async function inkNear(page: Page, x: number, y: number, towards: -1 | 1) {
  return page.getByTestId("scene-canvas").evaluate((canvas: HTMLCanvasElement, at) => {
    const context = canvas.getContext("2d");
    if (!context) return 0;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    // The window runs back along the route from the anchor, which is whichever way the edge leaves that end.
    const left = Math.round((at.x + (at.towards < 0 ? -12 : 0) - rect.left) * scaleX);
    const top = Math.round((at.y - 20 - rect.top) * scaleY);
    const { data } = context.getImageData(left, top, Math.round(12 * scaleX), Math.round(40 * scaleY));
    let inky = 0;
    // The edge's default ink (#b85f3f), matched loosely enough to survive antialiasing but not to
    // catch the paper the board sits on, which the canvas no longer paints at all.
    for (let index = 0; index < data.length; index += 4) {
      if (Math.abs(data[index] - 184) < 45 && Math.abs(data[index + 1] - 95) < 55 && Math.abs(data[index + 2] - 63) < 55) inky += 1;
    }
    return inky;
  }, { x, y, towards });
}

test("points an edge at one end, the other, or both", async ({ browserName, page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();

  // Two boxes side by side, so the edge between them is one horizontal run and each end is a clean window.
  for (const left of [200, 560]) {
    await page.keyboard.press("r");
    await page.mouse.move(left, 200); await page.mouse.down(); await page.mouse.move(left + 140, 300, { steps: 5 }); await page.mouse.up();
  }
  await page.keyboard.press("c");
  await page.mouse.move(270, 250); await page.mouse.down(); await page.mouse.move(630, 250, { steps: 10 }); await page.mouse.up();
  await expect.poll(async () => (await readStoredConnectors(page)).length).toBe(1);
  const source = { x: 340, y: 250 };
  const target = { x: 560, y: 250 };

  await page.keyboard.press("v");
  await page.mouse.click(450, 250);
  await expect(page.locator(".connector-selection")).toHaveCount(1);
  // An edge points at what it was dragged to until it is told otherwise.
  await expect(page.getByRole("button", { name: "Set connector arrows to a head at the target" })).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(900, 480);
  const pointing = { atTarget: await inkNear(page, target.x, target.y, -1), atSource: await inkNear(page, source.x, source.y, 1) };

  await pressButton(page, browserName, "Set connector arrows to no heads");
  await expect.poll(async () => (await readStoredConnectors(page))[0].arrows).toBe("none");
  await page.mouse.move(900, 480);
  const bare = { atTarget: await inkNear(page, target.x, target.y, -1), atSource: await inkNear(page, source.x, source.y, 1) };
  // Taking the head away leaves only the line's own width at that end, and never touches the other one.
  expect(pointing.atTarget).toBeGreaterThan(bare.atTarget * 1.4);
  expect(pointing.atSource).toBeLessThan(bare.atSource * 1.4);

  await pressButton(page, browserName, "Set connector arrows to a head at the source");
  await expect.poll(async () => (await readStoredConnectors(page))[0].arrows).toBe("start");
  await page.mouse.move(900, 480);
  const backwards = { atTarget: await inkNear(page, target.x, target.y, -1), atSource: await inkNear(page, source.x, source.y, 1) };
  // A head belongs to an end of the binding, so the source end is where it goes however the boxes are placed.
  expect(backwards.atSource).toBeGreaterThan(bare.atSource * 1.4);
  expect(backwards.atTarget).toBeLessThan(bare.atTarget * 1.4);

  await pressButton(page, browserName, "Set connector arrows to heads at both ends");
  await expect.poll(async () => (await readStoredConnectors(page))[0].arrows).toBe("both");
  await page.mouse.move(900, 480);
  const both = { atTarget: await inkNear(page, target.x, target.y, -1), atSource: await inkNear(page, source.x, source.y, 1) };
  expect(both.atTarget).toBeGreaterThan(bare.atTarget * 1.4);
  expect(both.atSource).toBeGreaterThan(bare.atSource * 1.4);
  await page.screenshot({ path: testInfo.outputPath("connector-arrows.png") });

  // Choosing which ends carry a head is one history entry, like every other edge style.
  await pressButton(page, browserName, "Undo");
  await expect.poll(async () => (await readStoredConnectors(page))[0].arrows).toBe("start");
  await pressButton(page, browserName, "Redo");
  await expect.poll(async () => (await readStoredConnectors(page))[0].arrows).toBe("both");

  await page.reload();
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.mouse.click(450, 250);
  await expect(page.getByRole("button", { name: "Set connector arrows to heads at both ends" })).toHaveAttribute("aria-pressed", "true");
});
