"use client";

import { useEffect, useRef, useState } from "react";
import type { AssistantPlan } from "@/lib/assistant/openai-compatible";
import { getWorkbenchScriptActionDefinition, isWorkbenchScriptActionHighRisk } from "@/lib/scripting/workbench-script-runtime";
import {
  getWorkbenchGuardrailCopy,
  getWorkbenchRuntimeAuditCopy,
} from "@/components/workbench/workbench-extended-language-copy";
import { getWorkbenchScriptActionSummary } from "@/components/workbench/workbench-script-catalog-copy";
import { WORKFLOW_BRIDGE_CONTRACT_DOCS_HREF } from "@/lib/workbench/workflow-bridge-contract";
import { WorkbenchModelConnection } from "./workbench-model-connection";
import { modelConnectionCopy, modelConnectionError } from "./workbench-model-connection-copy";

type AssistantMode = "local" | "llm";

type AssistantCard = {
  id: string;
  title: string;
  summary: string;
  actionLabel: string;
  tone: "good" | "watch" | "risk";
  onAction: () => void;
};

type WorkbenchAssistantPanelProps = {
  variant?: "sidebar" | "floating";
  language: string;
  mode: AssistantMode;
  onModeChange: (mode: AssistantMode) => void;
  currentStudyLabel: string;
  currentRuntimeLabel: string;
  currentJobLabel: string;
  currentResultLabel: string;
  localCards: AssistantCard[];
  promptPresets: Array<{ id: string; label: string; prompt: string }>;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  transactions: Array<{ id: string; summary: string; createdAt: string; executedActions: string[] }>;
  onLlmBaseUrlChange: (value: string) => void;
  onLlmApiKeyChange: (value: string) => void;
  onLlmModelChange: (value: string) => void;
  onRequestPlan: (prompt: string, signal?: AbortSignal) => Promise<AssistantPlan>;
  onExecuteLlmAction: (action: string, payload?: Record<string, unknown>, reason?: string) => Promise<void>;
  onExecuteLlmPlan: (actions: AssistantPlan["suggested_actions"], summary: string) => Promise<void>;
  onRollbackTransaction: (id: string) => void;
};

