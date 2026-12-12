import type { Bounds } from "../workbench-viewport-core";
import type { ViewTarget } from "./workbench-model-inspection";

type Connectivity = { node_i: number; node_j: number; node_k?: number; node_l?: number };
type Point = { x: number; y: number };

// Resolve by model index, never by a filtered row position or a visible LOD offset.
export function targetNodes<T extends Point>(target: ViewTarget, nodeAt: (i: number) => T | undefined | null,
  elementAt: (i: number) => Connectivity | undefined | null): T[] {
  const indices = new Set<number>();
  for (const index of target.indices) {
    if (target.kind === "node") indices.add(index);
    else {
      const member = elementAt(index);
      if (!member) return [];
      indices.add(member.node_i).add(member.node_j);
      if (member.node_k != null) indices.add(member.node_k);
      if (member.node_l != null) indices.add(member.node_l);
    }
  }
  const nodes: T[] = [];
  for (const index of indices) {
    const node = nodeAt(index);
    if (!node) return [];
    nodes.push(node);
  }
  return nodes;
}

export function frameBounds(bounds: Bounds, points: Point[]): Bounds | null {
  if (!points.length || !(bounds.width > 0 && bounds.height > 0)) return null;
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  // Keep the existing axis proportions, padding and glyph sizes, even for a single node.
  const scale = Math.max(0.25, (right - left) / bounds.width, (top - bottom) / bounds.height);
  const width = bounds.width * scale, height = bounds.height * scale;
  const minX = left + (right - left - width) / 2;
  const minY = bottom + (top - bottom - height) / 2;
  return { minX, minY, maxX: minX + width, maxY: minY + height, width, height };
}
