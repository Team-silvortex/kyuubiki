"use client";

import {
  downloadWorkbenchLanguagePackTemplate,
  exportWorkbenchInstalledLanguagePack,
  installBuiltinWorkbenchLanguagePack,
  importWorkbenchLanguagePack,
  removeWorkbenchLanguagePack,
} from "@/components/workbench/workbench-language-pack-controller";
import {
  downloadWorkbenchSecurityEventCsvExport,
  downloadWorkbenchSecurityEventExport,
} from "@/components/workbench/workbench-export-controller";
import type { WorkbenchRootState } from "./workbench-root-state";
import type { WorkbenchSession } from "./workbench-session-composition";

type SystemActions = Pick<WorkbenchRootState["shellState"], "language" | "t" | "activeLanguagePack" | "setLanguagePacks">
  & Pick<WorkbenchSession["adminSecurityState"], "securityEventWindowFilter" | "securityEventSourceFilter" |
    "securityEventRiskFilter" | "securityEventStatusFilter" | "securityEventActionFilter">
  & { setMessage: (value: string) => void };

export function createWorkbenchSystemActions(args: SystemActions) {
  const handleDownloadLanguagePackTemplate = () => {
    downloadWorkbenchLanguagePackTemplate({ language: args.language, copy: args.t, setMessage: args.setMessage });
  };

  const handleExportInstalledLanguagePack = () => {
    exportWorkbenchInstalledLanguagePack({
      language: args.language,
      activeLanguagePack: args.activeLanguagePack,
      setMessage: args.setMessage,
    });
  };

  const handleImportLanguagePack = async (file: File) => {
    await importWorkbenchLanguagePack({
      file,
      language: args.language,
      setLanguagePacks: args.setLanguagePacks,
      setMessage: args.setMessage,
    });
  };

  const handleRemoveLanguagePack = (packId: string) => {
    removeWorkbenchLanguagePack({
      packId,
      setLanguagePacks: args.setLanguagePacks,
      language: args.language,
      setMessage: args.setMessage,
    });
  };

  const handleInstallCatalogLanguagePack = async (packId: string) => {
    await installBuiltinWorkbenchLanguagePack({
      packId,
      language: args.language,
      setLanguagePacks: args.setLanguagePacks,
      setMessage: args.setMessage,
    });
  };

  const exportOptions = {
    language: args.language,
    securityEventWindowFilter: args.securityEventWindowFilter,
    securityEventSourceFilter: args.securityEventSourceFilter,
    securityEventRiskFilter: args.securityEventRiskFilter,
    securityEventStatusFilter: args.securityEventStatusFilter,
    securityEventActionFilter: args.securityEventActionFilter,
    setMessage: args.setMessage,
    labels: { initialFailed: args.t.initialFailed },
  };

  return {
    handleDownloadLanguagePackTemplate,
    handleExportInstalledLanguagePack,
    handleImportLanguagePack,
    handleRemoveLanguagePack,
    handleInstallCatalogLanguagePack,
    downloadSecurityEventExport: () => downloadWorkbenchSecurityEventExport(exportOptions),
    downloadSecurityEventCsvExport: () => downloadWorkbenchSecurityEventCsvExport(exportOptions),
  };
}
