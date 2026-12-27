"use client";

import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { clampChunkOffset, type ResultWindowState } from "@/lib/workbench/result-window";
import { isSpatialStudy } from "@/lib/workbench/study-flags";

type Target = { kind: "node" | "member"; index: number };
type View = {
  page: ResultWindowState | null;
  offset: number;
  node: number | null;
  member: number | null;
  group: readonly number[];
  modelToken?: string;
  result: unknown;
  setOffset: Dispatch<SetStateAction<number>>;
};

export function selectionOffset(page: ResultWindowState, target: Target) {
  const node = target.kind === "node";
  const rows = node ? page.geometryNodes ?? page.nodes : page.elements;
  if (!Number.isSafeInteger(target.index) || target.index < 0 ||
    target.index >= (node ? page.totalNodes : page.totalElements)) {
    throw new Error("selection:out_of_range");
  }
  if (rows.some(row => row.index === target.index)) return page.offset;
  return clampChunkOffset(
    Math.floor(target.index / page.limit) * page.limit,
    Math.max(page.totalNodes, page.totalElements),
    page.limit,
  );
}

export function targetForSelection(page: ResultWindowState, action: string, payload: Record<string, unknown>): Target | null {
  const spatial = action === "selection/set3d";
  if (spatial && Array.isArray(payload.nodeIndices)) {
    for (const index of payload.nodeIndices) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= page.totalNodes) throw new Error("selection:out_of_range");
    }
  }
  const anchor = spatial ? payload.anchorNodeIndex : payload.nodeIndex;
  const member = spatial ? null : payload.elementIndex;
  if ((anchor != null && typeof anchor !== "number") || (member != null && typeof member !== "number")) {
    throw new Error("selection:invalid_index");
  }
  if (typeof member === "number") {
    const target = { kind: "member" as const, index: member };
    selectionOffset(page, target);
    if (anchor == null) return target;
  }
  return typeof anchor === "number" ? { kind: "node", index: anchor } : null;
}

function changedSelection(a: View, b: View) {
  return a.node !== b.node || a.member !== b.member || a.group !== b.group;
}

export function useResultSelection(view: View) {
  const previous = useRef(view);
  const pending = useRef<{ observe: (next: View) => void; stop: () => void; interrupt: () => void } | null>(null);
  useLayoutEffect(() => () => pending.current?.stop(), []);
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = view;
    pending.current?.observe(view);
    const page = view.page;
    // Follow a new pick from the hierarchy, not every render of a retained pick:
    // manual paging, including a failed read, must never jump back on its own.
    if (!page || !isSpatialStudy(page.studyKind) || old.page !== page || old.result !== view.result) return;
    const node = old.node !== view.node ? view.node : null;
    const member = old.member !== view.member ? view.member : null;
    const index = node ?? member;
    if (index == null || index < 0 || !Number.isSafeInteger(index) ||
        index >= (node != null ? page.totalNodes : page.totalElements)) return;
    const offset = selectionOffset(page, { kind: node != null ? "node" : "member", index });
    if (offset !== view.offset) view.setOffset(offset);
  }, [view]);

  return (action: string, payload: Record<string, unknown>, signal?: AbortSignal, route?: AbortSignal) => {
    const page = view.page;
    if (!page || !isSpatialStudy(page.studyKind)) return;
    if (signal?.aborted || route?.aborted || view.result !== previous.current.result ||
        view.modelToken !== previous.current.modelToken) {
      throw new Error("selection:interrupted");
    }
    const target = targetForSelection(page, action, payload);
    if (!target) return pending.current?.interrupt();
    pending.current?.stop();
    const offset = selectionOffset(page, target);
    if (view.offset !== offset) view.setOffset(offset);
    if (page.offset === offset) return;

    // The existing window controller owns the read, validation, cancellation and
    // rollback. Do not write a new selection until its actual page has committed.
    return new Promise<void>((resolve, reject) => {
      let navigating = view.offset === offset;
      function finish(error?: string) {
        signal?.removeEventListener("abort", interrupt);
        route?.removeEventListener("abort", interrupt);
        pending.current = null;
        if (error) reject(new Error(error));
        else resolve();
      }
      const stop = () => finish("selection:interrupted");
      const interrupt = () => {
        const next = previous.current;
        // Picking even the already selected item revokes the pending page.
        // Never roll back another job, a committed page or a newer navigation.
        if (next.page === page && next.result === view.result && next.modelToken === view.modelToken) {
          next.setOffset(current => current === offset ? page.offset : current);
        }
        stop();
      };
      signal?.addEventListener("abort", interrupt, { once: true });
      route?.addEventListener("abort", interrupt, { once: true });
      pending.current = {
        stop, interrupt,
        observe(next) {
          const current = next.page;
          if (!current || current.jobId !== page.jobId || current.studyKind !== page.studyKind ||
              current.limit !== page.limit || next.result !== view.result ||
              view.modelToken !== next.modelToken) return stop();
          if (changedSelection(view, next)) return interrupt();
          if (next.offset === offset) navigating = true;
          else if (navigating || next.offset !== view.offset) return finish("selection:page_unavailable");
          if (current.offset !== offset) return;
          const rows = target.kind === "node" ? current.geometryNodes ?? current.nodes : current.elements;
          finish(rows.some(row => row.index === target.index) ? undefined : "selection:page_unavailable");
        },
      };
    });
  };
}
