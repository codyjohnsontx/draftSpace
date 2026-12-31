"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Ban, Palette, Pipette } from "lucide-react";
import { CURATED_COLORS, overflowColors, quickColors, swatchName, type PaletteSwatch, type SharedValue } from "@/features/inspector/style-values";

type ColorValue = SharedValue<string | null>;
/** The second argument is what the disclosure wants done once a chip in it has been picked. */
type SwatchRenderer = (swatch: PaletteSwatch, onPicked?: () => void) => ReactNode;

/**
 * The rest of the palette, one press away. It is its own component so that a control which
 * stops being compact unmounts it: coming back to the floating bar then finds the disclosure
 * closed rather than reopening whatever was showing before the inspector was docked.
 */
function ColorOverflow({ label, swatches, eyedropper, renderSwatch }: {
  label: "Fill" | "Stroke";
  swatches: readonly PaletteSwatch[];
  eyedropper: ReactNode;
  renderSwatch: SwatchRenderer;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The trigger is held in state rather than a ref because the chips are rendered by a function
  // this component calls during render, and handing that call a closure that reads a ref is a ref
  // read during render as far as the compiler lint can tell.
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [hung, setHung] = useState<{ right: number; bottom: number } | null>(null);
  const [above, setAbove] = useState(false);
  const [below, setBelow] = useState(false);
  const popoverId = useId();
  const lowerLabel = label.toLowerCase();
  // Escape and a picked chip both take the pressed control away with them, so each hands the focus
  // back to the trigger, which outlives the disclosure. A press outside hands back nothing: the
  // focus belongs wherever that press put it.
  const closeToTrigger = () => { setOpen(false); trigger?.focus(); };

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!wrapRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  // Where the panel hangs, and how much room the grid genuinely has there. Both come off the
  // trigger, which the wrapped bar can put anywhere and which the bar's own scroll then moves.
  // The panel is positioned against the bar rather than against this wrapper, because the groups
  // scroll in a port that would otherwise clip it, so its place is the trigger's top right corner
  // measured on the bar. The ceiling for its height is the bottom of the top bar rather than the
  // top of the window, because a row grown past it is hit-testable but painted over. Measured off
  // the trigger and off offsetHeight so the panel's opening transform cannot skew it - and its
  // place off this wrapper, which is the trigger's box without the pixel a hovered chip lifts by.
  useLayoutEffect(() => {
    const popover = popoverRef.current, grid = gridRef.current, wrap = wrapRef.current;
    const port = wrap?.closest(".inspector-controls");
    if (!open || !popover || !grid || !wrap || !trigger || !port) return;
    const gap = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-2")) || 0;
    const ceiling = () => (document.querySelector(".top-bar")?.getBoundingClientRect().bottom ?? 0) + gap();
    const fit = () => {
      const chrome = popover.offsetHeight - grid.offsetHeight;
      const held = wrap.getBoundingClientRect();
      const bar = popover.offsetParent?.getBoundingClientRect();
      if (bar) setHung({ right: bar.right - held.right, bottom: bar.bottom - held.top + gap() });
      setRoom(Math.max(0, Math.round(trigger.getBoundingClientRect().top - gap() - ceiling() - chrome)));
    };
    // The bar's own scroll moves the trigger, and so does anything that reflows its groups. The
    // panel goes with it, and closes here once the trigger is out of the port, which leaves nothing
    // on screen to hang a panel from. The effect below can close it sooner.
    const follow = () => {
      const held = wrap.getBoundingClientRect(), shown = port.getBoundingClientRect();
      if (held.bottom <= shown.top || held.top >= shown.bottom) setOpen(false); else fit();
    };
    // Opened from a trigger the scroll has left near the top of the port, the panel would start
    // behind the top bar, or above the window altogether, with room for it a scroll away. So the
    // port first gives back as much of that scroll as the panel is short by, and never so much
    // that the trigger leaves the port at the other end. It is the one row the grid is always
    // given that is measured here, the fit not having been handed over yet.
    const held = wrap.getBoundingClientRect();
    port.scrollTop -= Math.min(Math.max(0, ceiling() + popover.offsetHeight + gap() - held.top), port.getBoundingClientRect().bottom - held.bottom);
    fit();
    window.addEventListener("resize", follow);
    port.addEventListener("scroll", follow, { passive: true });
    // A group that joins or leaves a row can move the trigger without resizing anything.
    const resized = typeof globalThis.ResizeObserver === "function" ? new ResizeObserver(follow) : null;
    const watch = () => { for (const watched of [popover.offsetParent, port, ...port.children]) if (watched) resized?.observe(watched); };
    const regrouped = new MutationObserver(() => { follow(); watch(); });
    watch();
    regrouped.observe(port, { childList: true });
    return () => {
      window.removeEventListener("resize", follow);
      port.removeEventListener("scroll", follow);
      resized?.disconnect();
      regrouped.disconnect();
    };
  }, [open, trigger, swatches.length]);

  // Following its trigger up the port takes the panel under the top bar while the trigger is still
  // in the port, and the one row its grid is always given is what goes: hit-testable there,
  // painted over, and a press aimed at a chip lands on the top bar. So a panel whose chips were
  // clear of the top bar closes once the middle of that row is behind it, as it does once its
  // trigger is out of the port. It is read after the panel's new place has landed, off offsets
  // that the opening transform cannot skew - and offsets are whole pixels, as is the one a press
  // is aimed at, so a whole pixel of clearance is what counts as clear. A panel whose chips never
  // were clear, in a window under the one-row floor, stays as it opened rather than shutting the
  // moment it appears. Focus that was inside the panel goes back to the trigger, without the
  // scroll a focus would otherwise cost: the port is in the middle of one, and it goes on.
  const clear = useRef(false);
  useLayoutEffect(() => {
    const popover = popoverRef.current, grid = gridRef.current, bar = popover?.offsetParent;
    if (!open) clear.current = false;
    if (!open || !popover || !grid || !bar || room === null || !hung) return;
    const row = bar.getBoundingClientRect().top + bar.clientTop + popover.offsetTop + grid.offsetTop
      + parseFloat(getComputedStyle(grid).paddingTop) + ((grid.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0) / 2;
    if (Math.floor(row) > Math.ceil(document.querySelector(".top-bar")?.getBoundingClientRect().bottom ?? 0)) { clear.current = true; return; }
    if (!clear.current) return;
    if (popover.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    setOpen(false);
  }, [open, room, hung, trigger]);

  // Whether that room was enough, re-read after the clamp lands and on every scroll: an edge that
  // still says "there is more" once the user has reached the end is the same lie the other way up.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!open || !grid) return;
    const track = () => {
      setAbove(grid.scrollTop > 1);
      setBelow(grid.scrollTop + grid.clientHeight < grid.scrollHeight - 1);
    };
    track();
    grid.addEventListener("scroll", track);
    return () => grid.removeEventListener("scroll", track);
  }, [open, room, swatches.length]);

  return <div
    className="color-popover-wrap"
    ref={wrapRef}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      // The canvas takes Escape as "drop the selection", which would close the inspector out from
      // under the menu rather than closing the menu.
      event.stopPropagation();
      closeToTrigger();
    }}
  >
    <button
      ref={setTrigger}
      type="button"
      className="color-more"
      aria-label={`More ${lowerLabel} colors`}
      aria-expanded={open}
      aria-controls={popoverId}
      onClick={() => setOpen((wasOpen) => !wasOpen)}
    ><Palette size={15} aria-hidden="true" /></button>
    {open && <div
      className="color-popover"
      id={popoverId}
      role="group"
      aria-label={`More ${lowerLabel} colors`}
      ref={popoverRef}
      style={room === null || !hung ? undefined : { "--disclosure-fit": `${room}px`, "--disclosure-right": `${hung.right}px`, "--disclosure-bottom": `${hung.bottom}px` } as CSSProperties}
    >
      <span className="color-popover-heading">{label}</span>
      {/* Closing on pick keeps the chip that just moved up into the row on show from reflowing
          the grid the pointer is still resting on. */}
      <div className="color-row" ref={gridRef}>{swatches.map((swatch) => renderSwatch(swatch, closeToTrigger))}{eyedropper}</div>
      {(above || below) && <span className="color-popover-marks" aria-hidden="true">
        {above && <span className="color-popover-more" data-edge="above" />}
        {below && <span className="color-popover-more" data-edge="below" />}
      </span>}
    </div>}
  </div>;
}

