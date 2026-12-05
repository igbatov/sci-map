import { Point } from "@/types/graphics";

export type EventClickNode = {
  id: string;
};

export type EventDraggingNode = {
  id: string;
  delta: Point;
};

export type EventDraggingBackground = {
  from: Point;
  to: Point;
};

export type EventWheel = {
  delta: number;
  center: Point;
};

/**
 * Role of a visible layer relative to the central node
 * (see filterNodesAndLayers in views/Home.ts):
 * 0 - central node and its siblings (no titles)
 * 1 - children of central node
 * 2 - grandchildren of central node
 * 3 - great-grandchildren of central node (no titles)
 * Layers come to Map reversed (deepest first), so role is derived from index and layers count.
 */
export function layerRole(index: number, layersCount: number): number {
  return layersCount - 1 - index;
}

export type LayerStyle = {
  fontSize: number;
  fontOpacity: number;
  fontColor: string;
  borderColor: string;
};

const ROLE_FONT_SIZES: Record<number, number> = {
  0: 1.86,
  1: 1.4,
  2: 0.73,
  3: 0.4
};
const ROLE_FONT_COLORS: Record<number, number> = {
  0: 0,
  1: 0,
  2: 100,
  3: 200
};
const ROLE_BORDER_COLORS: Record<number, number> = {
  0: 90,
  1: 100,
  2: 200,
  3: 240
};

export function layerStyle(
  index: number,
  layersCount: number,
  wideScreen: boolean
): LayerStyle {
  const role = layerRole(index, layersCount);
  const fontSizeCf = wideScreen ? 1 : 1.8;
  // children titles are dimmed only when grandchildren titles are drawn over them,
  // otherwise they are the last titled layer and must be fully visible
  const fontOpacity = role === 1 && layersCount > 2 ? 0.2 : 1;
  const fontColor = ROLE_FONT_COLORS[role];
  const borderColor = ROLE_BORDER_COLORS[role];
  return {
    fontSize: fontSizeCf * ROLE_FONT_SIZES[role],
    fontOpacity,
    fontColor: `rgb(${fontColor},${fontColor},${fontColor})`,
    borderColor: `rgb(${borderColor},${borderColor},${borderColor})`
  };
}
