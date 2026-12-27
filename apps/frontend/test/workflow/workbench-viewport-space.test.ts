import assert from "node:assert/strict";
import test from "node:test";
import {
  fitLineViewport, toSvgPoint, fromSvgPoint, pointerToViewport,
} from "../../src/lib/workbench/viewport-space.ts";
import { frameBounds } from "../../src/components/workbench/model/hierarchy-frame.ts";

function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
}

test("pointer projection removes xMidYMid gutters in tall and wide SVG viewports", () => {
  for (const [width, height] of [[980, 800], [1200, 460], [490, 230], [173, 401]]) {
    const rect = { width, height, left: 37, top: 43 };
    const currentTarget = { getBoundingClientRect: () => rect };
    const scale = Math.min(width / 980, height / 460);
    const point = pointerToViewport({
      currentTarget,
      clientX: rect.left + (width - 980 * scale) / 2 + 174 * scale,
      clientY: rect.top + (height - 460 * scale) / 2 + 120 * scale,
    });
    close(point.x, 174);
    close(point.y, 120);
  }
});

test("draft, solved and framed member views use one physical scale and invert their own picks", () => {
  for (const kind of ["truss_2d", "thermal_truss_2d", "frame_2d", "thermal_frame_2d", "spring_2d"] as const) {
    for (const radians of [0, Math.PI / 2, -0.37]) {
      const c = Math.cos(radians), s = Math.sin(radians);
      const nodes = [[0, 0], [0, 0.19], [0.32, 0]].map(([x, y]) => ({
        x: 4 + c * x - s * y, y: -2 + s * x + c * y, ux: 0, uy: 0,
      }));
      const draft = fitLineViewport(kind, nodes)!;
      const solved = fitLineViewport(kind, nodes.map((n, i) => i === 2 ? { ...n, uy: -0.00045 } : n))!;
      assert.deepEqual(solved.bounds, draft.bounds);
      const [a, b, c1] = nodes.map(n => toSvgPoint(n, draft.bounds));
      close(Math.hypot(b.x - a.x, b.y - a.y) / Math.hypot(c1.x - a.x, c1.y - a.y), 190 / 320);

      for (const n of nodes) {
        for (const bounds of [draft.bounds, frameBounds(draft.bounds, [n])!]) {
          const spot = toSvgPoint(n, bounds);
          const picked = fromSvgPoint(spot, bounds);
          close(picked.x, n.x);
          close(picked.y, n.y);
        }
      }
    }
  }
});

test("screen CTM, not the enclosing rectangle, wins for a transformed canvas", () => {
  const target = {
    getScreenCTM: () => ({ a: 0, b: 2, c: -3, d: 0, e: 31, f: 27 }),
    getBoundingClientRect: (): never => { throw new Error("unexpected rectangle fallback"); },
  };
  const p = pointerToViewport({ currentTarget: target, clientX: 31 - 3 * 250, clientY: 27 + 2 * 71 });
  close(p.x, 71);
  close(p.y, 250);
});

test("incomplete, non-finite or unrelated models keep the caller's fallback frame", () => {
  const zero = { x: 0, y: 0, ux: 0, uy: 0 };
  assert.equal(fitLineViewport("truss_2d", []), null);
  assert.equal(fitLineViewport("truss_2d", [zero, zero]), null);
  assert.equal(fitLineViewport("truss_2d", [zero, { ...zero, x: Infinity }]), null);
  assert.equal(fitLineViewport("truss_3d", [zero, { ...zero, y: 1 }]), null);
});
