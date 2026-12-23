import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceView } from "@/components/space/space-view";
import { createBoard, createShape } from "@/core/board/factory";
import { createSpaceScene, FIT_MARGIN, placeSpaceCamera, TIER_HEIGHT, TIER_TILT_THRESHOLD, type SpaceScene, type SpaceView as View } from "@/features/space/scene";
import { useBoardStore } from "@/stores/board-store";

const drawn = vi.hoisted(() => ({ frame: null as null | { scene: unknown; camera: unknown } }));

// jsdom has no WebGL. Only the renderer is replaced: it keeps what it was last asked to draw.
vi.mock("three", async (importOriginal) => ({
  ...await importOriginal<typeof import("three")>(),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    render(scene: unknown, camera: unknown) { drawn.frame = { scene, camera }; }
    dispose() {}
  },
}));

function boardWith(...shapes: { x: number; y: number; layer: number }[]) {
  const board = createBoard();
  for (const { x, y, layer } of shapes) {
    const element = { ...createShape("rectangle", { x, y, width: 200, height: 120 }), layer };
    board.elementIds.push(element.id);
    board.elements[element.id] = element;
  }
  return board;
}

describe("the ground the 3D space draws", () => {
  let space: SpaceScene;
  beforeEach(() => { space = createSpaceScene(document.createElement("canvas")); });
  afterEach(() => { space.dispose(); });

  function open(board: ReturnType<typeof boardWith>) {
    space.syncBoard(board);
    space.fitToContent();
    const { scene, camera } = drawn.frame as { scene: THREE.Scene; camera: THREE.OrthographicCamera };
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    return { scene, camera };
  }

  /** Whether a surface at this height is drawn at the given place in the window. */
  function surfaceAt({ scene, camera }: ReturnType<typeof open>, x: number, y: number, height: number) {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
    const planes: THREE.Object3D[] = [];
    scene.traverseVisible((object) => { if (object instanceof THREE.Mesh) planes.push(object); });
    return raycaster.intersectObjects(planes, false).some((hit) => Math.abs(hit.point.y - height) < 0.1);
  }

  it.each([[0, 0], [12000, 0], [-12000, 9000]])("fills the window with the tier under content at %i, %i", (x, y) => {
    const frame = open(boardWith({ x, y, layer: 0 }, { x: x + 400, y: y + 200, layer: 1 }));
    expect(space.getView().tilt).toBeGreaterThan(TIER_TILT_THRESHOLD);
    for (const [ndcX, ndcY] of [[-0.95, -0.95], [0.95, -0.95], [-0.95, 0.95], [0.95, 0.95]]) {
      expect(surfaceAt(frame, ndcX, ndcY, TIER_HEIGHT), `tier at ${ndcX}, ${ndcY}`).toBe(true);
    }
  });

  it("keeps the grid under far content without shifting its lines off the cells they mark", () => {
    const { scene } = open(boardWith({ x: 12010, y: -9030, layer: 0 }));
    const grid = scene.children.find((child) => child instanceof THREE.LineSegments)!;
    const extent = new THREE.Box3().setFromObject(grid);
    const { targetX, targetZ } = space.getView();
    expect(extent.min.x).toBeLessThan(targetX - 100);
    expect(extent.max.x).toBeGreaterThan(targetX + 100);
    expect(extent.min.z).toBeLessThan(targetZ - 100);
    expect(extent.max.z).toBeGreaterThan(targetZ + 100);
    // Lines are two units apart and one runs through the world origin.
    expect(Math.abs(extent.min.x % 2)).toBeCloseTo(0, 6);
    expect(Math.abs(extent.min.z % 2)).toBeCloseTo(0, 6);
  });

  it("goes back to the origin when an empty board is opened after a far one", () => {
    open(boardWith({ x: 6000, y: 4000, layer: 0 }, { x: 9000, y: 6000, layer: 1 }));
    space.setView({ tilt: 0.9, azimuth: 0.4 });
    expect(space.getView().targetX).toBeGreaterThan(100);
    open(boardWith());
    expect(space.getView()).toEqual({ tilt: 0.9, azimuth: 0.4, targetX: 0, targetZ: 0, pixelsPerUnit: 22 });
  });
});

/**
 * The fit works from a box it assumes each node fills. These judge it by the nodes themselves:
 * every vertex of every node mesh the scene was asked to draw, through the camera it was drawn
 * with. A box that leaves out a node's height, or the way it is turned, lets real geometry out
 * past the margin while the assumed box still sits inside it.
 */
