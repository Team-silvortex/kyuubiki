import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveWorkbenchBaseCopy } from "../../src/components/workbench/workbench-copy.ts";
import { mergeLanguagePack } from "../../src/lib/workbench/language-pack-merge.ts";
import { loadBuiltinWorkbenchLanguagePackForLanguage, WORKBENCH_MAINSTREAM_LANGUAGE_PACK_LOCALES }
  from "../../src/components/workbench/workbench-language-pack-catalog.ts";
import { BUILTIN_WORKBENCH_LANGUAGE_CODES } from "../../src/components/workbench/workbench-language-options.ts";
import { buildWorkbenchWorkflowLabels } from "../../src/components/workbench/workbench-shell-copy-composition.ts";
import type { CopyRow } from "./ui-copy-contract.ts";

export const root = new URL("../../../../", import.meta.url);
export const readJson = (file: string) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
type Module = { source: string; entry?: string; adapter?: string };
const contract: {
  schema_version: string; localeSource: string; builtins: string[];
  modules: Record<string, Module>; composedSources: Record<string, string>; nonDictionarySources: Record<string, string>;
} = readJson("config/localization/ui-copy-modules.json");

export const modules = contract.modules;
const extensions: string[] = readJson(contract.localeSource).locales.map(({ language }: { language: string }) => language);
export const languages = [...contract.builtins, ...extensions];
const ui = (source: string) => import(new URL(source, root).href);

export function checkModuleInventory() {
  assert.equal(contract.schema_version, "kyuubiki.ui-copy-modules/v1");
  assert.deepEqual(contract.builtins, BUILTIN_WORKBENCH_LANGUAGE_CODES);
  assert.equal(new Set(languages).size, languages.length);
  assert.deepEqual(WORKBENCH_MAINSTREAM_LANGUAGE_PACK_LOCALES.map(item => item.language).sort(), [...extensions].sort());
  const sources = new Set(Object.values(modules).map(m => m.source));
  for (const [source, owner] of Object.entries(contract.composedSources)) {
    assert(Object.hasOwn(modules, owner), source + ": missing owning module " + owner);
    sources.add(source);
  }
  for (const [source, reason] of Object.entries(contract.nonDictionarySources)) {
    assert(reason.trim(), source);
    sources.add(source);
  }
  const roots = ["apps/frontend/src", "apps/desktop-shared/src", "apps/hub-gui/ui", "apps/installer-gui/ui", "apps/workbench-gui/ui"];
  for (const dir of roots) {
    const files = readdirSync(fileURLToPath(new URL(dir, root)), { recursive: true, encoding: "utf8" });
    for (const item of files) {
      const path = dir + "/" + item.replaceAll("\\", "/");
      if (/(?:-|\/)copy\.[jt]sx?$/.test(path)) {
        assert(sources.has(path), "Register the UI copy module in config/localization/ui-copy-modules.json: " + path);
      }
    }
  }
  for (const file of sources) {
    assert(roots.some(dir => file.startsWith(dir + "/")) && !file.includes(".."), file);
    assert(readFileSync(new URL(file, root)).length, file);
  }
}

async function hubRow(base: Record<string, unknown>, language: string): Promise<CopyRow> {
  const { bundledHubCopy, resolveHubCopy } = await ui("apps/hub-gui/ui/hub-copy-registry.js");
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
  let layer = {};
  if (extensions.includes(language)) {
    const path = "language-packs/hub/" + language.toLowerCase() + ".json";
    const pack = readJson("apps/hub-gui/ui/" + path);
    assert.deepEqual(pack, readJson(path), "stale Hub mirror: " + language);
    assert.equal(pack.language, language);
    base = { ...base, [language]: bundledHubCopy(base.en, language, pack) };
    layer = { fallback: "en", supplied: pack.overrides };
  }
  return { language, labels: resolveHubCopy(base, language, { storage }), ...layer };
}

async function workbenchRow(language: string, subgraph?: (language: string, overrides: unknown) => unknown): Promise<CopyRow> {
  const base = resolveWorkbenchBaseCopy(language);
  const pack = extensions.includes(language) ? await loadBuiltinWorkbenchLanguagePackForLanguage(language) : null;
  if (extensions.includes(language)) assert.equal(pack?.language, language);
  const merged = mergeLanguagePack(base, pack?.overrides);
  if (subgraph) {
    const { subgraphCopy } = buildWorkbenchWorkflowLabels(merged);
    return { language, labels: subgraph(language, subgraphCopy), supplied: subgraphCopy,
      fallback: pack ? (language === "zh-TW" ? "zh" : "en") : undefined };
  }
  return { language, labels: merged, supplied: pack?.overrides, fallback: pack ? "en" : undefined };
}

export async function resolveRows({ source, entry, adapter }: Module): Promise<CopyRow[]> {
  const api = await ui(source);
  if (adapter === "installer") {
    assert.deepEqual(api.installerLanguageOptions.map((item: { value: string }) => item.value).sort(), [...languages].sort());
  }
  const rows: CopyRow[] = [];
  for (const language of languages) {
    if (adapter === "hub") rows.push(await hubRow(api.HUB_I18N, language));
    else if (adapter === "installer") {
      const result = await api.ensureInstallerLanguagePack(language);
      assert.equal(result.status, extensions.includes(language) ? "loaded" : "builtin", language);
      rows.push({ language, labels: api.installerShellCopyFor(language) });
    } else if (adapter === "workbench") {
      assert.equal(api.resolveWorkbenchBaseCopy, resolveWorkbenchBaseCopy);
      rows.push(await workbenchRow(language));
    } else {
      assert(entry && typeof api[entry] === "function", source + ": unknown entry " + entry);
      if (adapter === "subgraph") rows.push(await workbenchRow(language, api[entry]));
      else {
        assert.equal(adapter, undefined, source + ": unknown adapter");
        const rtl = ["ar", "fa", "he", "ur"].includes(language);
        const labels = entry === "dockLayoutCopy" ? api[entry](language, rtl) : api[entry](language);
        rows.push({ language, labels });
      }
    }
  }
  return rows;
}
