import test from "node:test";
import assert from "node:assert/strict";

import { createResultBackendService, resultPageSize } from "../../src/lib/workbench/result-backend-service-core.ts";
import { chunkCacheKey, loadResultWindow } from "../../src/lib/workbench/result-window.ts";
import type { ResultChunkKind, ResultChunkPayload } from "../../src/lib/api/security-results-types.ts";

test("result backend service forwards chunk requests through transport", async () => {
  const calls: string[] = [];
  const service = createResultBackendService({
    backendId: "mock-backend",
    fetchChunk: async <TItem>(
      jobId: string,
      kind: ResultChunkKind,
      options: { limit?: number; offset?: number },
    ) => {
      calls.push(`${jobId}:${kind}:${options.offset}:${options.limit}`);
      return {
        job_id: jobId,
        items: [{ id: "n1" }],
        kind,
        limit: options.limit ?? 0,
        offset: options.offset ?? 0,
        returned: 1,
        total: 51,
      } as ResultChunkPayload<TItem>;
    },
  });

  const chunk = await service.fetchChunk({
    jobId: "job-1",
    kind: "nodes",
    limit: 25,
    offset: 50,
  });

  assert.equal(service.backendId, "mock-backend");
  assert.deepEqual(calls, ["job-1:nodes:50:25"]);
  assert.deepEqual(chunk.items, [{ id: "n1" }]);
});

