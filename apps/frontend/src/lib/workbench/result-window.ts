import type { ResultChunkPayload } from "@/lib/api";
import { sameRecords } from "./same-records.ts";
import type { StudyKind } from "@/lib/models/modeler-types";
import type { WorkbenchResultBackendService } from "./result-backend-service-core";

export type ResultWindowState = {
  jobId: string;
  studyKind: Exclude<StudyKind, "axial_bar_1d">;
  nodes: Record<string, unknown>[];
  // Geometry may require endpoints beyond this page. Keep raw rows for tables and counts.
  geometryNodes?: Record<string, unknown>[];
  elements: Record<string, unknown>[];
  totalNodes: number;
  totalElements: number;
  offset: number;
  limit: number;
};

export const RESULT_WINDOW_THRESHOLD = 400;
export const RESULT_WINDOW_BASE_SIZE = 240;
export const RESULT_WINDOW_CACHE_LIMIT = 24;

export function computeResultWindowSize(totalItems: number, viewportWidth = 980) {
  const safeTotalItems = Number.isFinite(totalItems) ? Math.max(0, Math.floor(totalItems)) : 0;
  const safeViewportWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 980;
  const base =
    safeTotalItems >= 20_000
      ? 720
      : safeTotalItems >= 15_000
        ? 600
        : safeTotalItems >= 10_000
          ? 480
          : safeTotalItems >= 4_000
            ? 360
            : RESULT_WINDOW_BASE_SIZE;

  const widthFactor = Math.min(1.8, Math.max(0.85, safeViewportWidth / 980));
  const scaled = Math.round((base * widthFactor) / 60) * 60;
  return Math.max(RESULT_WINDOW_BASE_SIZE, scaled);
}

export function clampChunkOffset(offset: number, totalItems: number, limit: number) {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  const safeLimit = Math.max(1, Math.floor(limit));
  const safeTotalItems = Number.isFinite(totalItems) ? Math.max(0, Math.floor(totalItems)) : 0;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, offset) : 0;
  const maxOffset = Math.max(0, safeTotalItems - safeLimit);
  // A full last window can start off-grid. Snapping it twice must not move it back.
  if (safeOffset >= maxOffset) return maxOffset;
  const snapped = Math.round(safeOffset / safeLimit) * safeLimit;
  return Math.min(maxOffset, snapped);
}

export function resultWindowJumps(
  total: number,
  limit: number,
  labels: { jumpStart: string; jumpQuarter: string; jumpMid: string; jumpThreeQuarter: string; jumpEnd: string },
) {
  const end = clampChunkOffset(total, total, limit);
  const jumps = [{ label: labels.jumpStart, offset: 0 }];
  if (!end) return jumps;
  for (const [index, label] of [labels.jumpQuarter, labels.jumpMid, labels.jumpThreeQuarter].entries()) {
    const offset = clampChunkOffset(end * (index + 1) / 4, total, limit);
    if (offset > jumps[jumps.length - 1].offset && offset < end) jumps.push({ label, offset });
  }
  jumps.push({ label: labels.jumpEnd, offset: end });
  return jumps;
}

export function previousChunkOffset(offset: number, total: number, limit: number) {
  const previous = (Math.ceil(offset / limit) - 1) * limit;
  return clampChunkOffset(previous, total, limit);
}

export function computeVisibleResultWindowOffset(
  totalItems: number,
  limit: number,
  viewportWidth: number,
  scrollLeft: number,
  scrollWidth: number,
) {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  if (totalItems <= limit || scrollWidth <= viewportWidth + 1) {
    return 0;
  }

  const maxTravel = Math.max(1, scrollWidth - viewportWidth);
  if (scrollLeft >= maxTravel - 1) return clampChunkOffset(totalItems, totalItems, limit);
  const visibleStartRatio = Math.min(1, Math.max(0, scrollLeft / maxTravel));
  const visibleSpanRatio = Math.min(1, Math.max(0.08, viewportWidth / Math.max(scrollWidth, viewportWidth)));
  const visibleSpan = Math.max(1, Math.round(totalItems * visibleSpanRatio));
  const maxVisibleStart = Math.max(0, totalItems - visibleSpan);
  const visibleStart = visibleStartRatio * maxVisibleStart;
  const overscan = Math.max(60, Math.round(limit * 0.25));
  return clampChunkOffset(visibleStart - overscan, totalItems, limit);
}

export function chunkCacheKey(
  backendId: string,
  jobId: string,
  kind: "nodes" | "elements",
  offset: number,
  limit: number,
) {
  return JSON.stringify([backendId, jobId, kind, offset, limit]);
}

export function readChunkCache(
  cache: Map<string, ResultChunkPayload<Record<string, unknown>>>,
  key: string,
) {
  const cached = cache.get(key);
  if (!cached) return null;
  cache.delete(key);
  cache.set(key, cached);
  return cached;
}

