import { copyEnCore } from "@/components/workbench/workbench-copy-en-core";
import { copyEnExtended } from "@/components/workbench/workbench-copy-en-extended";
import { copyEsPrimary } from "@/components/workbench/workbench-copy-es-primary";
import { copyJa } from "@/components/workbench/workbench-copy-ja";
import { copyZhCore } from "@/components/workbench/workbench-copy-zh-core";
import { copyZhExtended } from "@/components/workbench/workbench-copy-zh-extended";
import { getWorkbenchWorkflowStorageWriteFailedLabel } from "@/components/workbench/workbench-workflow-storage-copy";
import {
  isBuiltInWorkbenchLanguage,
  type BuiltInWorkbenchLanguage,
  type WorkbenchLanguage,
} from "@/components/workbench/workbench-language-options";
export {
  BUILTIN_WORKBENCH_LANGUAGE_CODES,
  isBuiltInWorkbenchLanguage,
  type BuiltInWorkbenchLanguage,
  type WorkbenchLanguage,
} from "@/components/workbench/workbench-language-options";

type WidenLiteral<T> =
  T extends string ? string
  : T extends number ? number
  : T extends boolean ? boolean
  : T extends readonly (infer U)[] ? readonly WidenLiteral<U>[]
  : T extends object ? { [K in keyof T]: WidenLiteral<T[K]> }
  : T;

const copyEn = {
  ...copyEnCore,
  ...copyEnExtended,
} as const;

const copyZh = {
  ...copyZhCore,
  ...copyZhExtended,
} as const;

export type WorkbenchCopy = WidenLiteral<typeof copyEn>;

export const copyByLanguage: Record<BuiltInWorkbenchLanguage, WorkbenchCopy> = {
  en: copyEn,
  zh: copyZh,
  ja: copyJa,
  es: {
    ...copyEn,
    ...copyEsPrimary,
    kinds: {
      ...copyEn.kinds,
      electrostatic_plane_triangle_2d: "Triángulo electrostático 2D",
      electrostatic_plane_quad_2d: "Cuadrilátero electrostático 2D",
    },
    rail: { ...copyEn.rail, ...copyEsPrimary.rail },
    sections: { ...copyEn.sections, ...copyEsPrimary.sections },
    tabs: { ...copyEn.tabs, ...copyEsPrimary.tabs },
    language: "Idioma",
    workflowStorageWriteFailedLabel: getWorkbenchWorkflowStorageWriteFailedLabel("es"),
    languages: {
      ...copyEn.languages,
      es: "Español",
    },
  },
};

export function resolveWorkbenchBaseCopy(language: WorkbenchLanguage): WorkbenchCopy {
  return isBuiltInWorkbenchLanguage(language) ? copyByLanguage[language] : copyByLanguage.en;
}

export function humanizeSolverFailure(message: string | null | undefined, languageCopy: WorkbenchCopy) {
  if (!message) return null;

  if (message.includes("watchdog marked job stalled")) {
    return languageCopy.translatedWatchdogStalled;
  }

  if (message.includes("watchdog timed out job")) {
    return languageCopy.translatedWatchdogTimedOut;
  }

  if (message.includes("job execution timed out")) {
    return languageCopy.translatedExecutionTimedOut;
  }

  if (message.includes("small-deformation limit")) {
    return `${languageCopy.translatedSmallDeformation} ${languageCopy.translatedConnectivity}`;
  }

  if (message.includes("system is singular")) {
    return `${languageCopy.translatedSingular} ${languageCopy.translatedConnectivity}`;
  }

  if (message.includes("supports or connectivity")) {
    return languageCopy.translatedConnectivity;
  }

  if (message.includes(":timeout") || message.includes("all_agents_failed")) {
    return languageCopy.translatedAgentTimeout;
  }

  return message;
}
