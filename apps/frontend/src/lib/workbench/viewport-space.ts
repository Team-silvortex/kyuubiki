import type { StudyKind } from "../api/study-types";

type Point = { x: number; y: number };
type LinePoint = Point & { ux: number; uy: number };

export type Bounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
};

export const VIEWPORT_CLIP = { x: 48, y: 76, width: 884, height: 340 };

const width = 980, height = 460;
export const viewportViewBox = `0 0 ${width} ${height}`;
const paddingX = 120, paddingY = 80;
const usableWidth = width - paddingX * 2, usableHeight = height - paddingY * 2;

// A displacement vector must not change direction to fill a wide or tall viewport.
export function equalAxisBounds(left: number, right: number, bottom: number, top: number, pad: number): Bounds {
  const dx = right - left, dy = top - bottom;
  const unit = Math.max((dx + 2 * pad) / usableWidth, (dy + 2 * pad) / usableHeight) || 1;
  const width = usableWidth * unit, height = usableHeight * unit;
  const minX = left + (dx - width) / 2, minY = bottom + (dy - height) / 2;
  return { minX, minY, maxX: minX + width, maxY: minY + height, width, height };
}

export function lineDeformationScale(span: number, peak: number) {
  const scale = peak > 0 ? span * 0.075 / peak : 1;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

// Unlike a drafting grid, a beam has no minimum 1 m extent or fixed origin.
export function fitBeamViewport(nodes: readonly Pick<LinePoint, "x" | "uy">[], beamPeak = 0) {
  let left = Infinity, right = -Infinity, peak = Number.isFinite(beamPeak) ? Math.abs(beamPeak) : 0;
  for (const node of nodes) {
    left = Math.min(left, node.x);
    right = Math.max(right, node.x);
    peak = Math.max(peak, Math.abs(node.uy));
  }
  const span = right - left;
  if (!(span > 0) || !Number.isFinite(span)) return null;
  return { bounds: equalAxisBounds(left, right, 0, 0, span * 0.1), scale: lineDeformationScale(span, peak) };
}

// Reserve room on every side for the largest displacement, including lateral motion.
export function fitTrussResult(nodes: readonly Pick<LinePoint, "x" | "y" | "ux" | "uy">[]) {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity, peak = 0;
  for (const node of nodes) {
    left = Math.min(left, node.x);
    right = Math.max(right, node.x);
    bottom = Math.min(bottom, node.y);
    top = Math.max(top, node.y);
    peak = Math.max(peak, Math.hypot(node.ux, node.uy));
  }
  const span = Math.max(right - left, top - bottom);
  if (!(span > 0) || !Number.isFinite(span) || !Number.isFinite(peak)) return null;
  return { bounds: equalAxisBounds(left, right, bottom, top, span * 0.1), scale: lineDeformationScale(span, peak) };
}

export function fitLineViewport(kind: StudyKind, nodes: readonly LinePoint[], beamPeak?: number) {
  switch (kind) {
    case "beam_1d":
    case "thermal_beam_1d":
    case "heat_bar_1d":
      return fitBeamViewport(nodes, beamPeak);
    case "truss_2d":
    case "thermal_truss_2d":
    case "frame_2d":
    case "thermal_frame_2d":
    case "spring_2d":
      return fitTrussResult(nodes);
    default:
      return null;
  }
}

export function toSvgX(x: number, bounds: Bounds) {
  return paddingX + ((x - bounds.minX) / bounds.width) * usableWidth;
}

export function toSvgPoint(node: Point, bounds: Bounds) {
  return {
    x: toSvgX(node.x, bounds),
    y: height - paddingY - ((node.y - bounds.minY) / bounds.height) * usableHeight,
  };
}

// Clamp in the model area, not in screen pixels. Quantization belongs to the editor.
export function fromSvgPoint(point: Point, bounds: Bounds) {
  const x = Math.min(Math.max((point.x - paddingX) / usableWidth, 0), 1);
  const y = Math.min(Math.max((height - paddingY - point.y) / usableHeight, 0), 1);
  return { x: bounds.minX + x * bounds.width, y: bounds.minY + y * bounds.height };
}

type Pointer = {
  clientX: number;
  clientY: number;
  currentTarget: {
    getScreenCTM?: () => Pick<DOMMatrix, "a" | "b" | "c" | "d" | "e" | "f"> | null;
    getBoundingClientRect: () => Pick<DOMRect, "left" | "top" | "width" | "height">;
  };
};

export function pointerToViewport({ currentTarget, clientX, clientY }: Pointer): Point {
  const matrix = currentTarget.getScreenCTM?.();
  if (matrix) {
    const { a, b, c, d, e, f } = matrix;
    const det = a * d - b * c;
    if (det && Number.isFinite(det)) {
      const x = clientX - e, y = clientY - f;
      return { x: (d * x - c * y) / det, y: (a * y - b * x) / det };
    }
  }
  // Detached/test SVGs may lack a CTM. Match the SVG default xMidYMid meet.
  const rect = currentTarget.getBoundingClientRect();
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!(scale > 0)) return { x: width / 2, y: height / 2 };
  return {
    x: width / 2 + (clientX - rect.left - rect.width / 2) / scale,
    y: height / 2 + (clientY - rect.top - rect.height / 2) / scale,
  };
}
