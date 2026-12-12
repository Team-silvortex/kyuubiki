import { VIEWPORT_CLIP } from "./workbench-viewport-core";

type Point = { x: number; y: number };

// Keep the fitted 2D map and its inverse intact. Nodes at y=80 also need
// space for labels, support marks and upward arrows above the model bounds.
export function Viewport2dClip({ id }: { id: string }) {
  const extra = 32;
  return <clipPath id={id}>
    <rect {...VIEWPORT_CLIP} y={VIEWPORT_CLIP.y - extra} height={VIEWPORT_CLIP.height + extra} />
  </clipPath>;
}

export function renderSupportGlyph({ x, y }: Point, node: { fix_x?: boolean; fix_y?: boolean }, key: string) {
  if (!node.fix_x && !node.fix_y) return null;
  return <g key={key} className="support-glyph" pointerEvents="none">
    {node.fix_y && <line x1={x - 12} y1={y + 14} x2={x + 12} y2={y + 14} />}
    {node.fix_x && <line x1={x - 14} y1={y - 12} x2={x - 14} y2={y + 12} />}
  </g>;
}

export function renderLoadGlyph({ x, y }: Point, node: { load_x?: number; load_y?: number }, key: string) {
  const { load_x: fx = 0, load_y: fy = 0 } = node;
  if ((!fx && !fy) || !Number.isFinite(fx) || !Number.isFinite(fy)) return null;
  // Fixed length indicates direction only. SVG's y-axis points down.
  const angle = Math.atan2(-fy, fx) * 180 / Math.PI;
  return <path key={key} className="load-glyph" pointerEvents="none"
    transform={`translate(${x} ${y}) rotate(${angle})`}
    d="M9 -1.5H22V-5L32 0 22 5V1.5H9Z" />;
}
