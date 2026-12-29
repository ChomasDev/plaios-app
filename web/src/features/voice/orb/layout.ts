export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

export interface Layout {
  origin: Point;
  diameter: number;
  positions: Point[];
  dock?: boolean;
}

const center = { x: 0, y: 0 };
const edge = 12;
const gap = 12;
const maxWidth = (items: Size[]) => Math.max(0, ...items.map(item => item.width));
const maxHeight = (items: Size[]) => Math.max(0, ...items.map(item => item.height));
const totalWidth = (items: Size[]) => items.reduce((sum, item) => sum + item.width, 0);

// Coordinates are relative to the centre of the space between the header and the input.
// Test actual footprints so long labels, additional OpenUI controls and rotation are safe.
function fits(area: Size, items: Size[], layout: Layout) {
  const { diameter, positions, origin } = layout;
  if (diameter < 68) return false;

  const boxes = items.map((item, index) => ({ ...item, ...positions[index] }));
  boxes.push({ ...origin, width: diameter + 18, height: diameter + 18 });

  return boxes.every((box, i) => {
    if (Math.abs(box.x) + box.width / 2 > area.width / 2 - 5) return false;
    if (Math.abs(box.y) + box.height / 2 > area.height / 2 - 5) return false;
    return boxes.slice(0, i).every(other =>
      2 * Math.abs(other.x - box.x) >= box.width + other.width + 2 * gap ||
      2 * Math.abs(other.y - box.y) >= box.height + other.height + 2 * gap);
  });
}

function landscape({ width, height }: Size, items: Size[], diameter: number): Layout {
  const half = width / 2 - edge;
  if (items.length === 1) {
    const [item] = items;
    const distance = (item.width + diameter) / 2 + Math.min(width * 0.1, 84);
    const x = (diameter - item.width) / 4 - distance / 2;
    const y = Math.min(20, (height - item.height) / 3);
    return { diameter, origin: { x, y: -y }, positions: [{ x: x + distance, y }] };
  }

  const side = Math.min(half - maxWidth(items) / 2, width * 0.286);
  const two = items.length === 2;
  const wing = (item: Size, x: number, y: number) => ({
    x: Math.sign(x) * Math.min(Math.abs(x), half - item.width / 2),
    y: Math.sign(y) * Math.max(0, Math.min(Math.abs(y), (height - item.height) / 2 - edge)),
  });

  if (two || items.length === 3) {
    const positions = [
      wing(items[0], -side, -height * (two ? 0.115 : 0.197)),
      wing(items[1], side * 1.035, height * (two ? 0.115 : -0.035)),
    ];
    if (two) return { diameter, origin: center, positions };

    const below = wing(items[2], -width * 0.087, Math.min(150, height * 0.333));
    const y = Math.min(-Math.min(23, height * 0.058), below.y - (items[2].height + diameter) / 2 - 23);
    return { diameter, origin: { x: 0, y }, positions: [...positions, below] };
  }

  const rows = Math.ceil(items.length / 2);
  const step = Math.min(175, (height - maxHeight(items) - 2 * edge) / (rows - 1), height / rows * 0.90);
  const positions = items.map((item, i) => {
    const direction = i % 2 ? 1 : -1;
    const row = Math.floor(i / 2) - (rows - 1) / 2;
    const reach = rows === 3 ? (row === 0 ? side * 1.15 : Math.max(side * 0.688, (diameter + item.width) / 2 + 37) + direction * row * 13)
      : side - direction * row * 26;
    return wing(item, direction * reach, row * step + direction * 11);
  });

  return { origin: center, diameter, positions };
}

// On a narrow landscape viewport the two sides can have quite different widths.
// Offset the centre rather than merging separate controls into a strip too early.
function columns({ width, height }: Size, items: Size[], target: number): Layout {
  const groups = [items.filter((_, i) => i % 2 === 0), items.filter((_, i) => i % 2 === 1)];
  const [left, right] = groups.map(maxWidth);
  const x = (left - right) / 2;
  const room = width - left - right - 2 * edge;
  const diameter = Math.min(target, room - 46);
  const reach = Math.min(room / 2, diameter / 2 + 76);
  const positions: Point[] = [];
  for (const [side, group] of groups.entries()) {
    const sign = side ? 1 : -1;
    const total = group.reduce((sum, item) => sum + item.height, 0);
    const between = Math.min(52, (height - total - 2 * edge) / Math.max(1, group.length - 1));
    let y = -(total + between * (group.length - 1)) / 2;
    if (group.length === 1) y += sign * Math.min(24, (height - total) / 4);
    for (const [i, size] of group.entries()) {
      positions[2 * i + side] = { x: x + sign * (reach + size.width / 2), y: y + size.height / 2 };
      y += size.height + between;
    }
  }
  return { origin: { x, y: 0 }, diameter, positions };
}

