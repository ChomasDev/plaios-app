/** Where canvas cards go, and how much to zoom so that all of them fit on screen. */

export interface Box { width: number; height: number }
export interface Placed { x: number; y: number; z: number; hidden: boolean }
export interface Layout { placed: Placed[]; columns: number }
export interface Area { width: number; height: number }
export interface Fit { zoom: number; offsetX: number; offsetY: number; contentWidth: number; contentHeight: number }

export const GAP = 28;
export const PERSPECTIVE = 1600;

/** Enough columns that the cards fill the free area's shape; one on a phone. */
export function columnCount(count: number, area: Area): number {
  if (count <= 1 || area.width < 640) return 1;
  // A typical card is about 380 × 220, so a row of them is wider than a column of them is tall.
  const columns = Math.round(Math.sqrt(count * (area.width / Math.max(1, area.height)) * 0.58));
  return Math.min(Math.max(columns, 2), Math.min(count, 5));
}

/** Column indexes from the middle outwards: 4 columns give [1, 2, 0, 3]. */
export function centreFirst(columns: number): number[] {
  const middle = (columns - 1) / 2;
  return Array.from({ length: columns }, (_, index) => index).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || a - b);
}

/**
 * Truffle-style columns: each card, in order of relevance, goes to the shortest column, the middle one winning ties,
 * so the most relevant cards sit in the centre and in front. Empty cards (height 0) take no room.
 */
export function masonry(boxes: readonly Box[], columns: number): Layout {
  const order = centreFirst(columns);
  const heights = Array<number>(columns).fill(0);
  const widths = Array<number>(columns).fill(0);
  const column = boxes.map((box) => {
    if (box.height <= 0) return -1;
    const target = order.reduce((best, index) => heights[index]! < heights[best]! ? index : best, order[0]!);
    heights[target]! += (heights[target] ? GAP : 0) + box.height;
    widths[target] = Math.max(widths[target]!, box.width);
    return target;
  });

  const used = widths.map((width) => width > 0 ? width : 0);
  const total = used.reduce((sum, width) => sum + width, 0) + GAP * Math.max(0, used.filter(Boolean).length - 1);
  const centres: number[] = [];
  let left = -total / 2;
  for (const width of used) {
    centres.push(left + width / 2);
    if (width) left += width + GAP;
  }

  const cursor = heights.map((height) => -height / 2);
  const placed = boxes.map((box, index) => {
    const target = column[index]!;
    if (target < 0) return { x: 0, y: 0, z: 0, hidden: true };
    const y = cursor[target]! + box.height / 2;
    cursor[target]! += box.height + GAP;
    return { x: Math.round(centres[target]!), y: Math.round(y), z: depthAt(index), hidden: false };
  });
  return { placed, columns };
}

/** The first card comes forward a little; later ones step back, so depth follows relevance. */
export function depthAt(index: number): number {
  return index === 0 ? 60 : Math.max(-120, 30 - index * 18);
}

/** Zoom (never above 1) and centring offset that put every visible card, as perspective draws it, inside `area`. */
export function fitTo(layout: Layout, boxes: readonly Box[], area: Area, minZoom = 0.3): Fit {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  layout.placed.forEach((spot, index) => {
    if (spot.hidden) return;
    const box = boxes[index]!;
    const scale = PERSPECTIVE / (PERSPECTIVE - spot.z);
    minX = Math.min(minX, (spot.x - box.width / 2) * scale);
    maxX = Math.max(maxX, (spot.x + box.width / 2) * scale);
    minY = Math.min(minY, (spot.y - box.height / 2) * scale);
    maxY = Math.max(maxY, (spot.y + box.height / 2) * scale);
  });
  if (minX === Infinity) return { zoom: 1, offsetX: 0, offsetY: 0, contentWidth: 0, contentHeight: 0 };
  const contentWidth = maxX - minX;
  const contentHeight = maxY - minY;
  const zoom = Math.max(minZoom, Math.min(1, area.width / contentWidth, area.height / contentHeight));
  return { zoom, offsetX: -(minX + maxX) / 2, offsetY: -(minY + maxY) / 2, contentWidth, contentHeight };
}

export interface Bend { rotateX: number; rotateY: number; z: number; scale: number }

/**
 * Fisheye globe: a card at screen offset (sx, sy) from the centre of the area turns away and sinks back
 * the further out it sits, like paper wrapped on a sphere. Panning moves cards across it, so they warp as they go.
 */
export function bendAt(sx: number, sy: number, area: Area): Bend {
  const nx = Math.max(-1.6, Math.min(1.6, sx / Math.max(1, area.width / 2)));
  const ny = Math.max(-1.6, Math.min(1.6, sy / Math.max(1, area.height / 2)));
  const reach = nx * nx + ny * ny;
  return {
    rotateY: nx * 14,
    rotateX: -ny * 9,
    z: -reach * 70,
    scale: 1 - Math.min(0.12, reach * 0.05),
  };
}
