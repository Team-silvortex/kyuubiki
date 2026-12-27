"use client";

import type { DisplayTruss3dElement, DisplayTruss3dNode } from "@/components/workbench/workbench-viewport-core";

export type Truss3dReadoutStudyKind = "truss_3d" | "thermal_truss_3d" | "spring_3d";

export type Truss3dReadout =
  | { kind: "node"; title: string; lines: string[] }
  | { kind: "element"; title: string; lines: string[] }
  | null;

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
export type Truss3dLabel = Point & { id: string; index: number };

// Use projected LOD nodes, not labels: labels may be disabled or decimated.
// Keep the default corner when clear, then prefer covering ordinary geometry
// to hiding even one selected node. The lower left contains the axis legend.
export function placeTruss3dReadout(points: readonly {index:number;point:Point}[], clip: Rect,
  lines: number, selected: ReadonlySet<number>, primary: number | null): Rect {
  const width = 222, height = 28 + lines * 14;
  const left = clip.x + 20, right = clip.x + clip.width - width - 20;
  const top = clip.y + 36, bottom = clip.y + clip.height - height - 18;
  const middle = (top + bottom) / 2;
  let best = { x: right, y: bottom, width, height };
  let least = Infinity;
  const slots = [[right, bottom], [right, top], [left, top], [left + 96, bottom],
    [right, middle], [left, middle]];
  // A dense group can fill every corner. Only then use the reserved gap
  // between the title and projection legend, without changing the camera.
  if (selected.size > 1 && height <= 70) slots.push([clip.x + 264, clip.y - 52]);
  for (const [x, y] of slots) {
    if (y < clip.y && least <= points.length) break;
    let score = 0;
    for (const { point, index } of points) {
      if (point.x < x - 14 || point.x > x + width + 14 ||
          point.y < y - 14 || point.y > y + height + 14) continue;
      score += (index === primary || selected.has(index)) ? points.length + 1 : 1;
      if (score >= least) break;
    }
    if (score < least) {
      best = { x, y, width, height };
      if (score === 0) break;
      least = score;
    }
  }
  return best;
}

// Only the density-sampled labels plus the active node, never the full mesh.
export function placeTruss3dLabels(candidates: readonly Truss3dLabel[], clip: Rect, readout?: Rect) {
  const positions = new Map<number, Point & { anchor: "start" | "end" }>();
  const occupied = candidates.map(({ x, y }) => ({ left: x - 9, right: x + 9, top: y - 9, bottom: y + 9 }));
  occupied.push({ left: 64, right: 150, top: 310, bottom: 396 });
  if (readout) occupied.push({ left: readout.x - 4, right: readout.x + readout.width + 4,
    top: readout.y - 4, bottom: readout.y + readout.height + 4 });
  for (const node of candidates) {
    const width = 4 + 12 * node.id.length;
    for (const [dx, dy] of [[11, -12], [-11, -12], [11, 21], [-11, 21]]) {
      const x = node.x + dx, y = node.y + dy;
      const left = dx > 0 ? x : x - width, right = left + width;
      const top = y - 12, bottom = y + 4;
      if (left < clip.x + 4 || right > clip.x + clip.width - 4 ||
          top < clip.y + 28 || bottom > clip.y + clip.height - 4) continue;
      if (occupied.some(b => left < b.right && right > b.left && top < b.bottom && bottom > b.top)) continue;
      occupied.push({ left, right, top, bottom });
      positions.set(node.index, { x, y, anchor: dx > 0 ? "start" : "end" });
      break;
    }
  }
  return positions;
}

// Use the same six significant figures as the Harness. Three digits hid
// small load changes on opposite sides of a displacement limit.
export function formatReadoutMetric(value: number | undefined, digits = 3) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "--";
  const abs = Math.abs(value);
  if (abs >= 1e3 || (abs > 0 && abs < 1e-3)) return value.toExponential(5);
  const short = value.toFixed(digits);
  return Number(short) === value ? short : value.toPrecision(6);
}

function displacement(metres: number) {
  const si = `${formatReadoutMetric(metres)} m`;
  return metres >= 1e-6 && metres < 0.1 ? `${si} · ${(metres * 1000).toPrecision(6)} mm` : si;
}

