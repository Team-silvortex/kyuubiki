"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createSecurityAuditEntry,
  readSecurityAuditLog,
  writeSecurityAuditLog,
  type WorkbenchSecurityAuditEntry,
  type WorkbenchSecurityAuditRisk,
} from "@/lib/workbench/security-audit";
import type { WorkbenchScriptActionLogEntry } from "@/lib/scripting/workbench-script-runtime";
import { buildWorkbenchGovernanceRuntimeDiagnostics, credentialPresence } from "@/lib/workbench/governance";
import {
  workbenchSecurityEventBackendService,
} from "@/lib/workbench/security-event-backend-service";
import { getWorkbenchAssistantAuditCopy } from "@/components/workbench/workbench-extended-language-copy";
import type {
  WorkbenchSecurityEventBackendService,
} from "@/lib/workbench/security-event-backend-service-core";

type AssistantAuditControllerDeps = {
  language: string;
  scriptRecordingMode: boolean;
  frontendRuntimeMode: string;
  directMeshEndpointsText: string;
  controlPlaneApiToken: string;
  clusterApiToken: string;
  directMeshApiToken: string;
  protocolAgents: any[];
  securityEventBackendService?: WorkbenchSecurityEventBackendService;
  studyKind: string;
  selectedProjectId: string | null;
  selectedModelId: string | null;
  selectedVersionId: string | null;
  immersiveViewport: boolean;
};

export function useWorkbenchAssistantAuditController({
  language,
  scriptRecordingMode,
  frontendRuntimeMode,
  directMeshEndpointsText,
  controlPlaneApiToken,
  clusterApiToken,
  directMeshApiToken,
  protocolAgents,
  securityEventBackendService = workbenchSecurityEventBackendService,
  studyKind,
  selectedProjectId,
  selectedModelId,
  selectedVersionId,
  immersiveViewport,
}: AssistantAuditControllerDeps) {
  const assistantAuditCopy = getWorkbenchAssistantAuditCopy(language);
  const [scriptActionLog, setScriptActionLog] = useState<WorkbenchScriptActionLogEntry[]>([]);
  const [securityAuditLog, setSecurityAuditLog] = useState<WorkbenchSecurityAuditEntry[]>([]);
  const governanceAuditSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    setSecurityAuditLog(readSecurityAuditLog());
  }, []);

  useEffect(() => {
    writeSecurityAuditLog(securityAuditLog);
  }, [securityAuditLog]);

  const governanceRuntime = useMemo(
    () =>
      buildWorkbenchGovernanceRuntimeDiagnostics({
        frontendRuntimeMode:
          frontendRuntimeMode === "direct_mesh_gui" ? "direct_mesh_gui" : "orchestrated_gui",
        directMeshEndpointsText,
        protocolAgents,
        credentials: credentialPresence({ controlPlaneApiToken, clusterApiToken, directMeshApiToken }),
      }),
    [
      clusterApiToken,
      controlPlaneApiToken,
      directMeshApiToken,
      directMeshEndpointsText,
      frontendRuntimeMode,
      protocolAgents,
    ],
  );


  const appendScriptActionLog = (entry: Omit<WorkbenchScriptActionLogEntry, "id" | "at">) => {
    setScriptActionLog((current) => [
      {
        id: `${Date.now()}-${current.length}`,
        at: new Date().toISOString(),
        ...entry,
      },
      ...current,
    ].slice(0, 40));
  };

  const recordManualDslAction = (action: string, payload: Record<string, unknown>) => {
    if (!scriptRecordingMode) return;

    appendScriptActionLog({
      action,
      source: "manual",
      status: "completed",
      summary: JSON.stringify(payload),
      payload,
      note: assistantAuditCopy.manualRecording,
    });
  };

  const persistSecurityAuditEvent = async (entry: WorkbenchSecurityAuditEntry) => {
    try {
      await securityEventBackendService.createEvent({
        event_id: entry.id,
        event_type: "security_high_risk_action",
        source: entry.source,
        action: entry.action,
        risk: entry.risk,
        status: entry.status,
        note: entry.note,
        occurred_at: entry.at,
        context: {
          frontend_runtime_mode: frontendRuntimeMode,
          study_kind: studyKind,
          project_id: selectedProjectId,
          model_id: selectedModelId,
          model_version_id: selectedVersionId,
          language,
          immersive_viewport: immersiveViewport,
          ...(entry.context ?? {}),
        },
      });
    } catch {
      // Keep local audit logging available even when the control plane is unreachable.
    }
  };

  const recordSecurityAuditEvent = (entry: Omit<WorkbenchSecurityAuditEntry, "id" | "at">) => {
    const event = createSecurityAuditEntry(entry);
    setSecurityAuditLog((current) => [event, ...current].slice(0, 80));
    void persistSecurityAuditEvent(event);
  };

  useEffect(() => {
    const nextSignature = JSON.stringify({
      authority: governanceRuntime.authorityLabel,
      exposure: governanceRuntime.exposureLabel,
      drift: governanceRuntime.driftLabel,
      clusters: governanceRuntime.visibleClusterIds,
      runtimeModes: governanceRuntime.visibleRuntimeModes,
      hasViolation: governanceRuntime.hasViolation,
    });

    if (governanceAuditSignatureRef.current === nextSignature) return;
    governanceAuditSignatureRef.current = nextSignature;

    if (!governanceRuntime.hasViolation) return;

    recordSecurityAuditEvent({
      action: "governance/runtime-drift",
      source: "governance",
      risk: "sensitive",
      status: "completed",
      note: assistantAuditCopy.governanceDriftDetected(governanceRuntime.driftLabel),
      context: {
        authority_label: governanceRuntime.authorityLabel,
        exposure_label: governanceRuntime.exposureLabel,
        drift_label: governanceRuntime.driftLabel,
        visible_cluster_ids: governanceRuntime.visibleClusterIds,
        visible_runtime_modes: governanceRuntime.visibleRuntimeModes,
      },
    });
  }, [governanceRuntime, language]);

  return {
    appendScriptActionLog,
    recordManualDslAction,
    recordSecurityAuditEvent,
    scriptActionLog,
    securityAuditLog,
    setSecurityAuditLog,
  };
}
