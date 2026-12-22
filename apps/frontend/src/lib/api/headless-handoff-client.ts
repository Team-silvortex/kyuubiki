"use client";

import { requestJson } from "./core.ts";
import type {
  HeadlessHandoffHistoryPayload, HeadlessHandoffReceipt, HeadlessHandoffSnapshot, HeadlessOrchestraHandoffEnvelope,
} from "./headless-handoff-types";

export type { HeadlessHandoffHistoryPayload, HeadlessHandoffReceipt, HeadlessHandoffSnapshot };

type HeadlessHandoffRequestJson = <T>(url: string, init?: RequestInit, timeoutMs?: number) => Promise<T>;

export function submitHeadlessOrchestraHandoff(input: HeadlessOrchestraHandoffEnvelope) {
  return defaultHeadlessHandoffApiClient.submitHeadlessOrchestraHandoff(input);
}

export function fetchHeadlessOrchestraHandoffStatus(handoffId: string) {
  return defaultHeadlessHandoffApiClient.fetchHeadlessOrchestraHandoffStatus(handoffId);
}

export function fetchHeadlessOrchestraHandoffHistory() {
  return defaultHeadlessHandoffApiClient.fetchHeadlessOrchestraHandoffHistory();
}

export function fetchHeadlessOrchestraHandoffSnapshot(handoffId: string) {
  return defaultHeadlessHandoffApiClient.fetchHeadlessOrchestraHandoffSnapshot(handoffId);
}

export function createHeadlessHandoffApiClient(request: HeadlessHandoffRequestJson) {
  return {
    submitHeadlessOrchestraHandoff(input: HeadlessOrchestraHandoffEnvelope) {
      return request<HeadlessHandoffReceipt>("/api/v1/headless/handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
    },
    fetchHeadlessOrchestraHandoffStatus(handoffId: string) {
      return request<HeadlessHandoffReceipt>(`/api/v1/headless/handoff/${encodeURIComponent(handoffId)}`);
    },
    fetchHeadlessOrchestraHandoffHistory() {
      return request<HeadlessHandoffHistoryPayload>("/api/v1/headless/handoff");
    },
    fetchHeadlessOrchestraHandoffSnapshot(handoffId: string) {
      return request<HeadlessHandoffSnapshot>(
        `/api/v1/headless/handoff/${encodeURIComponent(handoffId)}/snapshot`,
      );
    },
  };
}

export type HeadlessHandoffApiClient = ReturnType<typeof createHeadlessHandoffApiClient>;

export const defaultHeadlessHandoffApiClient = createHeadlessHandoffApiClient(requestJson);
