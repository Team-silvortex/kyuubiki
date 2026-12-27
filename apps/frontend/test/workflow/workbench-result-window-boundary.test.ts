import test from "node:test";
import assert from "node:assert/strict";

import { resolveResultWindowStudyKind } from "../../src/components/workbench/workbench-result-window-kind.ts";
import {
  chunkCacheKey,
  clampChunkOffset,
  computeResultWindowSize,
  computeVisibleResultWindowOffset,
  previousChunkOffset,
  resultWindowJumps,
  spatialSelectionGeometry,
  RESULT_WINDOW_BASE_SIZE,
  RESULT_WINDOW_CACHE_LIMIT,
  writeChunkCache,
} from "../../src/lib/workbench/result-window.ts";

test("spatial selection includes real one-hop neighbors without changing the confirmed table", () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({ index, id: "n" + index }));
  const elements = Array.from({ length: 9 }, (_, index) =>
    ({ index, node_i: index, node_j: index + 1, stress: 1000 + index }));
  const saved = { nodes, elements };
  const page = {
    jobId: "one", studyKind: "truss_3d" as const, nodes: nodes.slice(0, 2), geometryNodes: nodes.slice(0, 3),
    elements: elements.slice(0, 2), totalNodes: 10, totalElements: 9, offset: 0, limit: 2,
  };
  const original = structuredClone(page);
  const budget = { nodes: 8, elements: 7 };
  const context = spatialSelectionGeometry(page, saved, [1, 7, 8, 7], budget)!;
  assert.deepEqual(context.nodes.map(n => n.index), [0, 1, 2, 6, 7, 8, 9]);
  assert.deepEqual(context.elements.map(e => e.index), [0, 1, 6, 7, 8]);
  assert.equal(context.elements[3], elements[7]);
  assert.equal(spatialSelectionGeometry(page, saved, [], budget), undefined);
  assert.equal(spatialSelectionGeometry(page, saved, [1], budget), undefined);
  assert.equal(spatialSelectionGeometry(page, { ...saved, elements: elements.slice(1) }, [8], budget), undefined);
  assert.equal(spatialSelectionGeometry(page, saved, [NaN, -1, 10], budget), undefined);
  assert.deepEqual(page, original);
});

test("spatial member selection respects its cap and cannot reuse the previous solution", () => {
  const nodes = Array.from({ length: 14 }, (_, index) => ({ index }));
  const elements = Array.from({ length: 13 }, (_, index) =>
    ({ index, node_i: 0, node_j: index + 1, force: -10 }));
  const page = {
    jobId: "star", studyKind: "spring_3d" as const, nodes: nodes.slice(0, 2),
    elements: elements.slice(0, 1), totalNodes: nodes.length, totalElements: elements.length, offset: 0, limit: 1,
  };
  const budget = { nodes: 5, elements: 4 };
  const first = spatialSelectionGeometry(page, { nodes, elements }, [0], budget)!;
  assert.deepEqual(first.elements.map(e => e.index), [0, 1, 2, 3]);
  assert.deepEqual(first.nodes.map(n => n.index), [0, 1, 2, 3, 4]);
  const changed = elements.map(e => ({ ...e, force: 22 }));
  const next = spatialSelectionGeometry({ ...page, jobId: "edited", elements: changed.slice(0, 1) },
    { nodes, elements: changed }, [0], budget)!;
  assert.ok(next.elements.every(e => e.force === 22));
});

function guards(overrides: Record<string, () => boolean> = {}) {
  return {
    isAxialResult: () => false,
    isTrussResult: () => false,
    isHeatBar1dResult: () => false,
    isElectrostaticPlaneQuad2dResult: () => false,
    isElectrostaticPlaneTriangle2dResult: () => false,
    isHeatPlaneQuad2dResult: () => false,
    isHeatPlaneTriangle2dResult: () => false,
    isThermalBar1dResult: () => false,
    isThermalBeam1dResult: () => false,
    isThermalFrame2dResult: () => false,
    isThermalTruss2dResult: () => false,
    isThermalTruss3dResult: () => false,
    isTruss3dResult: () => false,
    isSpring1dResult: () => false,
    isSpring2dResult: () => false,
    isSpring3dResult: () => false,
    isBeam1dResult: () => false,
    isTorsion1dResult: () => false,
    isFrame2dResult: () => false,
    ...overrides,
  };
}

