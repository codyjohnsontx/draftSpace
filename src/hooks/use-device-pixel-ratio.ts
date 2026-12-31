import { useSyncExternalStore } from "react";

// A `resolution` query matches exactly one ratio, so it is re-armed at the new ratio each time it fires.
function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  let disarm = () => {};
  const arm = () => {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const changed = () => { disarm(); arm(); onChange(); };
    query.addEventListener("change", changed);
    disarm = () => query.removeEventListener("change", changed);
  };
  arm();
  return () => disarm();
}

/**
 * The window's device pixel ratio, kept current. It changes under a running page - a browser
 * zoom, or the window dragged to another display - and a canvas sized from a ratio read once
 * stays at the old one until something else happens to redraw it.
 */
export function useDevicePixelRatio(): number {
  return useSyncExternalStore(subscribe, () => window.devicePixelRatio || 1, () => 1);
}
