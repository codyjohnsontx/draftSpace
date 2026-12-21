import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSwitcher } from "@/components/app-shell/board-switcher";
import { createBoard } from "@/core/board/factory";
import type { BoardSummary } from "@/core/board/types";
import { useBoardStore } from "@/stores/board-store";
import { usePersistenceStore } from "@/stores/persistence-store";
import type { OpenBoardOutcome, PersistenceController } from "@/hooks/use-board-persistence";

const controller = (outcome: OpenBoardOutcome = "opened"): PersistenceController => ({ retrySave: vi.fn(), retryStorage: vi.fn(), startNewBoard: vi.fn(), openBoard: vi.fn().mockResolvedValue(outcome), downloadRecovery: vi.fn(), downloadCurrentBackup: vi.fn() });

const open = createBoard("Payments architecture");
const summary = (id: string, name: string, elementCount = 0): BoardSummary => ({ id, name, createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-02T10:00:00.000Z", elementCount });
const other = summary("recovered", "Recovered copy", 4);

beforeEach(() => {
  useBoardStore.getState().setBoard(open);
  usePersistenceStore.setState({ boardAccess: "owner", boards: [summary(open.id, open.name), other] });
});

describe("board switcher", () => {
  it("stays hidden until a second board exists", () => {
    usePersistenceStore.setState({ boards: [summary(open.id, open.name)] });
    const { rerender } = render(<BoardSwitcher controller={controller()} />);
    expect(screen.queryByRole("button", { name: "Open a board" })).not.toBeInTheDocument();
    usePersistenceStore.setState({ boards: [summary(open.id, open.name), other] });
    rerender(<BoardSwitcher controller={controller()} />);
    expect(screen.getByRole("button", { name: "Open a board" })).toBeVisible();
  });

  it("names every stored board and marks the open one", () => {
    render(<BoardSwitcher controller={controller()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    expect(screen.getByRole("menu", { name: "Boards in this browser" })).toBeVisible();
    expect(screen.getByRole("menuitemradio", { name: /Payments architecture/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("4 elements");
  });

  it("names the open board as it is now, not as the list last read it", () => {
    render(<BoardSwitcher controller={controller()} />);
    act(() => useBoardStore.getState().updateBoard({ name: "Billing architecture" }, "Rename board"));
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    expect(screen.getByRole("menuitemradio", { name: /Billing architecture/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("menuitemradio", { name: /Payments architecture/ })).not.toBeInTheDocument();
  });

  it("names the open board as storage last had it in a read-only tab", () => {
    usePersistenceStore.setState({ boardAccess: "read-only", boards: [{ ...summary(open.id, "Billing architecture", 3), updatedAt: "2027-03-04T10:00:00.000Z" }, other] });
    render(<BoardSwitcher controller={controller()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    const row = screen.getByRole("menuitemradio", { name: /Billing architecture/ });
    expect(row).toHaveAttribute("aria-checked", "true");
    expect(row).toHaveTextContent("3 elements");
    expect(row).toHaveTextContent(new Date("2027-03-04T10:00:00.000Z").toLocaleString(undefined, { month: "short", day: "numeric" }));
    expect(screen.queryByRole("menuitemradio", { name: /Payments architecture/ })).not.toBeInTheDocument();
  });

  it("opens the board that is picked and closes the menu", async () => {
    const actions = controller(); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    expect(actions.openBoard).toHaveBeenCalledExactlyOnceWith("recovered");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Boards in this browser" })).not.toBeInTheDocument());
  });

  it("says so on the row rather than closing on a click that opened nothing", async () => {
    const actions = controller("unreadable"); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("can no longer be opened"));
    expect(screen.getByRole("menu", { name: "Boards in this browser" })).toBeVisible();
    expect(screen.getByRole("menuitemradio", { name: /Payments architecture/ })).toHaveAttribute("aria-checked", "true");
  });

  it("speaks the refusal from a live region that was already there to speak from", async () => {
    const actions = controller("unreadable"); render(<BoardSwitcher controller={actions} />);
    // There and empty before the menu is ever opened: a region that arrives carrying its text
    // announces nothing, so it must predate the refusal it has to speak.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This board can no longer be opened from this browser."));
    // Reachable by role means reachable to a reader: it is hidden by clip, not taken out of the tree.
    expect(screen.getByRole("status")).toHaveClass("sr-only");
    // Reopening empties it, so the next refusal is a change the reader hears rather than a repeat.
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This board can no longer be opened from this browser."));
  });

  it("keeps no refusal in the live region once the menu is dismissed", async () => {
    const actions = controller("unreadable"); render(<BoardSwitcher controller={actions} />);
    const trigger = screen.getByRole("button", { name: "Open a board" });
    const refuse = async () => {
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("This board can no longer be opened from this browser."));
    };

    await refuse();
    fireEvent.keyDown(screen.getByRole("menu", { name: "Boards in this browser" }), { key: "Escape" });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await refuse();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu", { name: "Boards in this browser" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await refuse();
    fireEvent.click(trigger);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("names the open board as the reason when its work could not be saved", async () => {
    const actions = controller("unsaved-work"); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("could not save the open board"));
    expect(screen.getByRole("menu", { name: "Boards in this browser" })).toBeVisible();
    expect(screen.getByRole("menuitemradio", { name: /Payments architecture/ })).toHaveAttribute("aria-checked", "true");
  });

  it("names the way back when the open board is not being saved at all", async () => {
    // Nothing tried and failed here, so "could not save" would describe an attempt this tab never
    // made. The row has to name the control that gets storage back before the switch can go.
    const actions = controller("not-saving"); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("not saving the open board"));
    expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("Retry storage first");
    expect(screen.getByRole("menu", { name: "Boards in this browser" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Retry storage first");
  });

  it("says both halves when the open board was let go and the picked one could not be claimed", async () => {
    // The user is left looking at the board they had, so the click looks ignored, and that board
    // quietly stopped being saved on the way. Neither half is visible from the board on screen.
    const actions = controller("handover-failed"); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("could not open this board"));
    expect(screen.getByRole("menuitemradio", { name: /Recovered copy/ })).toHaveTextContent("no longer being saved");
    expect(screen.getByRole("menu", { name: "Boards in this browser" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("no longer being saved");
  });

  it("ignores a second pick while a board is still opening", async () => {
    const actions = controller();
    let release: (outcome: OpenBoardOutcome) => void = () => {};
    actions.openBoard = vi.fn().mockReturnValue(new Promise<OpenBoardOutcome>((resolve) => { release = resolve; }));
    usePersistenceStore.setState({ boards: [summary(open.id, open.name), other, summary("third", "Third board")] });
    render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Recovered copy/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Third board/ }));
    expect(actions.openBoard).toHaveBeenCalledExactlyOnceWith("recovered");
    release("opened");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Boards in this browser" })).not.toBeInTheDocument());
  });

  it("does not reopen the board that is already showing", () => {
    const actions = controller(); render(<BoardSwitcher controller={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Payments architecture/ }));
    expect(actions.openBoard).not.toHaveBeenCalled();
  });

  it("closes with Escape and restores focus to the trigger", () => {
    render(<BoardSwitcher controller={controller()} />);
    const trigger = screen.getByRole("button", { name: "Open a board" });
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("menu", { name: "Boards in this browser" }), { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Boards in this browser" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("falls back to a readable name for an unnamed board", () => {
    usePersistenceStore.setState({ boards: [summary(open.id, open.name), summary("blank", "   ")] });
    render(<BoardSwitcher controller={controller()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a board" }));
    expect(screen.getByRole("menuitemradio", { name: /Untitled board/ })).toBeVisible();
  });
});