const copy = {
  en: {
    mode: "Mode",
    localMode: "Local",
    llmMode: "LLM",
    context: "Context",
    currentStudy: "Study",
    currentRuntime: "Runtime",
    currentJob: "Job",
    currentResult: "Result",
    floatingWelcomeTitle: "Start with one simple question",
    floatingWelcomeBody: "You do not need material intuition yet. Ask for a safe first sample, starter values, boundary conditions, or help reading the current result fields.",
    floatingWelcomeDocs: "Open workflow bridge docs",
    localEmpty: "The local assistant does not see an urgent action right now.",
    llmTitle: "Model Assist",
    llmHint: "Connect a local or hosted Chat Completions endpoint. Review the proposed actions before running them.",
    baseUrl: "Base URL",
    apiKey: "API key",
    model: "Model",
    prompt: "Request",
    promptPlaceholder: "Example: propose the safest next steps to stabilize and run this model.",
    requestPlan: "Generate plan",
    requesting: "Planning...",
    summary: "Summary",
    rationale: "Rationale",
    suggestedActions: "Suggested actions",
    noSuggestedActions: "The model returned no executable actions.",
    starterPrompts: "Starter prompts",
    usePrompt: "Use prompt",
    runAction: "Run action",
    localEngine: "Rules engine",
    llmEngine: "Model API",
    notConfigured: "Fill in the endpoint and model before requesting an LLM plan.",
    approveExecution: "I reviewed this plan and approve execution.",
    executePlan: "Execute plan",
    transactions: "Transactions",
    noTransactions: "No assistant transactions yet.",
    rollback: "Rollback",
    confirmationRequired: "Confirmation required",
    highRiskHint: "This action will trigger an extra operator confirmation before execution.",
  },
  zh: {
    mode: "模式",
    localMode: "本地算法",
    llmMode: "大模型",
    context: "上下文",
    currentStudy: "当前研究",
    currentRuntime: "运行模式",
    currentJob: "当前任务",
    currentResult: "当前结果",
    floatingWelcomeTitle: "先从一个简单问题开始",
    floatingWelcomeBody: "你还不用先有材料背景。可以直接问我该开哪个样板、起步参数怎么填、支撑载荷怎么设，或者当前结果字段该怎么看。",
    floatingWelcomeDocs: "打开工作流桥接文档",
    localEmpty: "本地助手当前没有识别到紧急动作。",
    llmTitle: "模型辅助",
    llmHint: "可接入本地或托管的 Chat Completions 接口。先检查模型建议的动作，再执行。",
    baseUrl: "接口地址",
    apiKey: "API Key",
    model: "模型",
    prompt: "请求",
    promptPlaceholder: "例如：请给出当前模型最稳妥的下一步修复与运行方案。",
    requestPlan: "生成计划",
    requesting: "规划中...",
    summary: "摘要",
    rationale: "理由",
    suggestedActions: "建议动作",
    noSuggestedActions: "模型没有返回可执行动作。",
    starterPrompts: "入门提问",
    usePrompt: "使用这条",
    runAction: "执行动作",
    localEngine: "规则引擎",
    llmEngine: "模型 API",
    notConfigured: "请先填好接口地址和模型名，再请求大模型计划。",
    approveExecution: "我已经检查这份计划，允许执行。",
    executePlan: "执行整份计划",
    transactions: "事务记录",
    noTransactions: "还没有助手事务记录。",
    rollback: "回滚",
    confirmationRequired: "需要确认",
    highRiskHint: "这个动作在真正执行前，还会额外弹出一次操作员确认。",
  },
  ja: {
    mode: "モード",
    localMode: "ローカル",
    llmMode: "LLM",
    context: "コンテキスト",
    currentStudy: "解析",
    currentRuntime: "実行モード",
    currentJob: "ジョブ",
    currentResult: "結果",
    floatingWelcomeTitle: "まずは一つだけ聞いてみましょう",
    floatingWelcomeBody: "材料の直感がなくても大丈夫です。最初のサンプル、初期値、境界条件、結果の読み方をそのまま聞けます。",
    floatingWelcomeDocs: "ワークフローブリッジ文書を開く",
    localEmpty: "今すぐ必要なローカル支援アクションは見つかりませんでした。",
    llmTitle: "モデル支援",
    llmHint: "ローカルまたは外部の Chat Completions API に接続し、提案された手順を確認してから実行します。",
    baseUrl: "Base URL",
    apiKey: "API キー",
    model: "モデル",
    prompt: "依頼",
    promptPlaceholder: "例: このモデルを安全に安定化して実行する次の手順を提案してください。",
    requestPlan: "プラン生成",
    requesting: "計画中...",
    summary: "概要",
    rationale: "理由",
    suggestedActions: "提案アクション",
    noSuggestedActions: "実行可能なアクションは返されませんでした。",
    starterPrompts: "スタータープロンプト",
    usePrompt: "使う",
    runAction: "実行",
    localEngine: "ルールエンジン",
    llmEngine: "モデル API",
    notConfigured: "LLM プランを要求する前に、エンドポイントとモデル名を入力してください。",
    approveExecution: "このプランを確認し、実行を許可します。",
    executePlan: "プランを実行",
    transactions: "トランザクション",
    noTransactions: "まだアシスタントのトランザクションはありません。",
    rollback: "ロールバック",
    confirmationRequired: "確認が必要",
    highRiskHint: "このアクションは実行前に追加のオペレーター確認が入ります。",
  },
} as const;

type AssistantPanelCopy = { [Key in keyof typeof copy.en]: string };

