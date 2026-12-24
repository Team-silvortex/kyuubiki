"use client";

import { getWorkbenchScriptActionDefinition } from "@/lib/scripting/workbench-script-runtime";
import { evaluateWorkbenchUxActionGuardrail } from "@/components/workbench/workbench-ux-action-guardrails";
import { confirmDirectCancellation } from "./system/direct-cancel-approval";

export async function invokeWorkbenchScriptAction(options: Record<string, any>): Promise<Record<string, unknown>> {
  const actionDefinition = getWorkbenchScriptActionDefinition(options.action);
  const guardrail = evaluateWorkbenchUxActionGuardrail({
    action: options.action,
    definition: actionDefinition,
    summary: options.uxGuardrailSummary,
  });
  if (!guardrail.allowed) {
    const summary =
      options.language === "zh"
        ? `操作已被防呆保护拦截：${guardrail.reason}`
        : options.language === "ja"
          ? `操作はガードレールによりブロックされました: ${guardrail.reason}`
          : `Action blocked by UX guardrails: ${guardrail.reason}`;
    options.recordSecurityAuditEvent({
      action: options.action,
      source: options.source,
      risk: actionDefinition?.risk === "destructive" ? "destructive" : "sensitive",
      status: "failed",
      note: summary,
    });
    options.appendScriptActionLog({
      action: options.action,
      source: options.source,
      status: "failed",
      summary,
      payload: options.payload,
      note: guardrail.blockingItemId ?? undefined,
    });
    throw new Error(summary);
  }
  if (actionDefinition?.requiresConfirmation) {
    const auditRisk = actionDefinition.risk;
    options.recordSecurityAuditEvent({
      action: options.action,
      source: options.source,
      risk: auditRisk,
      status: "prompted",
      note:
        options.note ??
        (options.language === "zh"
          ? "等待操作员确认。"
          : options.language === "ja"
            ? "オペレーター確認待ちです。"
            : "Waiting for operator confirmation."),
    });
    const confirmationMessage =
      options.language === "zh"
        ? `动作 ${options.action} 属于高风险操作，可能修改、删除或导出敏感数据。\n\n请确认是否继续执行。`
        : options.language === "ja"
          ? `操作 ${options.action} は高リスクで、機微データの変更・削除・出力を行う可能性があります。\n\n実行を続けますか。`
          : `The action ${options.action} is high risk and may modify, delete, or export sensitive data.\n\nConfirm execution?`;
    let stopReason = "";
    let declined = true;
    if (options.action === "directExecution/cancel") {
      const decision = await confirmDirectCancellation(options.payload, options.language, options.signal, options.cancelRoute);
      if (decision.decision === "approved") {
        options = { ...options, payload: decision.pinned,
          stateArgs: { ...options.stateArgs, payload: decision.pinned, cancellationCurrent: decision.current } };
      } else {
        stopReason = decision.reason;
        declined = decision.decision === "declined";
      }
    } else if (typeof window !== "undefined" && !window.confirm(confirmationMessage)) {
      stopReason = options.language === "zh"
          ? "已被操作员取消确认。"
          : options.language === "ja"
            ? "オペレーター確認で取り消されました。"
            : "Cancelled by operator confirmation.";
    }
    if (stopReason) {
      const summary = stopReason;
      options.recordSecurityAuditEvent({
        action: options.action,
        source: options.source,
        risk: auditRisk,
        status: declined ? "cancelled" : "failed",
        note: summary,
      });
      options.appendScriptActionLog({
        action: options.action,
        source: options.source,
        status: "failed",
        summary,
        payload: options.payload,
        note: summary,
      });
      throw new Error(summary);
    }
  }

  options.appendScriptActionLog({
    action: options.action,
    source: options.source,
    status: "started",
    summary: JSON.stringify(options.payload),
    payload: options.payload,
    note: options.note,
  });

  try {
    let resultPayload: Record<string, unknown>;
    const navResult = await options.handleWorkbenchScriptNavAction(options.navArgs);
    if (navResult) {
      resultPayload = navResult;
    } else {
      const projectModelResult = await options.handleWorkbenchScriptProjectModelAction(options.projectModelArgs);
      if (projectModelResult) {
        resultPayload = projectModelResult;
      } else {
        const storeResult = await options.handleWorkbenchScriptStoreAction(options.storeArgs);
        if (storeResult) {
          resultPayload = storeResult;
        } else {
          const stateResult = await options.handleWorkbenchScriptStateAction(options.stateArgs);
          if (stateResult) {
            resultPayload = stateResult;
          } else {
            const macroDataResult = await options.handleWorkbenchScriptMacroDataAction({
              ...options.macroDataArgs,
              invokeScriptAction: options.invokeNestedAction ?? ((
                action: string,
                payload: Record<string, unknown> = {},
                source = "script",
                note?: string,
              ) =>
                invokeWorkbenchScriptAction({
                  ...options,
                  action,
                  payload,
                  source,
                  note,
                  navArgs: { ...options.navArgs, action, payload },
                  projectModelArgs: { ...options.projectModelArgs, action, payload },
                  storeArgs: { ...options.storeArgs, action, payload },
                  stateArgs: { ...options.stateArgs, action, payload },
                  macroDataArgs: { ...options.macroDataArgs, action, payload, source, note },
                })),
            });
            if (macroDataResult) {
              resultPayload = macroDataResult;
            } else {
              throw new Error(`Unknown script action: ${options.action}`);
            }
          }
        }
      }
    }

    options.appendScriptActionLog({
      action: options.action,
      source: options.source,
      status: "completed",
      summary: JSON.stringify(resultPayload),
      payload: options.payload,
      result: resultPayload,
      note: options.note,
    });
    if (actionDefinition?.requiresConfirmation) {
      options.recordSecurityAuditEvent({
        action: options.action,
        source: options.source,
        risk: actionDefinition.risk,
        status: "completed",
        note:
          options.note ??
          (options.language === "zh"
            ? "高风险动作已执行完成。"
            : options.language === "ja"
              ? "高リスク操作の実行が完了しました。"
              : "High-risk action completed."),
      });
    }
    return resultPayload;
  } catch (error) {
    const summary = error instanceof Error ? error.message : String(error);
    if (actionDefinition?.requiresConfirmation) {
      options.recordSecurityAuditEvent({
        action: options.action,
        source: options.source,
        risk: actionDefinition.risk,
        status: "failed",
        note: summary,
      });
    }
    options.appendScriptActionLog({
      action: options.action,
      source: options.source,
      status: "failed",
      summary,
      payload: options.payload,
      note: summary,
    });
    throw error;
  }
}
