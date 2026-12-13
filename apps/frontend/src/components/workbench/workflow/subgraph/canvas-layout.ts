import type { WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port } from "@/lib/api/workflow-types";
import { portKey, type Index, type Direction } from "./model";

export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type Tile = Rect & {
  id: string; label: string; kind: string; inputs: Port[]; outputs: Port[]; boundary?: Direction;
};
export const tileWidth = 204;
export const pinY = (row: number) => 65 + row * 25;

export function selectionRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function boxSelection(tiles: Tile[], box: Rect) {
  return tiles.filter((t) => t.kind !== "input" && t.kind !== "output"
    && t.x < box.x + box.width && t.x + t.width > box.x
    && t.y < box.y + box.height && t.y + t.height > box.y).map((tile) => tile.id);
}

export function layout(graph: Graph, index: Index, scope?: string) {
  const order = new Map<string, number>();
  graph.nodes.forEach(({ id }, i) => {
    const visible = index.visible(id, scope);
    if (visible && !order.has(visible)) order.set(visible, i);
  });
  const ids = [...index.members(scope)].sort((a, b) => order.get(a)! - order.get(b)!);
  const boundary = index.groups.get(scope ?? "");
  const terminals = new Map<string, Direction>();
  const links: Array<{ id: string; a: string; b: string; from: string; to: string }> = [];
  // These two display-only terminals name the enclosing group's interface.
  // They do not allocate executable nodes or duplicate the parent's wires.
  if (boundary) {
    for (const direction of ["inputs", "outputs"] as const) {
      if (!boundary[direction].length) continue;
      let id = "interface:" + direction;
      while (index.nodes.has(id) || index.groups.has(id)) id += "_";
      terminals.set(id, direction);
      ids.push(id);
      for (const port of boundary[direction]) {
        const endpoint = index.visible(port.node, scope)!;
        const [a, b] = direction === "inputs" ? [id, endpoint] : [endpoint, id];
        links.push({ id: JSON.stringify([direction, port.name]), a, b, from: portKey(port), to: portKey(port) });
      }
    }
  }
  for (const edge of graph.edges ?? []) {
    const a = index.visible(edge.from.node, scope);
    const b = index.visible(edge.to.node, scope);
    if (!a || !b || a === b) continue;
    links.push({ a, b, id: edge.id, from: portKey(edge.from), to: portKey(edge.to) });
  }
  const depths = new Map(ids.map((id) => [id, 0]));
  const degrees = new Map(ids.map((id) => [id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const { a, b } of links) {
    if (!outgoing.has(a)) outgoing.set(a, []);
    outgoing.get(a)!.push(b);
    degrees.set(b, degrees.get(b)! + 1);
  }
  const queue = ids.filter((id) => !degrees.get(id));
  for (const a of queue) {
    for (const b of outgoing.get(a) ?? []) {
      depths.set(b, Math.max(depths.get(b)!, depths.get(a)! + 1));
      degrees.set(b, degrees.get(b)! - 1);
      if (!degrees.get(b)) queue.push(b);
    }
  }
  const bottoms = new Map<number, number>();
  const pins = { inputs: new Map<string, Point>(), outputs: new Map<string, Point>() };
  let width = 0, height = 0;
  const tiles: Tile[] = ids.map((id) => {
    const group = index.groups.get(id), node = index.nodes.get(id);
    const depth = depths.get(id)!;
    const x = 36 + depth * (tileWidth + 66), y = bottoms.get(depth) ?? 42;
    const side = terminals.get(id);
    const inputs = side === "outputs" ? boundary!.outputs : index.ports(id, "inputs");
    const outputs = side === "inputs" ? boundary!.inputs : index.ports(id, "outputs");
    const h = 65 + 25 * Math.max(1, inputs.length, outputs.length);
    bottoms.set(depth, y + h + 32);
    width = Math.max(width, x + tileWidth + 42);
    height = Math.max(height, y + h + 42);
    inputs.forEach((p, i) => pins.inputs.set(JSON.stringify([id, portKey(p)]), { x, y: y + pinY(i) }));
    outputs.forEach((p, i) => pins.outputs.set(JSON.stringify([id, portKey(p)]), { x: x + tileWidth, y: y + pinY(i) }));
    return { id, x, y, width: tileWidth, height: h, label: group?.name ?? id, boundary: side,
      kind: side ? (side === "inputs" ? "input" : "output") : group ? "subgraph" : node!.kind, inputs, outputs };
  });
  const wires = links.flatMap(({ a, b, id, from, to }) => {
    const p = pins.outputs.get(JSON.stringify([a, from])), q = pins.inputs.get(JSON.stringify([b, to]));
    if (!p || !q) return [];
    const dx = Math.max(28, (q.x - p.x) / 2);
    const path = `M${p.x},${p.y} C${p.x + dx},${p.y} ${q.x - dx},${q.y} ${q.x},${q.y}`;
    return [{ id, a, b, path, midpoint: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } }];
  });
  return { tiles, wires, width, height };
}