function resolveAssistantPanelCopy(language: string): AssistantPanelCopy {
  const builtIn = copy[language as keyof typeof copy];
  if (builtIn) return builtIn;
  const guard = getWorkbenchGuardrailCopy(language);
  const audit = getWorkbenchRuntimeAuditCopy(language);
  return {
    mode: guard.title,
    localMode: guard.workflow,
    llmMode: guard.runtime,
    context: guard.subtitle,
    currentStudy: guard.workflow,
    currentRuntime: guard.runtime,
    currentJob: audit.completed,
    currentResult: audit.script,
    floatingWelcomeTitle: guard.title,
    floatingWelcomeBody: guard.subtitle,
    floatingWelcomeDocs: guard.workflow,
    localEmpty: guard.tone.ok,
    llmTitle: guard.title,
    llmHint: guard.subtitle,
    baseUrl: "URL",
    apiKey: "API key",
    model: "model",
    prompt: guard.workflow,
    promptPlaceholder: guard.subtitle,
    requestPlan: guard.tone.ok,
    requesting: guard.tone.warn,
    summary: guard.title,
    rationale: guard.subtitle,
    suggestedActions: guard.workflow,
    noSuggestedActions: guard.tone.warn,
    starterPrompts: guard.workflow,
    usePrompt: guard.tone.ok,
    runAction: guard.tone.ok,
    localEngine: guard.workflow,
    llmEngine: guard.runtime,
    notConfigured: guard.tone.warn,
    approveExecution: guard.tone.ok,
    executePlan: guard.tone.ok,
    transactions: audit.completed,
    noTransactions: guard.tone.warn,
    rollback: audit.cancelled,
    confirmationRequired: audit.prompted,
    highRiskHint: audit.destructive,
  };
}

