export type Point = { x: number; y: number };
export type Bounds = { x: number; y: number; width: number; height: number };
export type ElementId = string;
export type ShapeType = "rectangle" | "ellipse" | "diamond";

/** Semantic role of a node in a system diagram; "plain" is an ordinary whiteboard shape. */
export type NodeKind = "plain" | "service" | "datastore" | "queue" | "actor" | "decision" | "boundary";

export type BaseShapeElement = {
  id: ElementId;
  type: ShapeType;
  /** What this shape means in an architecture diagram. */
  nodeKind: NodeKind;
  /** Architectural tier: 0 = data, 1 = services, 2 = edge, 3 = clients. Drawn as height in the 3D view. */
  layer: number;
  /** Short display label rendered in both the 2D and 3D views. */
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  groupIds: string[];
  locked: boolean;
  hidden: boolean;
  opacity: number;
  /**
   * The outline's colour, or null to take the board theme's ink at paint time. A shape drawn
   * since the theme existed carries null until someone picks a colour for it; a shape stored
   * before then carries the literal it was given and keeps it.
   */
  strokeColor: string | null;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  /**
   * How far the shape stands off the paper, in board units: the height of the solid lip drawn
   * under it, and whether it casts a shadow. 0 is flat, which is what every shape stored before
   * this field parses to, so an older board keeps the look it was drawn with.
   */
  depth: number;
  fillColor: string | null;
  fillStyle: "solid" | "hachure";
  roughness: number;
  boundTextId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** How far a new shape stands off the paper. */
export const DEFAULT_SHAPE_DEPTH = 8;

/**
 * The height of the lip a shape is actually drawn with. A shape with no fill is an outline:
 * it has no body to extrude, so it stays flat whatever depth it carries. The lip is capped at
 * half the shape's height so a small shape is never mostly edge.
 */
export const shapeLip = (element: Pick<BaseShapeElement, "depth" | "fillColor" | "height">): number =>
  element.fillColor && element.depth > 0 ? Math.min(element.depth, element.height / 2) : 0;

export type RectangleElement = BaseShapeElement & {
  type: "rectangle";
  cornerRadius: number;
};

export type EllipseElement = BaseShapeElement & { type: "ellipse" };
export type DiamondElement = BaseShapeElement & { type: "diamond" };

export type CanvasElement = RectangleElement | EllipseElement | DiamondElement;

export type ShapeStylePatch = Partial<Pick<BaseShapeElement,
  "fillColor" | "strokeColor" | "strokeWidth" | "strokeStyle" | "opacity"
>> & { cornerRadius?: number };

export type ConnectorId = string;
export type PortSide = "n" | "e" | "s" | "w";
/** "auto" resolves to the facing port pair at render time, so connectors stay sensible as nodes move. */
export type ConnectorPort = PortSide | "auto";
export type ConnectorEndpoint = { elementId: ElementId; port: ConnectorPort };
export type ConnectorKind = "sync" | "async" | "data";
/** How long a name an edge may carry. One definition feeds the schema, the command validator, and the inspector's input, so the bound cannot drift. */
export const CONNECTOR_LABEL_MAX_LENGTH = 120;
/** Which ends of an edge carry a head, named for the ends of the binding rather than for a direction on screen. */
export type ConnectorArrows = "none" | "end" | "start" | "both";
/** A new edge points at what it was dragged to, which is also how every edge drawn before this was drawn. */
export const DEFAULT_CONNECTOR_ARROWS: ConnectorArrows = "end";
/** Where an edge's heads go, defined once so the canvas and the 3D board cannot disagree about what it points at. */
export const arrowsAtSource = (arrows: ConnectorArrows): boolean => arrows === "start" || arrows === "both";
export const arrowsAtTarget = (arrows: ConnectorArrows): boolean => arrows === "end" || arrows === "both";

/** An edge between two shapes. Lives beside elements on the board, not inside the CanvasElement union. */
export type Connector = {
  id: ConnectorId;
  from: ConnectorEndpoint;
  to: ConnectorEndpoint;
  kind: ConnectorKind;
  arrows: ConnectorArrows;
  label: string | null;
  strokeColor: string;
  strokeWidth: number;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ConnectorMutablePatch = Partial<Pick<Connector, "kind" | "arrows" | "label" | "strokeColor" | "strokeWidth" | "locked">>;