/**
 * The eyedropper, and the colour it is part-way through trying out. A compact control keeps it
 * behind the palette disclosure, so closing that disclosure removes the input outright, and an
 * input removed while it holds focus is not owed a blur - it commits the colour it was previewing
 * itself rather than leaving the canvas painting one the board never receives.
 */
function Eyedropper({ label, value, onPreview, onCommit, onCancel }: {
  label: string;
  value: string;
  onPreview: (color: string) => void;
  onCommit: (color: string) => void;
  onCancel: () => void;
}) {
  const previewed = useRef<string | null>(null);
  const commit = useRef(onCommit);
  useEffect(() => { commit.current = onCommit; });
  useEffect(() => () => { if (previewed.current !== null) commit.current(previewed.current); }, []);
  const settle = (color: string) => { previewed.current = null; onCommit(color); };

  return <label className="custom-color">
    <Pipette size={15} aria-hidden="true" />
    <span className="sr-only">Custom {label} color</span>
    <input
      type="color"
      aria-label={`Custom ${label} color`}
      value={value}
      onInput={(event) => { previewed.current = event.currentTarget.value; onPreview(event.currentTarget.value); }}
      onBlur={(event) => settle(event.currentTarget.value)}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Escape") { event.preventDefault(); previewed.current = null; onCancel(); event.currentTarget.blur(); }
        if (event.key === "Enter") { settle(event.currentTarget.value); event.currentTarget.blur(); }
      }}
    />
  </label>;
}

