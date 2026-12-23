import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import type { ModelEnvelope, ModelVersionRecord } from "../api/project-types";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import type { WorkbenchProjectContext } from "../workbench/project-context";
import type { CaseSeries } from "../workbench/load-case-series";
import { isLoadStudy, type LoadStudy } from "../workbench/load-cases.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";
import { confirmsIdleCases, rowsMatch, type CaseHost } from "./leselang-case-readback.ts";

export type ReopenGrant = {
  projectId: string; modelId: string; versionId: string; study: LoadStudy; count: number;
};
export type CaseLibrary = {
  fetchModel(id: string): Promise<ModelEnvelope>;
  openVersion(id: string, validate: (v: ModelVersionRecord) => void, scope: {
    isCurrent(): boolean; ownsFeedback(): boolean; onApplied(): void;
  }): Promise<{ ok: boolean }>;
};
export type CaseWorkspace = {
  projectContext: WorkbenchProjectContext;
  pristine: boolean;
  history?: readonly unknown[];
  series: CaseSeries | null;
  library?: CaseLibrary;
};

function check(value: unknown, code: string): asserts value {
  if (!value) throw Error("reopen:" + code);
}

function caseRows(payload: Record<string,unknown>, grant: ReopenGrant) {
  const data = payload.load_cases as {schema_version?: unknown; entries?: Record<string,unknown>[]};
  check(payload.kind === grant.study && data?.schema_version === 1 &&
    Array.isArray(data.entries) && data.entries.length === grant.count &&
    data.entries.every(c => c?.missing === 0 && typeof c.name === "string" && Array.isArray(c.conditions)), "wrong_cases");
  return data.entries;
}

