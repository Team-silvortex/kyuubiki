import type { Surface, Vec } from "./solid";

export type Camera = { yaw: number; pitch: number; zoom: number };
export const home: Camera = { yaw: 0.63, pitch: 0.48, zoom: 1 };
export const stops = ["#5a79ed", "#26bcdf", "#57d4ad", "#eed462", "#ff7859"];
const colors = stops.map(stop => [1, 3, 5].map(i => parseInt(stop.slice(i, i + 2), 16)));
const palette = Array.from({ length: 256 }, (_, i) => {
  const t = i / 255 * (colors.length - 1);
  const k = Math.min(Math.floor(t), colors.length - 2);
  return colors[k].map((start, j) => start + (t - k) * (colors[k + 1][j] - start));
});

function rotation({ yaw, pitch }: Camera) {
  const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(pitch), v = Math.sin(pitch);
  return ([x, y, z]: Vec): Vec => [
    x * c + y * s,
    (x * s - y * c) * v - z * u,
    (x * s - y * c) * u + z * v,
  ];
}

function project(mesh: Surface, view: Camera, width: number, height: number) {
  const pixels = mesh.positions.map(rotation(view));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of pixels) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const scale = Math.min(width * 0.81 / (right - left), height * 0.81 / (bottom - top)) * view.zoom;
  for (const p of pixels) {
    p[0] = width / 2 + scale * (p[0] - (left + right) / 2);
    p[1] = height / 2 + scale * (p[1] - (top + bottom) / 2);
  }
  return pixels;
}

// A small orthographic depth buffer also works in WebViews without GPU access.
// Subdivide neither the model nor its values: displacement is linear on each
// exposed P1 face; a cell stress is constant, even across a sharp jump.
export function rasterize(mesh: Surface, view: Camera, width: number, height: number,
  rgba: Uint8ClampedArray, depth: Float32Array) {
  rgba.fill(0);
  depth.fill(-Infinity);
  const projected = project(mesh, view, width, height);
  const { nodal, values, min, max } = mesh;
  const indices = values.map(v => max === min ? 127 : (v - min) / (max - min) * 255);
  let budget = 12_000_000;
  const stroke = Math.max(0.42, height / 500);
  for (const { nodes: [a, b, c], cell } of mesh.faces) {
    const [ax, ay, az] = projected[a], [bx, by, bz] = projected[b], [cx, cy, cz] = projected[c];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
    const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)));
    const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy)));
    if (x0 > x1 || y0 > y1) continue;
    budget -= (x1 - x0 + 1) * (y1 - y0 + 1);
    if (budget < 0) return false;
    const w = stroke / Math.abs(det);
    const ea = w * Math.hypot(bx - cx, by - cy), eb = w * Math.hypot(cx - ax, cy - ay);
    const ec = w * Math.hypot(ax - bx, ay - by);
    const va = indices[nodal ? a : cell], vb = indices[nodal ? b : cell], vc = indices[nodal ? c : cell];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
        const q = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
        const r = 1 - p - q;
        if (p < -1e-9 || q < -1e-9 || r < -1e-9) continue;
        const i = y * width + x, z = p * az + q * bz + r * cz;
        if (depth[i] >= z) continue;
        depth[i] = z;
        const color = palette[Math.round(p * va + q * vb + r * vc)];
        const line = p < ea || q < eb || r < ec;
        const k = i * 4;
        rgba[k] = line ? 35 : color[0];
        rgba[k + 1] = line ? 51 : color[1];
        rgba[k + 2] = line ? 68 : color[2];
        rgba[k + 3] = 255;
      }
    }
  }
  return true;
}

export function drawAxes(ctx: CanvasRenderingContext2D, view: Camera, ratio: number) {
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.translate(32, ctx.canvas.height / ratio - 32);
  ctx.font = "bold 10px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const rotate = rotation(view);
  const axes: Vec[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  axes.forEach((dir, i) => {
    const [x, y] = rotate(dir);
    ctx.strokeStyle = ctx.fillStyle = ["#ff927a", "#91ddbc", "#82c4ff"][i];
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(17 * x, 17 * y);
    ctx.stroke();
    ctx.fillText("XYZ"[i], 24 * x, 24 * y);
  });
  ctx.restore();
}
