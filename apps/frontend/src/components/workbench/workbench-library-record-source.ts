import { captureWorkbenchApiAuthority } from "@/lib/api/auth-context";
import { createWorkbenchAdminRecordSources } from "./workbench-admin-record-source";

export const workbenchLibraryRecordSources = createWorkbenchAdminRecordSources(() =>
  captureWorkbenchApiAuthority("/api/v1/projects"));

export const workbenchLibraryVersionSources = createWorkbenchAdminRecordSources(() =>
  captureWorkbenchApiAuthority("/api/v1/models", "/api/v1/model-versions"));

export function projectCatalogState(
  projects: readonly object[] | null | undefined,
  recovery?: { issues: readonly { channel: string }[] } | null,
) {
  return {
    projectCatalogLoaded: Boolean(workbenchLibraryRecordSources.sourceOf(projects)),
    projectCatalogReadFailed: recovery?.issues.some((issue) => issue.channel === "projects") === true,
  };
}
