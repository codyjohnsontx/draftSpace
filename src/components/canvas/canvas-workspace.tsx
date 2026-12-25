"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Viewport } from "@/core/board/types";
import type { Bounds, CanvasElement, ConnectorEndpoint, Point, ShapeType } from "@/core/elements/types";
import { bindingExists, connectorDraft, connectPick, elementPorts } from "@/core/connectors/binding";
import { hitTestConnectors, selectedConnectorPolylines } from "@/core/connectors/selection";
import { creationBounds, normalizeBounds, selectionBounds } from "@/core/geometry/bounds";
import { elementsContainedByBounds, hitTestElements } from "@/core/geometry/hit-testing";
import { screenToWorld } from "@/core/geometry/coordinates";
import { resizedBounds, scaleElements } from "@/core/geometry/resize";
import { snapBoundsToGrid, snappedMoveDelta } from "@/core/geometry/snapping";
import { classifyWheelGesture } from "@/core/interaction/wheel";
import { copyElements, readElements } from "@/features/clipboard/clipboard";
import { connectorsWithin } from "@/core/board/duplicate";
import { useBoardStore } from "@/stores/board-store";
import { useSessionStore, type ResizeHandle } from "@/stores/session-store";
import { useViewportStore } from "@/stores/viewport-store";
import { boardConnectors } from "@/core/rendering/render-scene";
import { SceneCanvas } from "./scene-canvas";
import { GuideCanvas } from "./guide-canvas";
import { GUIDE_UNIT } from "@/core/rendering/guide";
import { InteractionOverlay, type ConnectOverlay } from "./interaction-overlay";
import { ToolRail } from "@/components/toolbar/tool-rail";
import { ViewportControls } from "@/components/controls/viewport-controls";
import { observeElementSize } from "@/lib/browser/observe-element-size";
import { markInteraction, measurePerformance } from "@/features/performance/performance-monitor";
import { applyConnectorPreview, applyStylePreview } from "@/features/inspector/style-values";
import { collaborationController } from "@/features/collaboration/collaboration-controller";
import { useCollaborationStore } from "@/stores/collaboration-store";
import { useCanEditBoard } from "@/hooks/use-can-edit-board";
import { RemotePresenceOverlay } from "@/components/collaboration/remote-presence-overlay";

type Gesture =
  | { type: "pan"; pointerId: number; start: Point; viewport: Viewport }
  | { type: "draw"; shapeType: ShapeType; pointerId: number; origin: Point; current: Point; square: boolean; fromCenter: boolean }
  // An edge looking for its other end: the binding it left from, the one under the pointer, and where the pointer is.
  | { type: "connect"; pointerId: number; from: ConnectorEndpoint; to: ConnectorEndpoint | null; pointer: Point }
  | { type: "marquee"; pointerId: number; origin: Point; current: Point; additive: boolean }
  | { type: "move"; pointerId: number; origin: Point; current: Point; initial: CanvasElement[] }
  | { type: "resize"; pointerId: number; origin: Point; current: Point; handle: ResizeHandle; initialBounds: Bounds; initial: CanvasElement[]; preserveAspect: boolean; fromCenter: boolean }
  | null;

const isShapeTool = (tool: string): tool is ShapeType => tool === "rectangle" || tool === "ellipse" || tool === "diamond";