export function WorkbenchAssistantPanel({
  variant = "sidebar",
  language,
  mode,
  onModeChange,
  currentStudyLabel,
  currentRuntimeLabel,
  currentJobLabel,
  currentResultLabel,
  localCards,
  promptPresets,
  llmBaseUrl,
  llmApiKey,
  llmModel,
  transactions,
  onLlmBaseUrlChange,
  onLlmApiKeyChange,
  onLlmModelChange,
  onRequestPlan,
  onExecuteLlmAction,
  onExecuteLlmPlan,
  onRollbackTransaction,
}: WorkbenchAssistantPanelProps) {
  const t = resolveAssistantPanelCopy(language);
  const floating = variant === "floating";
  const [prompt, setPrompt] = useState("");
  const [plan, setPlan] = useState<AssistantPlan | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedExecution, setApprovedExecution] = useState(false);
  const request = useRef<AbortController | null>(null);
  const promptInput = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    request.current?.abort(); request.current = null;
    setPlan(null); setApprovedExecution(false); setPending(false); setError(null);
    return () => { request.current?.abort(); request.current = null; };
  }, [llmBaseUrl, llmApiKey, llmModel, mode, prompt]);

  const requestPlan = async () => {
    if (!llmBaseUrl.trim() || !llmModel.trim()) {
      setError(t.notConfigured);
      return;
    }

    setPending(true);
    setError(null);
    setPlan(null); setApprovedExecution(false);
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;

    try {
      const nextPlan = await onRequestPlan(prompt.trim() || t.promptPlaceholder, controller.signal);
      if (request.current !== controller || controller.signal.aborted) return;
      setPlan(nextPlan);
      setApprovedExecution(false);
    } catch (requestError) {
      if (request.current === controller) setError(modelConnectionError(requestError, language));
    } finally {
      if (request.current === controller) { setPending(false); request.current = null; }
    }
  };

  const handlePromptKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (pending) return;
    void requestPlan();
  };

  return (
    <>
      {floating ? (
        <section className="assistant-panel__modebar">
          <div className="panel-tabs">
            <button className={`panel-tab${mode === "local" ? " panel-tab--active" : ""}`} onClick={() => onModeChange("local")} type="button">
              {t.localMode}
            </button>
            <button className={`panel-tab${mode === "llm" ? " panel-tab--active" : ""}`} onClick={() => onModeChange("llm")} type="button">
              {modelConnectionCopy(language).title}
            </button>
          </div>
        </section>
      ) : (
        <section className="sidebar-card sidebar-card--compact">
          <div className="card-head">
            <h2>{getWorkbenchRuntimeAuditCopy(language).assistant}</h2>
            <span>{mode === "local" ? t.localEngine : t.llmEngine}</span>
          </div>
          <div className="panel-tabs">
            <button className={`panel-tab${mode === "local" ? " panel-tab--active" : ""}`} onClick={() => onModeChange("local")} type="button">
              {t.localMode}
            </button>
            <button className={`panel-tab${mode === "llm" ? " panel-tab--active" : ""}`} onClick={() => onModeChange("llm")} type="button">
              {t.llmMode}
            </button>
          </div>
        </section>
      )}

      <section className="sidebar-card sidebar-card--compact">
        <details open={mode === "local"}>
        <summary>{t.context} · {currentStudyLabel}</summary>
        <div className="sidebar-list">
          <div>
            <span>{t.currentStudy}</span>
            <strong>{currentStudyLabel}</strong>
          </div>
          <div>
            <span>{t.currentRuntime}</span>
            <strong>{currentRuntimeLabel}</strong>
          </div>
          <div>
            <span>{t.currentJob}</span>
            <strong>{currentJobLabel}</strong>
          </div>
          <div>
            <span>{t.currentResult}</span>
            <strong>{currentResultLabel}</strong>
          </div>
        </div>
        </details>
      </section>

      {floating && mode === "local" ? (
        <section className="sidebar-card sidebar-card--compact assistant-panel__welcome">
          <div className="card-head">
            <h2>{t.floatingWelcomeTitle}</h2>
            <span>{currentStudyLabel}</span>
          </div>
          <p className="card-copy">{t.floatingWelcomeBody}</p>
          <div className="button-row">
            <a className="ghost-button" href={WORKFLOW_BRIDGE_CONTRACT_DOCS_HREF} rel="noreferrer" target="_blank">
              {t.floatingWelcomeDocs}
            </a>
          </div>
        </section>
      ) : null}

      {mode === "local" ? (
        localCards.length === 0 ? (
          <section className="sidebar-card sidebar-card--compact">
            <div className="card-head">
              <h2>{t.localMode}</h2>
              <span>{t.localEngine}</span>
            </div>
            <p className="card-copy">{t.localEmpty}</p>
          </section>
        ) : (
          localCards.slice(0, 5).map((card) => (
            <section className="sidebar-card sidebar-card--compact" key={card.id}>
              <div className="card-head">
                <h2>{card.title}</h2>
                <span className={`status-chip status-chip--${card.tone}`}>{card.tone}</span>
              </div>
              <p className="card-copy">{card.summary}</p>
              <div className="button-row">
                <button className="ghost-button" onClick={card.onAction} type="button">
                  {card.actionLabel}
                </button>
              </div>
            </section>
          ))
        )
      ) : (
        <>
          <WorkbenchModelConnection language={language} baseUrl={llmBaseUrl} apiKey={llmApiKey} model={llmModel}
            onBaseUrl={onLlmBaseUrlChange} onApiKey={onLlmApiKeyChange} onModel={onLlmModelChange}
            onReady={() => { promptInput.current?.focus(); promptInput.current?.scrollIntoView({ block:"center" }); }} />
          <section className="sidebar-card sidebar-card--compact">
            <div className="card-head">
              <h2>{t.llmTitle}</h2>
              <span>{t.llmEngine}</span>
            </div>
            <p className="card-copy">{t.llmHint}</p>
            {promptPresets.length ? (
              <div className="script-panel__payload">
                <span>{t.starterPrompts}</span>
                <div className="button-row">
                  {promptPresets.map((preset) => (
                    <button
                      className="ghost-button ghost-button--compact"
                      key={preset.id}
                      onClick={() => setPrompt(preset.prompt)}
                      type="button"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="form-grid compact">
              <label className="field-span-2">
                <span>{t.prompt}</span>
                <textarea
                  ref={promptInput}
                  aria-label={t.prompt}
                  rows={4}
                  value={prompt}
                  placeholder={t.promptPlaceholder}
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={handlePromptKeyDown}
                />
              </label>
            </div>
            {error ? <p className="card-copy" role="status">{error}</p> : null}
            <div className="button-row">
              <button className="ghost-button" disabled={pending} onClick={() => void requestPlan()} type="button">
                {pending ? t.requesting : t.requestPlan}
              </button>
              {pending ? <button className="ghost-button" type="button" onClick={() => request.current?.abort()}>{modelConnectionCopy(language).cancel}</button> : null}
            </div>
          </section>

          {plan ? (
            <>
              <section className="sidebar-card sidebar-card--compact">
                <div className="card-head">
                  <h2>{t.summary}</h2>
                  <span>{plan.suggested_actions.length}</span>
                </div>
                <p className="card-copy">{plan.summary || "--"}</p>
                <p className="card-copy">{plan.rationale || "--"}</p>
              </section>
              <section className="sidebar-card sidebar-card--compact">
                <div className="card-head">
                  <h2>{t.suggestedActions}</h2>
                  <span>{plan.suggested_actions.length}</span>
                </div>
                {plan.suggested_actions.length === 0 ? (
                  <p className="card-copy">{t.noSuggestedActions}</p>
                ) : (
                  plan.suggested_actions.map((entry, index) => {
                    const actionDefinition = getWorkbenchScriptActionDefinition(entry.action);
                    const highRisk = isWorkbenchScriptActionHighRisk(entry.action);
                    return (
                      <article className="script-panel__action" key={`${entry.action}-${index}`}>
                        <div className="script-panel__action-head">
                          <strong>{entry.action}</strong>
                          <span>{highRisk ? t.confirmationRequired : t.llmMode}</span>
                        </div>
                        {actionDefinition ? (
                          <p className="card-copy">{getWorkbenchScriptActionSummary(actionDefinition, language)}</p>
                        ) : null}
                        <p className="card-copy">{entry.reason}</p>
                        {highRisk ? <p className="card-copy">{t.highRiskHint}</p> : null}
                        <div className="script-panel__payload">
                          <span>{t.prompt}</span>
                          <code>{JSON.stringify(entry.payload ?? {}, null, 2)}</code>
                        </div>
                        <div className="button-row">
                          <button
                            className="ghost-button ghost-button--compact"
                            disabled={!approvedExecution}
                            onClick={() => void onExecuteLlmAction(entry.action, entry.payload, entry.reason)}
                            type="button"
                          >
                            {t.runAction}
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
                {plan.suggested_actions.length > 0 ? (
                  <>
                    <label className="toggle-row">
                      <div>
                        <span>{t.approveExecution}</span>
                      </div>
                      <input
                        checked={approvedExecution}
                        onChange={(event) => setApprovedExecution(event.target.checked)}
                        type="checkbox"
                      />
                    </label>
                    <div className="button-row">
                      <button
                        className="ghost-button"
                        disabled={!approvedExecution || pending}
                        onClick={() => void onExecuteLlmPlan(plan.suggested_actions, plan.summary || t.llmTitle)}
                        type="button"
                      >
                        {t.executePlan}
                      </button>
                    </div>
                  </>
                ) : null}
              </section>
            </>
          ) : null}

          <section className="sidebar-card sidebar-card--compact">
            <div className="card-head">
              <h2>{t.transactions}</h2>
              <span>{transactions.length}</span>
            </div>
            {transactions.length === 0 ? (
              <p className="card-copy">{t.noTransactions}</p>
            ) : (
              transactions.map((entry) => (
                <article className="script-panel__action" key={entry.id}>
                  <div className="script-panel__action-head">
                    <strong>{entry.summary}</strong>
                    <span>{entry.executedActions.length}</span>
                  </div>
                  <p className="card-copy">{entry.createdAt}</p>
                  <div className="script-panel__payload">
                    <span>{t.suggestedActions}</span>
                    <code>{entry.executedActions.join(", ")}</code>
                  </div>
                  <div className="button-row">
                    <button className="ghost-button ghost-button--compact" onClick={() => onRollbackTransaction(entry.id)} type="button">
                      {t.rollback}
                    </button>
                  </div>
                </article>
              ))
            )}
          </section>
        </>
      )}
    </>
  );
}