test("result page metadata must match the request before reaching the window cache", async () => {
  const request = { jobId: "job-1", kind: "nodes" as const, offset: 240, limit: 240 };
  const expected = { job_id: "job-1", kind: "nodes" as const, offset: 240, limit: 240,
    total: 242, returned: 2, items: [{ index: 240 }, { index: 241 }] };
  const serve = (value: unknown) => createResultBackendService({
    backendId: "isolated",
    fetchChunk: async <TItem>() => value as ResultChunkPayload<TItem>,
  }).fetchChunk(request);
  for (const bad of [
    { job_id: "old" }, { kind: "elements" }, { offset: 0 }, { limit: 241 },
    { total: -1 }, { total: 0.5 }, { returned: 1 }, { items: null }, { items: [] },
    { returned: 1, items: [{}] }, { total: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    await assert.rejects(serve({ ...expected, ...bad }), /result chunk/, JSON.stringify(bad));
  }
  assert.deepEqual(await serve(expected), expected);
  const empty = { ...expected, total: 220, offset: 220, items: [], returned: 0 };
  assert.deepEqual(await serve(empty), empty, "a shorter collection clamps at its own end");
});

test("an interrupted or inconsistent page never caches one side of a model", async () => {
  const cache = new Map<string, ResultChunkPayload<Record<string, unknown>>>();
  const page = { jobId: "paired", offset: 240, limit: 240, totalNodes: 241, totalElements: 220, studyKind: "truss_2d" as const };
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  let calls = 0, current = true, changed = false;
  const service = createResultBackendService({
    backendId: "isolated",
    fetchChunk: async <TItem>(job_id: string, kind: ResultChunkKind) => {
      calls++;
      if (kind === "elements") await delay;
      const total = kind === "nodes" ? 241 : changed ? 219 : 220;
      const items = kind === "nodes" ? [{ index: 240 }] : [];
      return { job_id, kind, total, items, returned: items.length,
        offset: Math.min(total, 240), limit: 240 } as ResultChunkPayload<TItem>;
    },
  });
  const load = () => loadResultWindow(service, cache, page, () => current);
  const abandoned = load();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.equal(cache.size, 0);
  current = false;
  release();
  assert.equal(await abandoned, null);
  assert.equal(cache.size, 0);

  current = true;
  changed = true;
  await assert.rejects(load(), /total changed/);
  assert.equal(cache.size, 0);
  changed = false;
  const confirmed = await load();
  assert.deepEqual(confirmed, { ...page, nodes: [{ index: 240 }], elements: [] });
  assert.equal(cache.size, 2);
  assert.deepEqual(await load(), confirmed);
  assert.equal(calls, 6, "a repeated confirmed window uses both cached collections");
});

test("a valid page boundary may need an extra endpoint, never extra table rows", async () => {
  const saved = {
    nodes: Array.from({ length: 6 }, (_, index) => ({ index, id: "n" + index, temperature: 10 * index })),
    elements: Array.from({ length: 5 }, (_, index) => ({ index, id: "e" + index, node_i: index, node_j: index + 1 })),
  };
  const page = { jobId: "band", offset: 2, limit: 2, totalNodes: 6, totalElements: 5, studyKind: "heat_bar_1d" as const };
  const cache = new Map<string, ResultChunkPayload<Record<string, unknown>>>();
  const read = (data: typeof saved) => loadResultWindow(createResultBackendService({
    backendId: "band",
    fetchChunk: async <TItem>(job_id: string, kind: ResultChunkKind) => {
      const items = data[kind].slice(2, 4);
      return { job_id, kind, total: data[kind].length, offset: 2, limit: 2, returned: 2, items: items as TItem[] };
    },
  }), cache, page, () => true, saved);

  for (const change of [
    (d: typeof saved) => { d.nodes[2] = d.nodes[0]; },
    (d: typeof saved) => { d.nodes[2].id = "different"; },
    (d: typeof saved) => { d.nodes[2].temperature += 0.05; },
    (d: typeof saved) => { d.nodes[3].temperature = NaN; },
    (d: typeof saved) => { Object.assign(d.elements[2], { stress: 888 }); },
    (d: typeof saved) => { d.elements[3].node_j = 0; },
    (d: typeof saved) => { d.elements.reverse(); },
  ]) {
    const bad = structuredClone(saved);
    change(bad);
    await assert.rejects(read(bad), /different model row/);
    assert.equal(cache.size, 0);
  }
  saved.elements[3].node_j = 7;
  await assert.rejects(read(saved), /endpoint/);
  assert.equal(cache.size, 0);
  saved.elements[3].node_j = 4;
  const confirmed = await read(structuredClone(saved));
  assert.deepEqual(confirmed?.nodes.map(n => n.index), [2, 3]);
  assert.deepEqual(confirmed?.geometryNodes?.map(n => n.index), [2, 3, 4]);
  assert.equal(confirmed?.geometryNodes?.[2].temperature, 40);
  assert.equal(cache.size, 2);
  assert.deepEqual([...cache.values()].map(p => p.items.length), [2, 2]);
  cache.get(chunkCacheKey("band", "band", "nodes", 2, 2))!.items[0].temperature = 21;
  await assert.rejects(read(saved), /different model row/);
  assert.equal(cache.size, 0);
  assert.equal((await read(saved))?.nodes[0].temperature, 20);
});

test("a capped backend must use the same stride for transport and page navigation", async () => {
  const requests: number[] = [];
  const service = createResultBackendService({
    backendId: "capped",
    maxChunkSize: 1000,
    fetchChunk: async <TItem>(job_id: string, kind: ResultChunkKind, options: { limit?: number; offset?: number }) => {
      const { limit = 200, offset = 0 } = options;
      requests.push(offset);
      assert.equal(limit, 1000);
      const items = Array.from({ length: limit }, (_, i) => ({ index: offset + i })) as TItem[];
      return { job_id, kind, offset, limit, total: 2001, returned: limit, items };
    },
  });
  const stride = resultPageSize(service, 1440);
  for (const offset of [0, stride]) {
    await service.fetchChunk({ jobId: "job-1", kind: "elements", limit: 1440, offset });
  }
  assert.deepEqual(requests, [0, 1000]);
});

test("result chunk cache keys are backend-id based, not hard-wired to runtime modes", () => {
  assert.equal(
    chunkCacheKey("mobile-remote-orch", "job-1", "nodes", 0, 100),
    '["mobile-remote-orch","job-1","nodes",0,100]',
  );
  assert.notEqual(
    chunkCacheKey("mobile-remote-orch", "job-1", "nodes", 0, 100),
    chunkCacheKey("direct_mesh_gui", "job-1", "nodes", 0, 100),
  );
});
