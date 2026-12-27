"use client";

import type { ResultChunkKind, ResultChunkPayload } from "@/lib/api/security-results-types";

export type WorkbenchResultChunkInput = {
  jobId: string;
  kind: ResultChunkKind;
  limit: number;
  offset: number;
};

export type WorkbenchResultBackendService = {
  maxChunkSize?: number;
  backendId: string;
  fetchChunk<TItem = Record<string, unknown>>(
    input: WorkbenchResultChunkInput,
  ): Promise<ResultChunkPayload<TItem>>;
};

export type WorkbenchResultBackendTransport = {
  maxChunkSize?: number;
  backendId: string;
  fetchChunk<TItem = Record<string, unknown>>(
    jobId: string,
    kind: ResultChunkKind,
    options: { limit?: number; offset?: number },
  ): Promise<ResultChunkPayload<TItem>>;
};

export function resultPageSize(service: { maxChunkSize?: number }, requested: number) {
  return Math.min(requested, service.maxChunkSize ?? requested);
}

export function createResultBackendService(
  transport: WorkbenchResultBackendTransport,
): WorkbenchResultBackendService {
  return {
    backendId: transport.backendId,
    maxChunkSize: transport.maxChunkSize,
    async fetchChunk<TItem>(input: WorkbenchResultChunkInput) {
      const { jobId, kind, offset } = input;
      const limit = resultPageSize(transport, input.limit);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1) {
        throw new Error("Invalid result chunk range.");
      }
      const page = await transport.fetchChunk<TItem>(jobId, kind, { limit, offset });
      if (!page || page.job_id !== jobId || page.kind !== kind ||
        !Number.isSafeInteger(page.total) || page.total < 0 ||
        page.offset !== Math.min(offset, page.total) || page.limit !== limit ||
        !Array.isArray(page.items) || page.returned !== page.items.length ||
        page.returned !== Math.min(limit, page.total - page.offset)) {
        throw new Error("Unconfirmed result chunk.");
      }
      return page;
    },
  };
}
