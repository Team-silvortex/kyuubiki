import type { HeadlessHandoffApiClient } from "../api/headless-handoff-client";
import type { HeadlessWorkflowExecutionBatch } from "../api/headless-handoff-types";
import type { RuntimeApiClient } from "../api/runtime-client";
import type { WorkbenchControlSnapshot } from "./governance";
import type { StudySessionPort } from "./study-session";
import {
  executeHeadlessBatch, type HeadlessExecutionBackendClients, type HeadlessExecutionEvent, type HeadlessExecutionRunResult,
} from "./headless-execution-core";

export type WorkbenchHeadlessWorkflowBackendService = {
  studySessions?: StudySessionPort;
  runBatch(batch: HeadlessWorkflowExecutionBatch, onEvent?: (event: HeadlessExecutionEvent) => void): Promise<HeadlessExecutionRunResult>;
  captureAuthority(): () => boolean;
  readControl(): WorkbenchControlSnapshot;
  fetchHandoffHistory: HeadlessHandoffApiClient["fetchHeadlessOrchestraHandoffHistory"];
  fetchHandoffSnapshot: HeadlessHandoffApiClient["fetchHeadlessOrchestraHandoffSnapshot"];
  fetchHandoffStatus: HeadlessHandoffApiClient["fetchHeadlessOrchestraHandoffStatus"];
  fetchProtocolAgents: RuntimeApiClient["fetchProtocolAgents"];
  submitHandoff: HeadlessHandoffApiClient["submitHeadlessOrchestraHandoff"];
};

export function createWorkbenchHeadlessWorkflowBackendService(input: HeadlessExecutionBackendClients & {
  studySessions?: StudySessionPort;
  handoffClient: HeadlessHandoffApiClient;
  runtimeClient: Pick<RuntimeApiClient, "fetchProtocolAgents">;
  captureAuthority(): () => boolean;
  readControl(): WorkbenchControlSnapshot;
}): WorkbenchHeadlessWorkflowBackendService {
  const { handoffClient, runtimeClient, headlessResultsClient, projectClient } = input;
  const captureAuthority = () => input.captureAuthority();
  const clients = { runtimeClient, headlessResultsClient, projectClient, captureAuthority };

  async function read<T>(request: () => Promise<T>) {
    const current = captureAuthority();
    const check = () => {
      if (!current()) throw Error("Headless backend changed. Refresh handoff history.");
    };
    check();
    const response = await request();
    check();
    return response;
  }

  return {
    studySessions: input.studySessions,
    runBatch: (batch, onEvent) => executeHeadlessBatch(batch, clients, onEvent),
    captureAuthority,
    readControl: () => input.readControl(),
    fetchHandoffHistory: () => read(() => handoffClient.fetchHeadlessOrchestraHandoffHistory()),
    async fetchHandoffSnapshot(id) {
      const snapshot = await read(() => handoffClient.fetchHeadlessOrchestraHandoffSnapshot(id));
      const { envelope, workflow_id } = snapshot;
      if (snapshot.handoff_id !== id || !workflow_id || envelope?.workflow_id !== workflow_id ||
          envelope.execution_batch?.workflow_id !== workflow_id || envelope.dispatch_plan?.workflow_id !== workflow_id) {
        throw Error("Handoff snapshot does not match the selected workflow.");
      }
      return snapshot;
    },
    async fetchHandoffStatus(id) {
      const status = await read(() => handoffClient.fetchHeadlessOrchestraHandoffStatus(id));
      if (status.handoff_id !== id) throw Error("Handoff status belongs to another handoff.");
      return status;
    },
    fetchProtocolAgents: () => runtimeClient.fetchProtocolAgents(),
    submitHandoff: handoff => handoffClient.submitHeadlessOrchestraHandoff(handoff),
  };
}