export function writeChunkCache(
  cache: Map<string, ResultChunkPayload<Record<string, unknown>>>,
  key: string,
  value: ResultChunkPayload<Record<string, unknown>>,
) {
  if (cache.has(key)) {
    cache.delete(key);
  }

  cache.set(key, value);

  while (cache.size > RESULT_WINDOW_CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

type Row = Record<string, unknown>;
type SavedCollections = { nodes: readonly Row[]; elements: readonly Row[] };
const endpoints = ["node_i", "node_j", "node_k", "node_l"] as const;

// The same topology can be solved under another load. Verify the physical
// values too before mixing a page with saved neighbors, labels or global scales.
function verifyRows(items: Row[], saved: readonly Row[], start: number) {
  for (let i = 0; i < items.length; i++) {
    const row = items[i], original = saved[start + i];
    if (!row || !original || !Number.isSafeInteger(row.index) || !sameRecords(original, row)) {
      throw new Error("Result page contains a different model row.");
    }
  }
}

function completeConnectivity(nodes: Row[], elements: Row[], saved: readonly Row[]) {
  const seen = new Set(nodes.map(node => node.index));
  const extra: Row[] = [];
  for (const element of elements) {
    for (const key of endpoints) {
      const index = element[key];
      if (index == null || seen.has(index)) continue;
      if (typeof index !== "number" || !Number.isSafeInteger(index) || saved[index]?.index !== index) {
        throw new Error("Unresolved result element endpoint.");
      }
      seen.add(index);
      extra.push(saved[index]);
    }
  }
  return extra.length ? nodes.concat(extra) : nodes;
}

// The page is a table boundary, not a physical cut through the truss. Index the
// immutable result lazily; a pan or a new pick must not rescan every member.
const incidence = new WeakMap<readonly Row[], { first: Int32Array; next: Int32Array }>();

function incidentMembers(saved: SavedCollections) {
  const prior = incidence.get(saved.elements);
  if (prior && prior.first.length === saved.nodes.length) return prior;
  const first = new Int32Array(saved.nodes.length).fill(-1);
  const next = new Int32Array(2 * saved.elements.length);
  for (let i = saved.elements.length - 1; i >= 0; i--) {
    const member = saved.elements[i];
    const a = member?.node_i, b = member?.node_j;
    if (member?.index !== i || typeof a !== "number" || typeof b !== "number" ||
        !Number.isSafeInteger(a) || !Number.isSafeInteger(b) ||
        saved.nodes[a]?.index !== a || saved.nodes[b]?.index !== b) continue;
    next[2 * i] = first[a];
    first[a] = 2 * i;
    next[2 * i + 1] = first[b];
    first[b] = 2 * i + 1;
  }
  const index = { first, next };
  incidence.set(saved.elements, index);
  return index;
}

export function spatialSelectionGeometry(
  page: ResultWindowState, saved: SavedCollections, selected: readonly number[],
  budget: { nodes: number; elements: number },
) {
  if (!selected.length || saved.nodes.length !== page.totalNodes || saved.elements.length !== page.totalElements ||
      page.elements.length >= Math.min(budget.elements, page.totalElements)) return;
  const { first, next } = incidentMembers(saved);
  const present = new Set(page.elements.map(row => row.index));
  const extra: Row[] = [];
  const indices = new Set(selected.slice(0, budget.nodes));
  for (const index of indices) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= first.length) continue;
    for (let edge = first[index]; edge >= 0 && present.size < budget.elements; edge = next[edge]) {
      const member = edge >>> 1;
      if (present.has(member)) continue;
      present.add(member);
      extra.push(saved.elements[member]);
    }
    if (present.size >= budget.elements) break;
  }
  if (!extra.length) return;
  return {
    nodes: completeConnectivity(page.geometryNodes ?? page.nodes, extra, saved.nodes),
    elements: page.elements.concat(extra),
  };
}

// Node and element pages are one display unit. Do not cache half a pair when
// the other read fails, the model changes, or the operator has moved on.
export async function loadResultWindow(
  service: WorkbenchResultBackendService,
  cache: Map<string, ResultChunkPayload<Record<string, unknown>>>,
  page: Omit<ResultWindowState, "nodes" | "elements" | "geometryNodes">,
  current: () => boolean,
  saved?: SavedCollections,
): Promise<ResultWindowState | null> {
  const { jobId, offset, limit } = page;
  const load = async (kind: "nodes" | "elements") => {
    const key = chunkCacheKey(service.backendId, jobId, kind, offset, limit);
    const stored = readChunkCache(cache, key);
    const chunk = stored ?? await service.fetchChunk({ jobId, kind, offset, limit });
    if (chunk.total !== (kind === "nodes" ? page.totalNodes : page.totalElements)) {
      if (stored && cache.get(key) === stored) cache.delete(key);
      throw new Error("Result chunk total changed.");
    }
    return { key, chunk, stored };
  };

  const [nodes, elements] = await Promise.all([load("nodes"), load("elements")]);
  if (!current()) return null;
  const window: ResultWindowState = { ...page, nodes: nodes.chunk.items, elements: elements.chunk.items };
  if (saved) {
    try {
      verifyRows(window.nodes, saved.nodes, nodes.chunk.offset);
      verifyRows(window.elements, saved.elements, elements.chunk.offset);
      const geometry = completeConnectivity(window.nodes, window.elements, saved.nodes);
      if (geometry !== window.nodes) window.geometryNodes = geometry;
    } catch (error) {
      // Do not let a rejected cached pair poison an explicit retry, or delete
      // a fresher read that happened to complete while awaiting its other half.
      for (const part of [nodes, elements]) {
        if (part.stored && cache.get(part.key) === part.stored) cache.delete(part.key);
      }
      throw error;
    }
  }
  for (const part of [nodes, elements]) {
    if (!part.stored) writeChunkCache(cache, part.key, part.chunk);
  }
  return window;
}
