import { expect, test, type Page } from "@playwright/test";

async function drawShape(page: Page, tool: "Rectangle" | "Ellipse", offset: number) {
  await page.getByRole("button", { name: tool }).click();
  const canvas = page.getByRole("main", { name: "Draftspace infinite canvas" });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas bounds were unavailable");
  await page.mouse.move(box.x + 260 + offset, box.y + 220 + offset);
  await page.mouse.down();
  await page.mouse.move(box.x + 390 + offset, box.y + 310 + offset);
  await page.mouse.up();
}

test("hosts an approved room with live edits, presence, roles, and personal undo", async ({ browser, browserName }) => {
  const hostContext = await browser.newContext(); const guestContext = await browser.newContext();
  const host = await hostContext.newPage(); const guest = await guestContext.newPage();
  await host.goto("/");
  await expect(host.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await host.getByRole("button", { name: "Share board" }).click();
  await host.getByRole("textbox", { name: "Your display name" }).fill("Host");
  await host.getByRole("button", { name: "Start live room" }).click();
  const code = (await host.locator(".invite-code-block strong").textContent())?.trim();
  expect(code).toMatch(/^[0-9A-Z]{10}$/);

  await guest.goto(`/join/${code}`);
  await guest.getByRole("textbox", { name: "Your display name" }).fill("Guest");
  await guest.getByRole("button", { name: "Request to join" }).click();
  await expect(guest.getByRole("heading", { name: "Waiting for the host" })).toBeVisible();
  await host.getByRole("button", { name: "Admit as editor" }).click();
  await expect(guest.getByText("Live · Editing")).toBeVisible();

  await host.getByRole("button", { name: "Close share dialog" }).click();
  await drawShape(host, "Ellipse", 0);
  await expect(guest.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "1");
  await drawShape(guest, "Rectangle", 40);
  await expect(host.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "2");

  await guest.getByRole("main", { name: "Draftspace infinite canvas" }).hover({ position: { x: 500, y: 360 } });
  await expect(host.locator(".remote-cursor-label", { hasText: "Guest" })).toBeVisible();
  await guest.getByRole("button", { name: "Undo" }).click();
  await expect(host.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "1");
  await expect(guest.getByRole("main", { name: "Draftspace infinite canvas" })).toHaveAttribute("data-element-count", "1");

  if (browserName === "chromium") {
    await host.goto("about:blank");
    await expect(guest.getByText("Host connection lost.")).toBeVisible();
    await expect(guest.getByRole("button", { name: "Rectangle" })).toBeDisabled();
    await host.goto("/");
    await expect(host.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
    await expect(guest.getByText("Live · Editing")).toBeVisible({ timeout: 10_000 });
    await expect(guest.getByText("Host connection lost.")).toBeHidden();
  }

  await host.getByRole("button", { name: "Share board" }).click();
  await host.getByRole("combobox", { name: "Role for Guest" }).selectOption("viewer");
  await expect(guest.getByText("Live · Viewing")).toBeVisible();
  await expect(guest.getByRole("button", { name: "Rectangle" })).toBeDisabled();

  await host.getByRole("button", { name: "End room" }).click();
  await expect(guest.getByRole("heading", { name: "This room has ended" })).toBeVisible();
  await hostContext.close(); await guestContext.close();
});

/**
 * The other tab on the same board saves nothing, so a room hosted from it would take its guests'
 * edits, show them, and drop every one when the room closed. It is not offered the room, and says
 * why alongside the rest of its read-only state. The refusal itself belongs to `startHost`, which
 * is reachable without this control: see tests/unit/collaboration-host-ownership.test.ts.
 */
test("a tab another tab is editing is not offered a live room", async ({ context }) => {
  const owner = await context.newPage();
  await owner.goto("/");
  await expect(owner.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await expect(owner.getByRole("button", { name: "Share board" })).toBeEnabled();

  const reader = await context.newPage();
  await reader.goto("/");
  await expect(reader.locator(".save-status")).toHaveText("View only");

  const share = reader.getByRole("button", { name: "Share board" });
  await expect(share).toBeDisabled();
  await expect(share).toHaveAccessibleDescription("Only the tab editing this board can share it");

  // The copy has to fit the shared tooltip box. `.app-tooltip` caps its width, so a description
  // longer than its neighbours used to spill straight out of the panel rather than wrap.
  const spill = await share.locator("xpath=..").locator(".app-tooltip").evaluate((tip) => tip.scrollWidth - tip.clientWidth);
  expect(spill).toBeLessThanOrEqual(1);

  // Closing the owning tab hands this one the board, and with it the room it was refused.
  await owner.close();
  await expect(reader.locator(".save-status")).toHaveText("Saved locally");
  await expect(share).toBeEnabled();
});

/**
 * The dialog's backdrop is `position: fixed; inset: 0`, and that only means the window while no
 * ancestor is a containing block for fixed descendants. The top bar is one twice over - it has a
 * backdrop filter and it is a size container - so a dialog rendered inside it got a backdrop the
 * size of the bar: 1408x104 in a 1440x900 window, dimming a strip across the top and nothing else.
 * Only a real layout engine can say which box the backdrop was laid out against, so this measures.
 */
test("the share dialog's backdrop covers the window, not the top bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Draftspace infinite canvas" })).toBeVisible();
  await page.getByRole("button", { name: "Share board" }).click();
  await expect(page.getByRole("dialog", { name: "Share this board" })).toBeVisible();

  const backdrop = await page.locator(".collaboration-backdrop").evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  });
  expect(backdrop).toEqual({ left: 0, top: 0, width: 1440, height: 900 });

  // Still a modal after the move: Escape closes it and focus goes back to the control it came from.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Share this board" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Share board" })).toBeFocused();
});
