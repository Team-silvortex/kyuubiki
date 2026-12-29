"use client";

import { defaultHeadlessHandoffApiClient } from "@/lib/api/headless-handoff-client";
import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { requestJson } from "@/lib/api/core";
import { defaultHeadlessResultsApiClient } from "@/lib/api/headless-results-client";
import { defaultProjectApiClient } from "@/lib/api/project-client";
import { defaultRuntimeApiClient } from "@/lib/api/runtime-client";
import { credentialPresence, type WorkbenchControlSnapshot } from "./governance";
import { safeStorageGetResult } from "./helpers";
import { createWorkbenchHeadlessWorkflowBackendService } from "./headless-workflow-backend-service-core";

function readBrowserControl(): WorkbenchControlSnapshot {
  const settings = safeStorageGetResult().settings;
  return {
    frontendRuntimeMode: settings.frontendRuntimeMode === "direct_mesh_gui" ? "direct_mesh_gui" : "orchestrated_gui",
    directMeshEndpointsText: typeof settings.directMeshEndpointsText === "string" ? settings.directMeshEndpointsText : "",
    credentials: credentialPresence(settings),
  };
}

// Keep just the last locally submitted id for explicit reconciliation after a
// lost response. No backend URL, project contents or grant belongs here.
const lastSession = "kyuubiki-workbench-last-study-session";

export const defaultWorkbenchHeadlessWorkflowBackendService =
  createWorkbenchHeadlessWorkflowBackendService({
    handoffClient: defaultHeadlessHandoffApiClient,
    runtimeClient: defaultRuntimeApiClient,
    headlessResultsClient: defaultHeadlessResultsApiClient,
    projectClient: defaultProjectApiClient,
    readControl: readBrowserControl,
    studySessions: {
      newId: () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join(""),
      rememberId: id => window.localStorage.setItem(lastSession, id),
      lastId: () => window.localStorage.getItem(lastSession),
      request: (path, signal, body) => requestJson(path, body ? {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
      } : { signal, cache: "no-store" }),
    },
    captureAuthority: () => captureWorkbenchApiAuthority(
      "/api/v1/study-sessions",
      "/api/v1/jobs", "/api/v1/results", "/api/v1/projects", "/api/v1/headless/handoff",
      "/api/direct-mesh/solve", "/api/direct-mesh/results",
    ),
  });
