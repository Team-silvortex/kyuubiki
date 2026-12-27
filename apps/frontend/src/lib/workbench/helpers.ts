import { KYUUBIKI_PRODUCT_VERSION } from "@/lib/product-version";
import { trackWorkbenchApiConfigurationChange } from "@/lib/api/auth-context";
import { validateAssistantEndpoint } from "@/lib/assistant/model-connection";
import {
  buildWorkbenchGovernanceConfig,
  normalizeWorkbenchGovernanceRuntime,
  type WorkbenchGovernanceConfig,
} from "@/lib/workbench/governance";
import { mergeLanguagePack } from "@/lib/workbench/language-pack-merge";
import {
  readInMemoryWorkbenchSecrets,
  scrubPersistedWorkbenchSecrets,
  WORKBENCH_SECRETS_KEY,
  writeInMemoryWorkbenchSecrets,
  type StoredWorkbenchSecrets,
} from "@/lib/workbench/workbench-secrets";
import type { FrontendRuntimeMode } from "@/lib/api";
export const WORKBENCH_SETTINGS_KEY = "kyuubiki-workbench-settings";
export const WORKBENCH_LANGUAGE_PACKS_KEY = "kyuubiki-workbench-language-packs";
export const WORKBENCH_LANGUAGE_PACK_SCHEMA_VERSION = "kyuubiki.language-pack/v1";
export const WORKBENCH_LANGUAGE_PACK_VERSION_LINE = "daji 3.x";
export const WORKBENCH_LANGUAGE_PACK_TARGET_APP_VERSION = KYUUBIKI_PRODUCT_VERSION;

export type WorkbenchLanguagePackCompatibility = "exact" | "line" | "unscoped" | "mismatch";
export { mergeLanguagePack };
export {
  readInMemoryWorkbenchSecrets,
  WORKBENCH_SECRETS_KEY,
  writeInMemoryWorkbenchSecrets,
};

export type StoredWorkbenchSettings = PersistedWorkbenchSettings & StoredWorkbenchSecrets;

export type WorkbenchLanguagePack = {
  schema_version: string;
  id: string;
  language: string;
  targetSurface?: "workbench";
  name: string;
  version: string;
  versionLine?: string;
  targetAppVersion?: string;
  source: "imported" | "downloaded";
  updatedAt: string;
  description?: string;
  overrides: Record<string, unknown>;
};

type PersistedWorkbenchSettings = {
  theme?: string;
  language?: string;
  showShortcutHints?: boolean;
  immersiveGuardrails?: boolean;
  frontendRuntimeMode?: FrontendRuntimeMode;
  directMeshEndpointsText?: string;
  directMeshSelectionMode?: string;
  assistantMode?: string;
  assistantApiBaseUrl?: string;
  assistantModel?: string;
  governanceConfig?: WorkbenchGovernanceConfig;
};

export type WorkbenchSettingsInput = {
  theme: string;
  language: string;
  showShortcutHints: boolean;
  immersiveGuardrails: boolean;
  frontendRuntimeMode: FrontendRuntimeMode;
  directMeshEndpointsText: string;
  directMeshSelectionMode: string;
  controlPlaneApiToken: string;
  clusterApiToken: string;
  directMeshApiToken: string;
  assistantMode: string;
  assistantApiBaseUrl: string;
  assistantApiKey: string;
  assistantModel: string;
};

export type WorkbenchSettingsReadResult = {
  settings: StoredWorkbenchSettings;
  readable: boolean;
};