export function CanvasWorkspace() {
  const board = useBoardStore((s) => s.board); const viewport = useViewportStore((s) => s.viewport);
  const selectedIds = useSessionStore((s) => s.selectedIds); const selectedConnectorIds = useSessionStore((s) => s.selectedConnectorIds); const activeTool = useSessionStore((s) => s.activeTool); const spaceHeld = useSessionStore((s) => s.spaceHeld);
  const stylePreview = useSessionStore((s) => s.stylePreview); const connectorStylePreview = useSessionStore((s) => s.connectorStylePreview);
  const collaborationMode = useCollaborationStore((s) => s.mode); const followingHost = useCollaborationStore((s) => s.followingHost);
  const rootRef = useRef<HTMLDivElement>(null); const [gesture, setGesture] = useState<Gesture>(null); const [size, setSize] = useState({ width: 0, height: 0 });
  // What the connector tool is pointing at while it is not dragging, so a hover shows where an edge would land.
  const [connectHover, setConnectHover] = useState<ConnectorEndpoint | null>(null);
  const lastPresenceAt = useRef(0);
  const canEdit = useCanEditBoard();

  useLayoutEffect(() => {
    const node = rootRef.current; if (!node) return;
    return observeElementSize(node, setSize);
  }, [board?.id]);

  const localPoint = useCallback((event: { clientX: number; clientY: number }) => { const rect = rootRef.current!.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }, []);
  const worldPoint = useCallback((event: { clientX: number; clientY: number }) => screenToWorld(localPoint(event), useViewportStore.getState().viewport), [localPoint]);
  const ordered = useMemo(() => board ? board.elementIds.map((id) => board.elements[id]).filter(Boolean) : [], [board]);
  const moveDelta = useCallback((current: Extract<NonNullable<Gesture>, { type: "move" }>) => {
    const delta = { x: current.current.x - current.origin.x, y: current.current.y - current.origin.y };
    return board?.preferences.snapToGrid && current.initial[0] ? snappedMoveDelta(current.initial[0], delta, board.preferences.gridSize) : delta;
  }, [board]);

  // What a move or a resize is showing in place of the board's own elements, keyed by id. It is only
  // the elements the gesture holds, so an edge bound to one can be routed against the box it is being
  // drawn at without walking the board.
  const elementPreview = useMemo(() => {
    const current = gesture; if (!current || (current.type !== "move" && current.type !== "resize")) return null;
    let changed: CanvasElement[];
    if (current.type === "move") { const { x: dx, y: dy } = moveDelta(current); changed = current.initial.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy })); }
    else { const next = resizedBounds(current.initialBounds, current.handle, { x: current.current.x - current.origin.x, y: current.current.y - current.origin.y }, { preserveAspect: current.preserveAspect, fromCenter: current.fromCenter }); changed = scaleElements(current.initial, current.initialBounds, next); }
    return new Map(changed.map((e) => [e.id, e]));
  }, [gesture, moveDelta]);
  const displayed = useMemo(() => elementPreview ? ordered.map((e) => elementPreview.get(e.id) ?? e) : ordered, [ordered, elementPreview]);
  const stylePreviewIds = useMemo(() => new Set(stylePreview?.elementIds ?? []), [stylePreview]);
  const renderedElements = useMemo(() => stylePreview ? displayed.map((element) => applyStylePreview(element, stylePreview, stylePreviewIds)) : displayed, [displayed, stylePreview, stylePreviewIds]);
  // An edge style being tried out is drawn from the previewed set; with nothing being tried the canvas reads the board's own edges.
  const renderedConnectors = useMemo(() => board && connectorStylePreview ? boardConnectors(board).map((connector) => applyConnectorPreview(connector, connectorStylePreview)) : undefined, [board, connectorStylePreview]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedElements = displayed.filter((e) => selectedIdSet.has(e.id));
  const selectedBounds = selectionBounds(selectedElements);
  const current = gesture;
  const rawDraft = current?.type === "draw" ? creationBounds(current.origin, current.current, current.square, current.fromCenter) : null;
  const draftBounds = rawDraft && board?.preferences.snapToGrid ? snapBoundsToGrid(rawDraft, board.preferences.gridSize) : rawDraft;
  const draftShape = current?.type === "draw" && draftBounds ? { type: current.shapeType, bounds: draftBounds } : null;
  const marquee = current?.type === "marquee" ? normalizeBounds(current.origin, current.current) : null;
  // A connect gesture shows both of its ends; an idle tool shows whatever the pointer is over.
  const connecting = current?.type === "connect" ? current : null;
  const connectAnchors = activeTool !== "connector" ? [] : connecting ? [connecting.from, ...(connecting.to ? [connecting.to] : [])] : connectHover ? [connectHover] : [];
  const connect: ConnectOverlay | null = activeTool !== "connector" ? null : {
    ports: connectAnchors.flatMap((anchor) => {
      const element = board?.elements[anchor.elementId];
      return element ? elementPorts(element).map(({ side, point }) => ({ key: `${anchor.elementId}:${side}`, point, active: side === anchor.port })) : [];
    }),
    draft: board && connecting ? connectorDraft(board.elements, connecting.from, connecting.to, connecting.pointer) : null,
  };
  // A selected edge is haloed on the route the canvas draws, from the same document and the same
  // gesture preview, so the halo and the edge under it can never disagree about where it runs.
  const connectorSelection = useMemo(() => board && selectedConnectorIds.length ? selectedConnectorPolylines(board, selectedConnectorIds, elementPreview) : [], [board, selectedConnectorIds, elementPreview]);
  // The guide is for placing things, so it follows the gestures that place them and no others.
  // Each of those starts on pointerdown, before anything has gone anywhere, so the guide waits
  // for the pointer to leave where it was pressed: a click that only selects is not a drag.
  // With snapping on it draws the grid a drag actually lands on, so it cannot promise a line the
  // shape will not take.
  const placing = current?.type === "move" || current?.type === "resize" || current?.type === "draw" ? current : null;
  const guideActive = canEdit && board?.preferences.backgroundPattern !== "none" && placing !== null && (placing.current.x !== placing.origin.x || placing.current.y !== placing.origin.y);
  const guideUnit = board?.preferences.snapToGrid ? board.preferences.gridSize : GUIDE_UNIT;
  const snapPreview = board?.preferences.snapToGrid && (current?.type === "draw" || current?.type === "move") ? (current.type === "draw" ? draftBounds : selectedBounds) : null;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!board || event.button === 2) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, [role='dialog']")) return;
    const screen = localPoint(event); const world = worldPoint(event);
    const handle = target.dataset.resizeHandle as ResizeHandle | undefined;
    rootRef.current?.setPointerCapture(event.pointerId);
    if (followingHost) collaborationController.setFollowingHost(false);
    if (event.button === 1 || activeTool === "hand" || spaceHeld) setGesture({ type: "pan", pointerId: event.pointerId, start: screen, viewport });
    else if (handle && selectedBounds && canEdit) setGesture({ type: "resize", pointerId: event.pointerId, origin: world, current: world, handle, initialBounds: selectedBounds, initial: selectedElements, preserveAspect: event.shiftKey, fromCenter: event.altKey });
    else if (activeTool === "connector" && canEdit) {
      // A press on empty board starts nothing: an edge has to leave from something.
      const from = connectPick(ordered, world, viewport.zoom);
      if (from) setGesture({ type: "connect", pointerId: event.pointerId, from, to: null, pointer: world });
    }
    else if (isShapeTool(activeTool) && canEdit) setGesture({ type: "draw", shapeType: activeTool, pointerId: event.pointerId, origin: world, current: world, square: event.shiftKey, fromCenter: event.altKey });
    else {
      const hit = measurePerformance("point-hit-test", ordered.length, () => hitTestElements(ordered, world, 6 / viewport.zoom));
      if (hit) {
        if (event.shiftKey) { useSessionStore.getState().toggleSelected(hit.id); return; }
        const ids = selectedIdSet.has(hit.id) ? selectedIds : [hit.id]; useSessionStore.getState().setSelected(ids);
        if (!canEdit) return;
        const idSet = ids === selectedIds ? selectedIdSet : new Set(ids);
        setGesture({ type: "move", pointerId: event.pointerId, origin: world, current: world, initial: ordered.filter((e) => idSet.has(e.id)) });
        return;
      }
      // Every element is drawn over every edge, so an edge is only taken where nothing else was.
      // Taking one starts no gesture: an edge is bound to its ends rather than placed, so there is nothing to drag.
      const edge = hitTestConnectors(board, world, viewport.zoom);
      if (edge) {
        if (event.shiftKey) useSessionStore.getState().toggleSelectedConnector(edge.id);
        else useSessionStore.getState().setSelectedConnectors([edge.id]);
      } else setGesture({ type: "marquee", pointerId: event.pointerId, origin: world, current: world, additive: event.shiftKey });
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = worldPoint(event); useSessionStore.getState().setPointerWorld(pointer);
    if (performance.now() - lastPresenceAt.current >= 50) { lastPresenceAt.current = performance.now(); collaborationController.publishPresence({ cursor: pointer }); }
    const current = gesture;
    // Anchors follow the pointer only while the connector tool is idle; a drag shows its own two ends instead.
    if (!current && activeTool === "connector") {
      const hovered = measurePerformance("connect-pick", ordered.length, () => connectPick(ordered, pointer, viewport.zoom));
      if (hovered?.elementId !== connectHover?.elementId || hovered?.port !== connectHover?.port) setConnectHover(hovered);
    } else if (connectHover) setConnectHover(null);
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.type === "pan" || current.type === "move" || current.type === "resize") markInteraction(ordered.length);
    if (current.type === "pan") {
      const p = localPoint(event); useViewportStore.getState().setViewport({ ...current.viewport, x: current.viewport.x + p.x - current.start.x, y: current.viewport.y + p.y - current.start.y });
    } else if (current.type === "connect") {
      // An edge cannot end where it began, so the object it left from is not a target for it.
      const hovered = connectPick(ordered, pointer, viewport.zoom);
      setGesture({ ...current, to: hovered && hovered.elementId !== current.from.elementId ? hovered : null, pointer });
    } else if (current.type === "draw") setGesture({ ...current, current: worldPoint(event), square: event.shiftKey, fromCenter: event.altKey });
    else if (current.type === "resize") setGesture({ ...current, current: worldPoint(event), preserveAspect: event.shiftKey, fromCenter: event.altKey });
    else setGesture({ ...current, current: worldPoint(event) });
  };

  const finishGesture = () => {
    const current = gesture; setGesture(null);
    if (!current || !board || (!canEdit && current.type !== "pan" && current.type !== "marquee")) return;
    if (current.type === "draw") {
      let bounds = creationBounds(current.origin, current.current, current.square, current.fromCenter);
      if (bounds.width < 4 && bounds.height < 4) bounds = { x: current.origin.x, y: current.origin.y, width: 160, height: 100 };
      if (board.preferences.snapToGrid) bounds = snapBoundsToGrid(bounds, board.preferences.gridSize);
      if (bounds.width >= 16 && bounds.height >= 16) { const id = useBoardStore.getState().createShape(current.shapeType, bounds); if (id) useSessionStore.getState().setSelected([id]); useSessionStore.getState().setTool("select"); }
    } else if (current.type === "connect") {
      // The connector stays armed and does not select what it just wired: a diagram is many edges,
      // and a halo over the edge you are still wiring from would be noise.
      // Wiring one pair the same way twice would only stack an invisible duplicate.
      if (current.to && !bindingExists(board, current.from, current.to)) useBoardStore.getState().createConnector(current.from, current.to);
    } else if (current.type === "marquee") {
      const bounds = normalizeBounds(current.origin, current.current);
      const found = measurePerformance("marquee-select", ordered.length, () => elementsContainedByBounds(ordered, bounds)).map((element) => element.id);
      useSessionStore.getState().setSelected(current.additive ? [...new Set([...selectedIds, ...found])] : found);
    } else if (current.type === "move") {
      const { x: dx, y: dy } = moveDelta(current);
      if (dx || dy) useBoardStore.getState().updateElements(current.initial.map((e) => ({ elementId: e.id, patch: { x: e.x + dx, y: e.y + dy } })), "Move selection", "move");
    } else if (current.type === "resize") {
      const next = resizedBounds(current.initialBounds, current.handle, { x: current.current.x - current.origin.x, y: current.current.y - current.origin.y }, { preserveAspect: current.preserveAspect, fromCenter: current.fromCenter }); const scaled = scaleElements(current.initial, current.initialBounds, next);
      useBoardStore.getState().updateElements(scaled.map((e) => ({ elementId: e.id, patch: { x: e.x, y: e.y, width: e.width, height: e.height } })), "Resize selection", "resize");
    }
  };

  useEffect(() => {
    const editable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
    const down = async (event: KeyboardEvent) => {
      if (editable(event.target)) { if (event.key === "Escape") (event.target as HTMLElement).blur(); return; }
      const mod = event.metaKey || event.ctrlKey; const key = event.key.toLowerCase();
      if (event.code === "Space") { event.preventDefault(); useSessionStore.getState().setSpaceHeld(true); }
      if (!mod && key === "v") useSessionStore.getState().setTool("select");
      else if (!mod && key === "h") useSessionStore.getState().setTool("hand");
      else if (!mod && key === "r" && canEdit) useSessionStore.getState().setTool("rectangle");
      else if (!mod && key === "e" && canEdit) useSessionStore.getState().setTool("ellipse");
      else if (!mod && key === "d" && canEdit) useSessionStore.getState().setTool("diamond");
      else if (!mod && key === "c" && canEdit) useSessionStore.getState().setTool("connector");
      else if (event.key === "Escape") {
        if (gesture) { setGesture(null); if (gesture.type === "draw") useSessionStore.getState().setTool("select"); }
        else { useSessionStore.getState().setSelected([]); useSessionStore.getState().setTool("select"); }
      }
      else if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) useBoardStore.getState().redo(); else useBoardStore.getState().undo(); }
      else if (mod && key === "y") { event.preventDefault(); useBoardStore.getState().redo(); }
      else if ((event.key === "Delete" || event.key === "Backspace") && (selectedIds.length || selectedConnectorIds.length) && canEdit) {
        event.preventDefault();
        // The selection holds elements or edges, never both, so one of these is always what was meant.
        if (selectedConnectorIds.length) { useBoardStore.getState().deleteConnectors(selectedConnectorIds); useSessionStore.getState().setSelectedConnectors([]); }
        else { useBoardStore.getState().deleteElements(selectedIds); useSessionStore.getState().setSelected([]); }
      }
      // No copies means no duplicate happened - no open board, or a refused command - so the selection the user still has stands.
      else if (mod && key === "d" && canEdit) { event.preventDefault(); if (selectedIds.length) { const copies = useBoardStore.getState().duplicateElements(selectedIds); if (copies.length) useSessionStore.getState().setSelected(copies); } }
      else if (mod && key === "a") { event.preventDefault(); useSessionStore.getState().setSelected(ordered.filter((e) => !e.locked && !e.hidden).map((e) => e.id)); }
      else if (mod && key === "c" && selectedIds.length) { event.preventDefault(); const current = useBoardStore.getState().board; await copyElements(ordered.filter((e) => selectedIdSet.has(e.id)), current ? connectorsWithin(current, selectedIdSet) : []); }
      else if (mod && key === "x" && selectedIds.length && canEdit) { event.preventDefault(); const current = useBoardStore.getState().board; const elements = ordered.filter((e) => selectedIdSet.has(e.id)); await copyElements(elements, current ? connectorsWithin(current, selectedIdSet) : []); useBoardStore.getState().deleteElements(selectedIds); useSessionStore.getState().setSelected([]); }
      else if (mod && key === "v" && canEdit) { event.preventDefault(); useSessionStore.getState().setSelected(useBoardStore.getState().pasteElements(await readElements())); }
      else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key) && selectedIds.length && canEdit) {
        event.preventDefault(); const amount = event.shiftKey ? 10 : 1; const dx = event.key === "ArrowLeft" ? -amount : event.key === "ArrowRight" ? amount : 0; const dy = event.key === "ArrowUp" ? -amount : event.key === "ArrowDown" ? amount : 0;
        const board = useBoardStore.getState().board;
        if (board) useBoardStore.getState().updateElements(selectedIds.flatMap((id) => { const element = board.elements[id]; return element ? [{ elementId: id, patch: { x: element.x + dx, y: element.y + dy } }] : []; }), "Nudge selection", "move");
      }
    };
    const up = (event: KeyboardEvent) => { if (event.code === "Space") useSessionStore.getState().setSpaceHeld(false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [gesture, ordered, selectedIds, selectedIdSet, selectedConnectorIds, canEdit]);

  useEffect(() => { collaborationController.publishPresence(); }, [selectedIds, activeTool]);
  useEffect(() => { if (collaborationMode === "host" && useCollaborationStore.getState().presenting) collaborationController.publishPresence(); }, [viewport, collaborationMode]);

  useEffect(() => {
    const cancel = () => setGesture(null);
    window.addEventListener("blur", cancel); return () => window.removeEventListener("blur", cancel);
  }, []);

  // An undo, or deleting an object an edge joins, retires the edge; the selection must not keep pointing at it.
  useEffect(() => {
    if (!selectedConnectorIds.length) return;
    const kept = selectedConnectorIds.filter((id) => board?.connectors[id]);
    if (kept.length !== selectedConnectorIds.length) useSessionStore.getState().setSelectedConnectors(kept);
  }, [board, selectedConnectorIds]);

  if (!board) return <div className="loading-canvas"><span /><p>Opening your draft…</p></div>;
  // Panning is still allowed without the board, so only the tools that would change it fall back
  // to the plain pointer. The connector tool stays armed after wiring and a board switch leaves it
  // that way, so a tab landing on a board another tab holds must not keep promising a drag it drops.
  const cursor = spaceHeld || activeTool === "hand" ? "grab" : canEdit && (activeTool === "connector" || isShapeTool(activeTool)) ? "crosshair" : "default";
  return <main ref={rootRef} className="canvas-workspace" aria-label="Draftspace infinite canvas" data-tool={activeTool} data-board-ready="true" data-element-count={board.elementIds.length} data-readonly={!canEdit || undefined} style={{ cursor }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={() => { useSessionStore.getState().setPointerWorld(null); setConnectHover(null); collaborationController.publishPresence({ cursor: null }); }} onPointerUp={finishGesture} onPointerCancel={() => setGesture(null)} onWheel={(event) => { event.preventDefault(); if (followingHost) collaborationController.setFollowingHost(false); markInteraction(ordered.length); const p = localPoint(event); if (classifyWheelGesture(event) === "zoom") useViewportStore.getState().zoomAt(p, viewport.zoom * Math.exp(-event.deltaY * .0015)); else useViewportStore.getState().panBy({ x: -event.deltaX, y: -event.deltaY }); }}>
    {/* An edge is routed against the boxes its ends are being drawn at, so a connector follows
        a shape through a move or a resize rather than snapping to it on release. */}
    <GuideCanvas active={guideActive} viewport={viewport} unit={guideUnit} width={size.width} height={size.height} />
    <SceneCanvas board={board} viewport={viewport} elements={renderedElements} connectors={renderedConnectors} elementPreview={elementPreview} width={size.width} height={size.height} draftShape={draftShape} />
    {/* An element's anchors sit exactly where its resize handles do, so the connector tool puts the
        selection frame away rather than drawing the two on top of each other - and a press near a
        corner then wires the shape instead of resizing it. */}
    <InteractionOverlay bounds={connect ? null : selectedBounds} marquee={marquee} snapBounds={snapPreview} connect={connect} connectors={connectorSelection} viewport={viewport} />
    <RemotePresenceOverlay board={board} viewport={viewport} />
    {!board.elementIds.length && !draftShape && <div className="empty-hint"><p>Start with a shape</p><span>Press <kbd>R</kbd>, <kbd>E</kbd>, or <kbd>D</kbd>, then drag anywhere</span></div>}
    <ToolRail /><ViewportControls size={size} />
  </main>;
}