/**
 * The palette, and how much of it is on show. Docked in the sidebar there is room for all ten
 * colours at once. On the floating bar there is not - twenty flat chips across two of these
 * controls pushed the bar past the width of a laptop screen and silently clipped the controls to
 * their right - so a compact control shows six and keeps the rest, the recent colours and the
 * eyedropper one press away. Neither shape offers fewer colours than the other.
 */
export function ColorControl({ label, value, allowNone, recentColors, compact, onSelect, onPreview, onCommit, onCancel }: {
  label: "Fill" | "Stroke";
  value: ColorValue;
  allowNone?: boolean;
  recentColors: readonly string[];
  compact?: boolean;
  onSelect: (color: string | null) => void;
  onPreview: (color: string) => void;
  onCommit: (color: string) => void;
  onCancel: () => void;
}) {
  const selected = value.kind === "value" ? value.value : undefined;
  const representative = value.kind === "mixed" ? value.representative : selected;
  const customValue = typeof representative === "string" && /^#[0-9a-f]{6}$/i.test(representative) ? representative : "#b85f3f";
  const lowerLabel = label.toLowerCase();

  const swatch: SwatchRenderer = ({ name, value: color }, onPicked) => <button
    key={`${label}-${color}`}
    type="button"
    className="color-swatch"
    style={{ "--swatch-color": color } as CSSProperties}
    aria-label={`Set ${lowerLabel} to ${name}`}
    aria-pressed={selected?.toLowerCase() === color.toLowerCase()}
    onClick={() => { onSelect(color); onPicked?.(); }}
  ><span /></button>;

  const noneSwatch = allowNone ? <button type="button" className="color-swatch none-swatch" aria-label="Remove fill" aria-pressed={selected === null} onClick={() => onSelect(null)}><Ban size={14} /></button> : null;
  const eyedropper = <Eyedropper label={lowerLabel} value={customValue} onPreview={onPreview} onCommit={onCommit} onCancel={onCancel} />;

  if (!compact) return <fieldset className="inspector-group color-group">
    <legend>{label}{value.kind === "mixed" && <span className="mixed-value">Mixed</span>}</legend>
    <div className="color-row" aria-label={`${label} colors`}>
      {noneSwatch}
      {CURATED_COLORS.map(({ name, value: color }) => swatch({ name, value: color }))}
      {recentColors.length > 0 && <span className="color-divider" aria-hidden="true" />}
      {recentColors.map((color) => swatch({ name: swatchName(color, "recent"), value: color }))}
      {eyedropper}
    </div>
  </fieldset>;

  const quick = quickColors(representative, recentColors);

  return <fieldset className="inspector-group color-group">
    <legend>{label}{value.kind === "mixed" && <span className="mixed-value">Mixed</span>}</legend>
    <div className="color-row" aria-label={`${label} colors`}>
      {noneSwatch}
      {quick.map((entry) => swatch(entry))}
      <ColorOverflow label={label} swatches={overflowColors(quick, recentColors)} eyedropper={eyedropper} renderSwatch={swatch} />
    </div>
  </fieldset>;
}