// A typed port into the ordinary version loader, not a general model picker.
// Only reopen the exact current saved revision in a pristine editor. Never
// attach job results or grant execution rights as a consequence of opening it.
export function caseReopenVisit(host: CaseHost, editor: () => CaseWorkspace, request: ReopenGrant, valid: () => boolean) {
  check(host.surface === "workbench" && request && isLoadStudy(request.study) && Number.isInteger(request.count) &&
    request.count >= 1 && request.count <= 24 && [request.projectId, request.modelId, request.versionId]
      .every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)), "grant");
  const grant = { ...request }, {projectId, modelId, versionId, study, count} = grant;
  const state = () => host.state() as WorkbenchScriptSnapshot;
  const alive = captureWorkbenchDocumentAuthority();
  const { projectContext, library, history } = editor(), initial = state();
  const same = projectContext.capture();
  let closed = false, prepared = false, used = false, verified = "";
  let loaded: CaseSeries | undefined, ownsVersion: (() => boolean) | undefined;
  let savedMaterial: string | undefined;
  const current = () => !closed && valid() && alive() && projectContext === editor().projectContext;
  function clean() {
    if (!current()) return false;
    const s = state(), now = editor(), p = projectContext.current();
    return s.frontendRuntimeMode === "orchestrated_gui" && s.projectCatalogLoaded === true && !s.projectCatalogReadFailed &&
      s.selectedProjectId === initial.selectedProjectId && (!s.selectedProjectId || s.selectedProjectId === projectId) &&
      s.selectedProjectId === p.projectId && !p.modelId && !p.versionId && !s.selectedModelId && !s.selectedVersionId &&
      s.studyKind === "axial_bar_1d" && !s.jobStatus && !s.hasResult && now.pristine && now.history === history && !now.series;
  }
  function pending() {
    check(!used && clean() && same() && !projectContext.navigation.current(), "blank_required");
  }
  check(library, "unavailable");
  const io = library;
  pending();
  let proposal = JSON.stringify({ phase: "ready", study, count, nonce: crypto.randomUUID() });
  function receipt(read: () => string): Adapter {
    return { read: () => ({ role: "text_field", title: "Saved load cases", value: read(),
      enabled: true, editable: false, clicks: 0 }) };
  }
  const controls: Record<string,Adapter> = {
    receipt: receipt(() => { pending(); return proposal; }),
    open_saved_cases: {
      read() {
        pending();
        return { role: "button", title: "Propose opening saved cases", value: study,
          enabled: !prepared, editable: false, clicks: Number(prepared) };
      },
      click(ctx) { ctx.commit(() => {
        pending();
        check(!prepared, "consumed");
        prepared = true;
        proposal = JSON.stringify({ phase: "prepared", study, count, nonce: crypto.randomUUID() });
      }); },
    },
  };

  function checkLoaded() {
    check(current() && ownsVersion?.() && loaded && loaded === editor().series, "changed");
    const s = state(), p = projectContext.current();
    check(p.projectId === projectId && p.modelId === modelId && p.versionId === versionId &&
      s.selectedProjectId === projectId && s.selectedModelId === modelId && s.selectedVersionId === versionId &&
      s.studyKind === study && s.activeMaterial === savedMaterial && s.frontendRuntimeMode === "orchestrated_gui" && !s.jobStatus && !s.hasResult &&
      !projectContext.navigation.current() && !s.beamDesignBatch?.runId, "changed");
    check(s.loadCaseBatch?.contextId === loaded.summary().contextId && s.loadCaseBatch.runId === null, "changed");
    loaded.assertScope({ contextId: s.loadCaseBatch.contextId, runId: null });
    check(s.loadCaseBatch?.total === count && !s.loadCaseBatch.missing && loaded.entries.length === count, "changed");
  }
  async function checkHead() {
    const {model} = await io.fetchModel(modelId);
    check(current() && model?.project_id === projectId && model.model_id === modelId &&
      model.kind === study && model.latest_version_id === versionId, "superseded");
  }
  async function confirm(raw: string) {
    pending();
    check(prepared && raw === proposal, "receipt");
    used = true;
    let applied = false, payload: Record<string,unknown> | undefined;
    try {
      await checkHead();
      check(clean() && same(), "changed");
      const owns = () => applied ? current() : clean();
      const result = await io.openVersion(versionId, v => {
        check(clean() && v.project_id === projectId && v.model_id === modelId && v.version_id === versionId &&
          v.kind === study && v.payload, "wrong_version");
        check(typeof v.payload.material === "string" && v.payload.material &&
          (v.material == null || v.payload.material === v.material), "wrong_material");
        savedMaterial = v.payload.material;
        caseRows(v.payload, grant);
        payload = v.payload;
      }, { isCurrent: owns, ownsFeedback: owns, onApplied: () => {
        applied = true;
        ownsVersion = projectContext.capture();
      } });
      check(result.ok && payload && applied, "not_opened");
      for (let n = 0; current() && !editor().series && n < 80; n++)
        await new Promise(resolve => setTimeout(resolve, 16));
      loaded = editor().series ?? undefined;
      checkLoaded();
      check(loaded && loaded.kind === study && rowsMatch(loaded.model.nodes, payload.nodes) &&
        rowsMatch(loaded.model.elements, payload.elements) &&
        rowsMatch(loaded.model.materials ?? [], payload.materials ?? []), "geometry");
      const rows = caseRows(payload, grant);
      check(loaded.entries.every((e, i) => e.name === rows[i].name && !e.missing &&
        rowsMatch(e.conditions, rows[i].conditions) &&
        rowsMatch(e.member_loads ?? [], rows[i].member_loads ?? [])), "wrong_cases");
      const contextId = loaded.summary().contextId;
      check(await confirmsIdleCases(host, contextId, loaded.entries), "readback");
      checkLoaded();
      await checkHead();
      checkLoaded();
      verified = JSON.stringify({ phase: "reopened", study, count, runId: null,
        nodes: loaded.model.nodes.length, members: loaded.model.elements.length, nonce: crypto.randomUUID() });
      return verified;
    } catch (error) {
      closed = true;
      if (applied) throw Error("reopen:unconfirmed_check_editor");
      if (error instanceof Error && /^reopen:[a-z_]+$/.test(error.message)) throw error;
      throw Error("reopen:unavailable");
    }
  }
  function observe() {
    check(verified, "unconfirmed");
    checkLoaded();
    return { receipt: receipt(() => { checkLoaded(); return verified; }) };
  }
  return { controls, confirm, observe, close() { closed = true; } };
}