test("result window preserves the authoritative non-axial study kind", () => {
  const broadTrussGuard = guards({ isTrussResult: () => true });

  for (const studyKind of [
    "heat_bar_1d",
    "thermal_frame_2d",
    "spring_2d",
    "plane_quad_2d",
    "thermal_plane_triangle_2d",
  ] as const) {
    assert.equal(resolveResultWindowStudyKind({}, studyKind, broadTrussGuard), studyKind);
  }
});

test("result window fallback prefers a specific 3D spring guard over broad truss shape", () => {
  const detected = resolveResultWindowStudyKind({}, "axial_bar_1d", guards({
    isTruss3dResult: () => true,
    isSpring3dResult: () => true,
  }));

  assert.equal(detected, "spring_3d");
});

test("a partially overlapping last window stays reachable after the next render", () => {
  assert.equal(clampChunkOffset(260, 500, 240), 260);
  assert.equal(previousChunkOffset(260, 500, 240), 240);
  assert.equal(previousChunkOffset(240, 500, 240), 0);
  assert.equal(previousChunkOffset(480, 720, 240), 240);
  assert.equal(computeVisibleResultWindowOffset(500, 240, 980, 1020, 2000), 260);
  for (const limit of [120, 240, 720, 1000]) {
    for (const total of [401, 500, 721, 960, 961, 2120, 20003, 1_000_001]) {
      const last = Math.max(0, total - limit);
      assert.equal(clampChunkOffset(last, total, limit), last);
      for (const offset of [0, total / 2, total - limit, total]) {
        const next = clampChunkOffset(offset, total, limit);
        assert.equal(clampChunkOffset(next, total, limit), next);
      }
    }
  }
});

test("jump labels retain the endpoints even if 75% snaps to the tail", () => {
  const labels = { jumpStart: "start", jumpQuarter: "25", jumpMid: "50", jumpThreeQuarter: "75", jumpEnd: "end" };
  assert.deepEqual(resultWindowJumps(500, 240, labels), [
    { label: "start", offset: 0 }, { label: "50", offset: 240 }, { label: "end", offset: 260 },
  ]);
  for (const total of [241, 401, 480, 501, 1440, 5000, 1_000_001]) {
    const jumps = resultWindowJumps(total, 240, labels);
    assert.equal(jumps[0].label, "start");
    assert.deepEqual(jumps.at(-1), { label: "end", offset: total - 240 });
    assert.ok(jumps.every((jump, i) => !i || jumps[i - 1].offset < jump.offset));
  }
});

test("result window math stays finite for invalid runtime dimensions", () => {
  assert.equal(computeResultWindowSize(1_000, Number.NaN), RESULT_WINDOW_BASE_SIZE);
  assert.equal(clampChunkOffset(100, 1_000, 0), 0);
  assert.equal(clampChunkOffset(Number.NaN, 1_000, 240), 0);
  assert.ok(Number.isFinite(computeVisibleResultWindowOffset(1_000, 0, 0, Number.NaN, Number.NaN)));
});

test("result chunk cache keys cannot collide across delimited backend and job IDs", () => {
  assert.notEqual(
    chunkCacheKey("backend:a", "job", "nodes", 0, 100),
    chunkCacheKey("backend", "a:job", "nodes", 0, 100),
  );
});

test("result chunk cache evicts an empty oldest key instead of exceeding its limit", () => {
  const payload = {
    job_id: "job",
    items: [],
    kind: "nodes",
    limit: 1,
    offset: 0,
    returned: 0,
    total: 0,
  } as never;
  const cache = new Map<string, never>();
  cache.set("", payload);
  for (let index = 1; index < RESULT_WINDOW_CACHE_LIMIT; index += 1) {
    cache.set(`key-${index}`, payload);
  }

  writeChunkCache(cache, "newest", payload);

  assert.equal(cache.size, RESULT_WINDOW_CACHE_LIMIT);
  assert.equal(cache.has(""), false);
});