export type WorkbenchLanguagePacksReadResult = {
  packs: WorkbenchLanguagePack[];
  readable: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseStoredWorkbenchSettings(value: Record<string, unknown>): PersistedWorkbenchSettings {
  const parsed: PersistedWorkbenchSettings = {};
  const copyString = (key: keyof PersistedWorkbenchSettings) => {
    if (typeof value[key] === "string") parsed[key] = value[key] as never;
  };

  copyString("theme");
  copyString("language");
  copyString("directMeshEndpointsText");
  copyString("assistantApiBaseUrl");
  copyString("assistantModel");
  if (typeof value.showShortcutHints === "boolean") {
    parsed.showShortcutHints = value.showShortcutHints;
  }
  if (typeof value.immersiveGuardrails === "boolean") {
    parsed.immersiveGuardrails = value.immersiveGuardrails;
  }
  if (value.frontendRuntimeMode === "orchestrated_gui" || value.frontendRuntimeMode === "direct_mesh_gui") {
    parsed.frontendRuntimeMode = value.frontendRuntimeMode;
  }
  if (value.directMeshSelectionMode === "healthiest" || value.directMeshSelectionMode === "first_reachable") {
    parsed.directMeshSelectionMode = value.directMeshSelectionMode;
  }
  if (value.assistantMode === "local" || value.assistantMode === "llm") {
    parsed.assistantMode = value.assistantMode;
  }
  if (isRecord(value.governanceConfig)) {
    parsed.governanceConfig = value.governanceConfig as WorkbenchGovernanceConfig;
  }
  return parsed;
}

const retiredPreferenceKeys = [
  "controlPlaneApiToken", "clusterApiToken", "directMeshApiToken", "assistantApiKey",
] as const satisfies readonly (keyof StoredWorkbenchSecrets)[];


export function safeStorageGetResult(): WorkbenchSettingsReadResult {
  if (typeof window === "undefined") return { settings: {}, readable: false };

  const unreadableResult = (): WorkbenchSettingsReadResult => ({
    settings: { ...readInMemoryWorkbenchSecrets() },
    readable: false,
  });

  // Only discard the former session slot. Loading preferences must never
  // import credentials or replace those supplied by the active session.
  try {
    scrubPersistedWorkbenchSecrets();
  } catch {
    // The browser can block session storage independently of local preferences.
  }

  let parsedSettings: PersistedWorkbenchSettings;
  let needsCleanup: boolean;
  try {
    const raw = window.localStorage.getItem(WORKBENCH_SETTINGS_KEY);
    const stored: unknown = raw === null ? {} : JSON.parse(raw);
    if (!isRecord(stored)) return unreadableResult();
    parsedSettings = parseStoredWorkbenchSettings(stored);
    needsCleanup = retiredPreferenceKeys.some(key => Object.hasOwn(stored, key));
  } catch {
    return unreadableResult();
  }

  const endpoint = parsedSettings.assistantApiBaseUrl;
  if (endpoint !== undefined) {
    const normalized = validateAssistantEndpoint(endpoint).normalized ?? "";
    if (!normalized) {
      // Do not rebind a model credential to a fallback/default endpoint.
      writeInMemoryWorkbenchSecrets({ ...readInMemoryWorkbenchSecrets(), assistantApiKey: undefined });
    }
    parsedSettings.assistantApiBaseUrl = normalized;
    needsCleanup ||= normalized !== endpoint;
  }

  let readable = true;
  if (needsCleanup) {
    try {
      trackWorkbenchApiConfigurationChange(() => {
        window.localStorage.setItem(WORKBENCH_SETTINGS_KEY, JSON.stringify(parsedSettings));
      });
    } catch {
      readable = false;
    }
  }

  const normalized = normalizeWorkbenchGovernanceRuntime({
    frontendRuntimeMode: parsedSettings.frontendRuntimeMode ?? "orchestrated_gui",
    directMeshEndpointsText: parsedSettings.directMeshEndpointsText ?? "",
  });

  return {
    settings: {
      ...parsedSettings,
      frontendRuntimeMode: normalized.frontendRuntimeMode,
      directMeshEndpointsText: normalized.directMeshEndpointsText,
      ...readInMemoryWorkbenchSecrets(),
    },
    readable,
  };
}

export function sanitizeWorkbenchSettings(input: WorkbenchSettingsInput): PersistedWorkbenchSettings {
  const normalized = normalizeWorkbenchGovernanceRuntime({
    frontendRuntimeMode: input.frontendRuntimeMode,
    directMeshEndpointsText: input.directMeshEndpointsText,
  });

  return {
    theme: input.theme,
    language: input.language,
    showShortcutHints: input.showShortcutHints,
    immersiveGuardrails: input.immersiveGuardrails,
    frontendRuntimeMode: normalized.frontendRuntimeMode,
    directMeshEndpointsText: normalized.directMeshEndpointsText,
    directMeshSelectionMode: input.directMeshSelectionMode,
    assistantMode: input.assistantMode,
    assistantApiBaseUrl: validateAssistantEndpoint(input.assistantApiBaseUrl).normalized ?? "",
    assistantModel: input.assistantModel.trim(),
    governanceConfig: buildWorkbenchGovernanceConfig({
      frontendRuntimeMode: normalized.frontendRuntimeMode,
      directMeshEndpointsText: normalized.directMeshEndpointsText,
      controlPlaneApiToken: input.controlPlaneApiToken,
      clusterApiToken: input.clusterApiToken,
      directMeshApiToken: input.directMeshApiToken,
    }),
  };
}

export function sanitizeWorkbenchSecrets(input: WorkbenchSettingsInput): StoredWorkbenchSecrets {
  return {
    ...(input.controlPlaneApiToken.trim()
      ? { controlPlaneApiToken: input.controlPlaneApiToken.trim() }
      : {}),
    ...(input.clusterApiToken.trim() ? { clusterApiToken: input.clusterApiToken.trim() } : {}),
    ...(input.directMeshApiToken.trim()
      ? { directMeshApiToken: input.directMeshApiToken.trim() }
      : {}),
    ...(input.assistantApiKey.trim() ? { assistantApiKey: input.assistantApiKey.trim() } : {}),
  };
}

export function persistWorkbenchSettings(input: WorkbenchSettingsInput): boolean {
  if (typeof window === "undefined") return false;

  try {
    trackWorkbenchApiConfigurationChange(() => {
      window.localStorage.setItem(
        WORKBENCH_SETTINGS_KEY,
        JSON.stringify(sanitizeWorkbenchSettings(input)),
      );
    });
    writeInMemoryWorkbenchSecrets(sanitizeWorkbenchSecrets(input));
    scrubPersistedWorkbenchSecrets();
    return true;
  } catch {
    return false;
  }
}

function isWorkbenchLanguagePack(entry: unknown): entry is WorkbenchLanguagePack {
  return (
    isRecord(entry) &&
    typeof entry.id === "string" &&
    typeof entry.schema_version === "string" &&
    typeof entry.language === "string" &&
    (entry.targetSurface === undefined || entry.targetSurface === "workbench") &&
    typeof entry.name === "string" &&
    typeof entry.version === "string" &&
    (entry.versionLine === undefined || typeof entry.versionLine === "string") &&
    (entry.targetAppVersion === undefined || typeof entry.targetAppVersion === "string") &&
    (entry.source === "imported" || entry.source === "downloaded") &&
    typeof entry.updatedAt === "string" &&
    isRecord(entry.overrides)
  );
}

export function readWorkbenchLanguagePacksResult(): WorkbenchLanguagePacksReadResult {
  if (typeof window === "undefined") return { packs: [], readable: false };

  try {
    const raw = window.localStorage.getItem(WORKBENCH_LANGUAGE_PACKS_KEY);
    if (raw === null) return { packs: [], readable: true };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { packs: [], readable: false };
    const packs = parsed.filter(isWorkbenchLanguagePack);
    return { packs, readable: packs.length === parsed.length };
  } catch {
    return { packs: [], readable: false };
  }
}

export function readWorkbenchLanguagePacks(): WorkbenchLanguagePack[] {
  return readWorkbenchLanguagePacksResult().packs;
}

export function persistWorkbenchLanguagePacks(packs: WorkbenchLanguagePack[]): boolean {
  if (typeof window === "undefined" || !packs.every(isWorkbenchLanguagePack)) return false;
  try {
    window.localStorage.setItem(WORKBENCH_LANGUAGE_PACKS_KEY, JSON.stringify(packs));
    return true;
  } catch {
    return false;
  }
}

export function getWorkbenchLanguagePackCompatibility(
  pack: Pick<WorkbenchLanguagePack, "versionLine" | "targetAppVersion">,
): WorkbenchLanguagePackCompatibility {
  const versionLine = pack.versionLine?.trim();
  const targetAppVersion = pack.targetAppVersion?.trim();

  if (targetAppVersion && targetAppVersion !== WORKBENCH_LANGUAGE_PACK_TARGET_APP_VERSION) {
    return "mismatch";
  }

  if (versionLine && versionLine !== WORKBENCH_LANGUAGE_PACK_VERSION_LINE) {
    return "mismatch";
  }

  if (targetAppVersion === WORKBENCH_LANGUAGE_PACK_TARGET_APP_VERSION) {
    return "exact";
  }

  if (versionLine === WORKBENCH_LANGUAGE_PACK_VERSION_LINE) {
    return "line";
  }

  return "unscoped";
}

export function parseDirectMeshEndpoints(value: string) {
  return [...new Set(value.split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean))];
}


