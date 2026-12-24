"use client";

import { Children, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * The inspector's groups, and on the floating bar the port they scroll in. The bar wraps to stay
 * inside the window's width, and every wrap costs it a row of height, so on a short window it is
 * taller than the room between the top bar and the tool rail. The stylesheet holds it to that
 * room and the groups scroll here; this component is what says so, because the scrollbar is
 * hidden - a classic one takes 15px from a column that is 174px wide on a phone and re-wraps the
 * very controls it is there to reveal. CSS cannot see an overflow, so the port measures its own
 * and marks the edges it still has groups behind, the same way the palette disclosure does.
 */
export function InspectorControls({ floating, children }: { floating?: boolean; children: ReactNode }) {
  const portRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const [above, setAbove] = useState(false);
  const [below, setBelow] = useState(false);
  const groups = Children.toArray(children).length;

  const track = useCallback(() => {
    const port = portRef.current;
    if (!port) return;
    // Docked in the sidebar the same element scrolls under a scrollbar of its own, which needs
    // nothing said for it.
    setScrolls(floating === true && port.scrollHeight > port.clientHeight + 1);
    setAbove(floating === true && port.scrollTop > 1);
    setBelow(floating === true && port.scrollTop + port.clientHeight < port.scrollHeight - 1);
  }, [floating]);

  // After every commit as well as on the events below: a selection that drops the Corners group,
  // or a "Mixed" badge that wraps a row, changes what the port holds without resizing the port
  // itself once the stylesheet has clamped it.
  useLayoutEffect(() => { track(); });

  useEffect(() => {
    const port = portRef.current;
    if (!floating || !port) return;
    port.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    // The port and each group, because the room changes with the window and what has to fit in
    // it changes with the font that finally loads.
    const observer = typeof globalThis.ResizeObserver === "function" ? new ResizeObserver(track) : null;
    if (observer) for (const watched of [port, ...port.children]) observer.observe(watched);
    return () => {
      port.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
      observer?.disconnect();
    };
  }, [floating, groups, track]);

  return <div className="inspector-controls" ref={portRef} data-scrolls={scrolls || undefined}>
    {children}
    {/* Positioned against the bar, not the port: the port is not a positioned box, so these
        neither scroll with the groups nor get clipped by them, and they sit in the gutter the
        stylesheet opens above and below a port that scrolls. */}
    {above && <span className="inspector-more" data-edge="above" aria-hidden="true" />}
    {below && <span className="inspector-more" data-edge="below" aria-hidden="true" />}
  </div>;
}