function portrait({ width, height }: Size, items: Size[], target: number): Layout {
  const split = Math.floor(items.length / 2);
  const top = items.slice(0, split);
  const bottom = items.slice(split);
  const above = maxHeight(top);
  const below = maxHeight(bottom);
  const sides = top.length ? 2 : 1;
  const space = height - above - below - edge * 2;
  const diameter = Math.min(target, space - (top.length ? 48 : 36));
  const room = (space - diameter) / sides;
  const distance = Math.min(61, Math.max(22, room * 0.69), height * 0.115);
  const y = (above - below - (top.length ? 0 : distance)) / 2;

  function row(group: Size[], direction: number): Point[] {
    const single = group.length === 1;
    const separation = group.length === 3 ? gap : Math.min(30, Math.max(gap, width - totalWidth(group) - 2 * edge));
    const spread = totalWidth(group) + (group.length - 1) * separation;
    const shift = single && top.length ? Math.min((width - spread) / 2 - edge, width * 0.126) : 0;
    let x = -spread / 2 + direction * shift;
    return group.map((item, index) => {
      const extra = room - distance + (maxHeight(group) - item.height) + 3;
      const swivel = single ? 0 : Math.min(38, Math.max(0, extra)) * (index % 2);
      const point = {
        x: x + item.width / 2,
        y: y + direction * (diameter / 2 + item.height / 2 + distance + swivel),
      };
      x += item.width + separation;
      return point;
    });
  }

  return { origin: { x: 0, y }, diameter, positions: [...row(top, -1), ...row(bottom, 1)] };
}

export function arrange(area: Size, items: Size[]): Layout {
  const limit = Math.min(area.width, area.height);
  if (!items.length) {
    return { origin: center, diameter: Math.min(178, limit * 0.43), positions: [] };
  }

  const target = Math.min(132, limit * 0.335);
  if (area.width > 480 || area.width > area.height * 1.38) {
    const wide = landscape(area, items, target);
    if (fits(area, items, wide)) return wide;
    if (items.length >= 2) {
      const narrow = columns(area, items, target);
      if (fits(area, items, narrow)) return narrow;
    }
  }
  const tall = portrait(area, items, target);
  if (fits(area, items, tall)) return tall;

  // A soft keyboard or many simultaneous requests can leave too little room to orbit.
  // Keep the entire set reachable by scrolling, without shrinking the touch controls.
  const body = Math.min(area.height * 0.80, maxHeight(items) + 8);
  return {
    diameter: Math.max(0, Math.min(target, area.height - body - 14)),
    origin: { x: 0, y: -body / 2 },
    positions: [],
    dock: true,
  };
}

// A large application gets the space to the right of the orb. On smaller
// screens its title moves beside the orb, leaving the full width for the app.
export function arrangeWindow(area: Size, expanded: boolean): Layout & {
  frame: Size;
  bar: number;
} {
  const { width, height } = area;
  if (!expanded && width >= 548) {
    const rail = Math.min(284, width * 0.27);
    const frame = {
      width: Math.round(width - rail - 18),
      height: Math.round(Math.min(height - 16, (width - rail) * 0.61 + 46)),
    };
    return {
      diameter: Math.min(138, rail * 0.53, height * 0.39),
      origin: { x: (rail - width) / 2, y: 0 },
      positions: [{ x: (rail - 18) / 2, y: 0 }],
      frame,
      bar: 0,
    };
  }

  const margin = expanded ? 6 : 12;
  const bar = Math.round(Math.min(expanded ? 64 : 98, Math.max(50, height * 0.22)));
  const available = height - bar - 12;
  const frame = {
    width: width - 2 * margin,
    height: Math.round(expanded ? available : Math.min(available, width * 0.91)),
  };
  return {
    diameter: bar * 0.60,
    origin: { x: margin + bar * 0.50 - width / 2, y: -frame.height / 2 },
    positions: [{ x: 0, y: bar / 2 }],
    frame,
    bar,
  };
}