export function scientific(value: number | null | undefined, digits = 3): string {
  return typeof value === "number" ? value.toExponential(digits) : "--";
}

// Decimal-place rounding can turn a real load or cross-section into zero.
export function compactStudyNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "--";
  const exact = String(value);
  if (exact.length <= 10) return exact;
  const rounded = String(Number(value.toPrecision(7)));
  return rounded.length <= 10 ? rounded : value.toExponential(3);
}

type NodalLoad = { load_x?: number; load_y?: number; load_z?: number };

export function formatNodalLoads(nodes: readonly NodalLoad[]): string {
  const totals = ["x", "y", "z"].map(axis => ({ axis, sum: 0, correction: 0, absolute: 0 }));
  function add(total: typeof totals[number], value = 0) {
    if (value === 0) return;
    // Opposing loads can leave a small, physically significant resultant.
    const sum = total.sum;
    const next = sum + value;
    total.correction += Math.abs(sum) >= Math.abs(value) ? (sum - next) + value : (value - next) + sum;
    total.sum = next;
    total.absolute += Math.abs(value);
  }
  for (const node of nodes) {
    add(totals[0], node.load_x);
    add(totals[1], node.load_y);
    add(totals[2], node.load_z);
  }
  const parts: string[] = [];
  for (const { axis, sum, correction, absolute } of totals) {
    if (absolute === 0) continue;
    const force = sum + correction;
    if (!Number.isFinite(force)) return "--";
    parts.push(`ΣF${axis} ${compactStudyNumber(force)} N`);
    if (force === 0) parts.push(`Σ|F${axis}| ${compactStudyNumber(absolute)} N`);
  }
  return parts.join(" · ") || "0 N";
}

export function fixed(value: number | null | undefined, digits = 2): string {
  return typeof value === "number" ? value.toFixed(digits) : "--";
}

// A sweep can render thousands of job and result timestamps in the same frame.
// Keys are limited to the four resolved locales below, never per job or per user input.
const timeFormats = new Map<string, Intl.DateTimeFormat>();

export function formatTime(value: string | undefined, language: string): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const locale = language === "zh" ? "zh-CN" : language === "ja" ? "ja-JP" : language === "es" ? "es-ES" : "en-US";
  let formatter = timeFormats.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
    timeFormats.set(locale, formatter);
  }
  return formatter.format(date);
}

export function formatMilliseconds(value: number | null | undefined) {
  if (typeof value !== "number" || Number.isNaN(value)) return "--";
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}s`;
  }
  return `${Math.round(value)} ms`;
}
