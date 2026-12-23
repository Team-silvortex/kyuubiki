import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import { resolveMemberJobInput } from "../api/fem-shared.ts";
import { applyLoadCase } from "../workbench/load-cases.ts";
import type { CaseSeries } from "../workbench/load-case-series";
import { confirmsIdleCases, rowsMatch, type CaseHost } from "./leselang-case-readback.ts";
import type { CaseWorkspace } from "./leselang-case-reopen";
import { caseUndoVisit } from "./leselang-case-undo.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

export type ApplyGrant = {
  projectId: string; modelId: string; versionId: string; contextId: string;
  names: readonly string[];
};
type Editor = Pick<CaseWorkspace, "projectContext" | "history" | "series">;

function check(value: unknown, code: string): asserts value {
  if (!value) throw Error("case_apply:" + code);
}

// Only the operator picks the allowed saved cases. The script can propose one
// opaque option. Its receipt is neither permission to edit nor a solver grant.
export function caseApplyVisit(host: CaseHost, editor: () => Editor, grant: ApplyGrant, valid: () => boolean) {
  check(host.surface === "workbench" && grant && Array.isArray(grant.names) &&
    grant.names.length > 0 && grant.names.length <= 6 &&
    new Set(grant.names).size === grant.names.length &&
    Object.keys(grant).every(k => ["projectId","modelId","versionId","contextId","names"].includes(k)) &&
    [grant.projectId,grant.modelId,grant.versionId,grant.contextId].every(id =>
      typeof id === "string" && id.length > 0 && id.length <= 128), "grant");
  const { projectId, modelId, versionId, contextId } = grant;
  const state = () => host.state() as WorkbenchScriptSnapshot;
  const { series: first, history, projectContext } = editor();
  check(first && history && first.summary().contextId === contextId, "context");
  const source = first, checkpoint = history;
  const bound = projectContext.capture(), alive = captureWorkbenchDocumentAuthority();
  const material = state().activeMaterial;
  let closed = false, dispatched = false, selected = -1;
  let verified: { series: CaseSeries; history: Editor["history"]; proof: string } | undefined;

  function active() {
    check(!closed && alive() && bound() && valid() && !projectContext.navigation.current(), "expired");
    const workspace = editor(), s = state(), p = projectContext.current(), series = workspace.series;
    check(workspace.projectContext === projectContext && series && series.kind === source.kind &&
      s.frontendRuntimeMode === "orchestrated_gui" && s.activeMaterial === material && !s.jobStatus && !s.hasResult &&
      s.studyKind === source.kind && !s.beamDesignBatch?.runId &&
      p.projectId === projectId && p.modelId === modelId && p.versionId === versionId &&
      s.selectedProjectId === projectId && s.selectedModelId === modelId && s.selectedVersionId === versionId, "scope");
    const meta = series.summary();
    check(s.loadCaseBatch?.contextId === meta.contextId && s.loadCaseBatch.runId === null &&
      meta.status === "idle" && !meta.missing && s.loadCaseBatch.total === meta.total, "context");
    series.assertScope({runId:null});
    return series;
  }
  function ready() {
    check(!dispatched && active() === source && editor().history === history, "closed");
  }
  ready();
  const options = Array.from(grant.names, name => {
    const entry = source.entries.find(e => e.name === name);
    check(entry && !entry.missing, "unknown_case");
    return entry;
  });
  const text = (read: () => string): Adapter => ({
    read: () => ({ role:"text_field",title:"Load case",value:read(),enabled:true,editable:false,clicks:0 }),
  });
  let proposal = JSON.stringify({phase:"ready",count:options.length,nonce:crypto.randomUUID()});
  const controls: Record<string, Adapter> = { receipt:text(() => { ready(); return proposal; }) };
  options.forEach((_,i) => {
    const key = "load_" + (i+1);
    controls[key] = {
      read() {
        ready();
        return {role:"button",title:key,value:key,enabled:selected < 0,editable:false,clicks:Number(selected === i)};
      },
      click(ctx) { ctx.commit(() => {
        ready();
        check(selected < 0,"consumed");
        selected = i;
        proposal = JSON.stringify({phase:"prepared",choice:key,nonce:crypto.randomUUID()});
      }); },
    };
  });

  async function confirm(raw: string, solvedInput: { nodes: unknown; elements: unknown; materials?: unknown }) {
    ready();
    check(selected >= 0 && raw === proposal, "receipt");
    const entry = options[selected];
    const expected = applyLoadCase(source.kind, source.model, entry);
    // Compare to the particular job read by the trusted host. Never infer
    // equality from a matching label or from the editor version alone.
    const resolvedElements = (model: CaseSeries["model"]) =>
      resolveMemberJobInput<typeof model.nodes, typeof model.elements[number]>(model).elements;
    check(solvedInput && rowsMatch(expected.nodes, solvedInput.nodes) &&
      rowsMatch(resolvedElements(expected), solvedInput.elements) && solvedInput.materials === undefined, "job_input");
    const changed = expected !== source.model;
    dispatched = true;
    try {
      const reply = await host.invoke("state/applyLoadCase", { contextId, runId:null, name:entry.name }) as
        {changed:boolean};
      check(reply?.changed === changed, "reply");
      for (let n = 0; changed && !closed && valid() && alive() && editor().series === source && n < 80; n++)
        await new Promise(resolve => setTimeout(resolve,16));
      const after = active(), now = editor().history;
      check((after !== source) === changed && !!now && (history !== now) === changed &&
        after.entries === source.entries && after.model.materials === source.model.materials &&
        rowsMatch(after.model.nodes, solvedInput.nodes) && rowsMatch(resolvedElements(after.model), solvedInput.elements), "input");
      check(await confirmsIdleCases(host,after.summary().contextId,source.entries) &&
        active() === after && editor().history === now, "readback");
      const proof = JSON.stringify({phase:changed ? "applied" : "unchanged",
        choice:"load_" + (selected+1), conditions:entry.conditions.length,
        loadedMembers:entry.member_loads?.length, nonce:crypto.randomUUID()});
      verified = {series:after, history:now, proof};
      return proof;
    } catch {
      closed = true;
      throw Error("case_apply:unconfirmed_check_editor");
    }
  }
  function read() {
    check(verified && active() === verified.series && editor().history === verified.history, "unconfirmed");
    return verified.proof;
  }
  let undoIssued = false, observed = false;
  function grantRestore(proof: string) {
    check(observed && !undoIssued && read() === proof && verified?.series !== source, "restore");
    undoIssued = true;
    return caseUndoVisit(host, editor, source, checkpoint, () => { read(); },
      () => !closed && alive() && valid());
  }
  return { controls, confirm, grantRestore, observe() { read(); return { receipt:text(() => { const value = read(); observed = true; return value; }) }; }, close() { closed = true; } };
}