// Fit complete values, including their units, in the existing 222-unit card.
function components(fields: string[], unit = "") {
  const lines: string[] = [];
  let current = "";
  for (const field of fields) {
    const next = current ? current + " · " + field : field;
    if (current && next.length + unit.length > 32) {
      lines.push(current + unit);
      current = field;
    } else current = next;
  }
  return [...lines, current + unit];
}

function nodeTitle(kind: Truss3dReadoutStudyKind, node: DisplayTruss3dNode) {
  return `${node.id} · ${kind === "spring_3d" ? "selected spring node" : kind === "thermal_truss_3d" ? "selected thermal node" : "selected node"}`;
}

function elementTitle(kind: Truss3dReadoutStudyKind, element: DisplayTruss3dElement) {
  return `${element.id} · ${kind === "spring_3d" ? "selected spring member" : kind === "thermal_truss_3d" ? "selected thermo member" : "selected member"}`;
}

export function buildNodeReadout(kind: Truss3dReadoutStudyKind, node: DisplayTruss3dNode, solved: boolean): Truss3dReadout {
  const lines = [];
  if (solved) {
    lines.push(
      `|u| ${displacement(Math.hypot(node.ux, node.uy, node.uz))}`,
      ...components([`ux ${formatReadoutMetric(node.ux)}`, `uy ${formatReadoutMetric(node.uy)}`, `uz ${formatReadoutMetric(node.uz)}`], " m"),
    );
  }
  lines.push(...components([`x ${formatReadoutMetric(node.x)}`, `y ${formatReadoutMetric(node.y)}`, `z ${formatReadoutMetric(node.z)}`], " m"));
  if (kind === "thermal_truss_3d") lines.push(`dT ${formatReadoutMetric(node.temperature_delta)} K`);
  return { kind: "node", title: nodeTitle(kind, node), lines };
}

export function buildElementReadout(kind: Truss3dReadoutStudyKind, element: DisplayTruss3dElement, solved: boolean): Truss3dReadout {
  const lines = [];
  const length = `L ${formatReadoutMetric(element.length)} m`;
  if (!solved) lines.push(length);
  else if (kind === "spring_3d") {
    // The shared line renderer stores spring extension (m) in the strain slot.
    lines.push(`force ${formatReadoutMetric(element.axial_force)} N`, `extension ${formatReadoutMetric(element.strain)} m`, length);
  } else {
    lines.push(`stress ${formatReadoutMetric(element.stress)} Pa`, `axial ${formatReadoutMetric(element.axial_force)} N`);
    if (kind === "thermal_truss_3d") {
      lines.push(
        ...components([length, `dT ${formatReadoutMetric(element.average_temperature_delta)} K`]),
        ...components([`thermal ${formatReadoutMetric(element.thermal_strain)}`, `mech ${formatReadoutMetric(element.mechanical_strain)}`]),
        `total ${formatReadoutMetric(element.total_strain)}`,
      );
    } else lines.push(...components([length, `strain ${formatReadoutMetric(element.strain)}`]));
  }
  return { kind: "element", title: elementTitle(kind, element), lines };
}

export function buildSelectionSummary(kind: Truss3dReadoutStudyKind, nodes: DisplayTruss3dNode[], solved: boolean): Truss3dReadout {
  const lines = [];
  if (solved && nodes.length) {
    let sum = 0, max = 0;
    for (const node of nodes) {
      const magnitude = Math.hypot(node.ux, node.uy, node.uz);
      sum += magnitude;
      max = Math.max(max, magnitude);
    }
    lines.push(`avg |u| ${displacement(sum / nodes.length)}`, `max |u| ${displacement(max)}`);
  }
  lines.push(`first ${nodes[0]?.id ?? "--"} · last ${nodes.at(-1)?.id ?? "--"}`);
  return {
    kind: "node",
    title: `${nodes.length} ${kind === "spring_3d" ? "spring" : kind === "thermal_truss_3d" ? "thermal" : ""} nodes selected`.replace("  ", " "),
    lines,
  };
}