describe("the nodes the 3D space opens on", () => {
  let space: SpaceScene;
  beforeEach(() => { space = createSpaceScene(document.createElement("canvas")); });
  afterEach(() => { space.dispose(); });

  type Drawn = { x: number; y: number; width: number; height: number; layer?: number; rotation?: number; nodeKind?: "service" | "datastore" };

  /** The screen box of everything drawn for the board's nodes, in CSS pixels. */
  function nodesOnScreen(shapes: Drawn[]) {
    const board = createBoard();
    for (const { x, y, width, height, layer = 0, rotation = 0, nodeKind = "service" } of shapes) {
      const element = { ...createShape("rectangle", { x, y, width, height }, { nodeKind }), layer, rotation };
      board.elementIds.push(element.id);
      board.elements[element.id] = element;
    }
    space.syncBoard(board);
    space.fitToContent();
    const { scene, camera } = drawn.frame as { scene: THREE.Scene; camera: THREE.OrthographicCamera };
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const size = { width: window.innerWidth, height: window.innerHeight };
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    const vertex = new THREE.Vector3();
    scene.traverse((object) => {
      // Fills only: an outline is instanced line geometry whose position attribute is a unit quad.
      if (!(object instanceof THREE.Mesh) || object.geometry.type !== "ExtrudeGeometry") return;
      let owner: THREE.Object3D | null = object;
      while (owner && !owner.userData.elementId) owner = owner.parent;
      if (!owner) return;
      const positions = object.geometry.getAttribute("position");
      for (let index = 0; index < positions.count; index += 1) {
        vertex.fromBufferAttribute(positions, index).applyMatrix4(object.matrixWorld).project(camera);
        const px = (vertex.x + 1) / 2 * size.width, py = (1 - vertex.y) / 2 * size.height;
        box.left = Math.min(box.left, px); box.right = Math.max(box.right, px);
        box.top = Math.min(box.top, py); box.bottom = Math.max(box.bottom, py);
      }
    });
    return { box, size };
  }

  function expectInsideMargins({ box, size }: ReturnType<typeof nodesOnScreen>) {
    expect(box.left).toBeGreaterThanOrEqual(FIT_MARGIN.left - 1);
    expect(box.right).toBeLessThanOrEqual(size.width - FIT_MARGIN.right + 1);
    expect(box.top).toBeGreaterThanOrEqual(FIT_MARGIN.top - 1);
    expect(box.bottom).toBeLessThanOrEqual(size.height - FIT_MARGIN.bottom + 1);
  }

  it("keeps the raised top of a node inside the margin when height is what sets the zoom", () => {
    // Tall enough that the window's height decides the zoom, so the stack of disks standing on
    // the far edge is the first thing to leave if the fit forgets nodes have a top.
    const frame = nodesOnScreen([{ x: 0, y: 0, width: 200, height: 2000, nodeKind: "datastore" }]);
    expect(space.getView().pixelsPerUnit).toBeLessThan(22);
    expectInsideMargins(frame);
    // The fit is to the node, not to a guess well clear of it: its top reaches the margin.
    expect(frame.box.top).toBeLessThan(FIT_MARGIN.top + 6);
  });

  it("frames a node by the way it is turned, not by the box it was drawn in", () => {
    // A long bar turned a quarter: drawn, it stands 1600 board px tall where its stored box is
    // 80, and it is the only thing on the board that reaches that far.
    const frame = nodesOnScreen([
      { x: 0, y: 760, width: 1600, height: 80, rotation: Math.PI / 2 },
      { x: 700, y: 700, width: 200, height: 200 },
    ]);
    expectInsideMargins(frame);
  });

  it("frames a node turned part of the way, whose corners reach further than its sides", () => {
    expectInsideMargins(nodesOnScreen([{ x: 0, y: 0, width: 2400, height: 1400, rotation: 0.6 }]));
  });
});

describe("panning the 3D space", () => {
  let canvas: HTMLCanvasElement;
  beforeEach(() => {
    useBoardStore.setState({ board: boardWith({ x: 0, y: 0, layer: 0 }) });
    render(<SpaceView />);
    canvas = screen.getByTestId("space-canvas") as HTMLCanvasElement;
    canvas.setPointerCapture = () => {};
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  });
  afterEach(() => { cleanup(); useBoardStore.setState({ board: null }); });

  /** The ground point drawn at a place on the page, through the camera the view says it has. */
  function groundUnder(x: number, y: number) {
    const size = { width: window.innerWidth, height: window.innerHeight };
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 600);
    placeSpaceCamera(camera, JSON.parse(canvas.dataset.spaceView!) as View, size);
    camera.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(x / size.width * 2 - 1, 1 - y / size.height * 2), camera);
    return raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())!;
  }

  function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number, keys: { shiftKey?: boolean; altKey?: boolean } = {}) {
    const event = createEvent[type](canvas, { button: 0, ...keys });
    for (const [key, value] of Object.entries({ clientX: x, clientY: y, button: 0, pointerId: 1, shiftKey: false, altKey: false, ...keys })) {
      Object.defineProperty(event, key, { value });
    }
    fireEvent(canvas, event);
  }

  function expectSameGround(actual: THREE.Vector3, expected: THREE.Vector3) {
    expect(actual.x).toBeCloseTo(expected.x, 4);
    expect(actual.z).toBeCloseTo(expected.z, 4);
  }

  function expectDragHoldsTheGround() {
    const held = groundUnder(300, 300);
    pointer("pointerDown", 300, 300, { shiftKey: true });
    pointer("pointerMove", 340, 350, { shiftKey: true });
    pointer("pointerMove", 380, 400, { shiftKey: true });
    pointer("pointerUp", 380, 400, { shiftKey: true });
    expectSameGround(groundUnder(380, 400), held);
  }

  function expectWheelScrollsTheGround() {
    const below = groundUnder(330, 400);
    fireEvent.wheel(canvas, { deltaX: 30, deltaY: 100 });
    expectSameGround(groundUnder(300, 300), below);
  }

  it("keeps the ground under the pointer in the opening view", () => {
    expectDragHoldsTheGround();
    expectWheelScrollsTheGround();
  });

  it("still does after an orbit dragged past the steepest tilt the camera takes", () => {
    pointer("pointerDown", 300, 100, { altKey: true });
    pointer("pointerMove", 300, 500, { altKey: true });
    pointer("pointerUp", 300, 500, { altKey: true });
    expect((JSON.parse(canvas.dataset.spaceView!) as View).tilt).toBeGreaterThan(Math.PI / 2);
    expectDragHoldsTheGround();
    expectWheelScrollsTheGround();
  });
});
