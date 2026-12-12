import { resolveWorkbenchBackendTarget } from "../api/backend-target.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types.ts";

const nativeOrigins = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);
const type = "kyuubiki:open-existing-project/v1";

export function listenForProjectHandoff(host: Window, editor: NonNullable<Window["__kyuubikiGui"]>) {
  if (host.parent === host || new URLSearchParams(host.location.search).get("desktopLayout") !== "1") return () => {};
  const receive = async (event: MessageEvent) => {
    const data = event.data, port = event.ports[0];
    if (event.source !== host.parent || !nativeOrigins.has(event.origin) || !port || data?.type !== type) return;
    const snapshot = () => editor.state() as Partial<WorkbenchScriptSnapshot>;
    const local = () => {
      const target = resolveWorkbenchBackendTarget();
      return target.source !== "unavailable" && ["", host.location.origin, "http://127.0.0.1:4000"].includes(target.baseUrl)
        && snapshot()?.frontendRuntimeMode === "orchestrated_gui";
    };
    try {
      if (typeof data.verifyProjectId === "string") {
        const state = snapshot();
        port.postMessage({ confirmed: local() && state.projectCatalogLoaded === true &&
          !!data.verifyProjectId && state.selectedProjectId === data.verifyProjectId });
      } else if (data.probe === true) {
        const state = snapshot();
        const ready = state.projectCatalogLoaded === true;
        port.postMessage(!ready && state.projectCatalogReadFailed && local()
          ? { ready: false, reason: "catalog_unavailable" } : { ready });
      } else if (local() && snapshot().projectCatalogLoaded && typeof data.projectId === "string" &&
          data.projectId && data.projectId.length <= 256 && Number.isSafeInteger(data.expires) && Date.now() < data.expires) {
        const until = Math.min(Date.now() + 2500, data.expires);
        const result = await editor.invoke("project/select", { projectId: data.projectId, preserveIfActive: true, validUntil: until }) as
          { ok?: boolean; projectId?: unknown } | null;
        if (result?.ok !== true || result.projectId !== data.projectId) throw Error();
        while (local() && snapshot().selectedProjectId !== data.projectId && Date.now() < until)
          await new Promise(resolve => host.setTimeout(resolve, 25));
        port.postMessage({ selected: local() && Date.now() < until ? snapshot().selectedProjectId : null });
      } else {
        port.postMessage({ selected: null });
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const reason = code === "handoff:catalog_unavailable" ? "catalog_unavailable" :
        code === "handoff:project_not_found" ? "project_not_found" : null;
      port.postMessage({ selected: null, ...(reason && { reason }) });
    } finally {
      port.close();
    }
  };
  host.addEventListener("message", receive);
  return () => host.removeEventListener("message", receive);
}
