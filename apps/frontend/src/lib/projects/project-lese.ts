export const PROJECT_LESE_VERSION = "kyuubiki.project-lese/v1";
export const LESE_DIRECTORY = "Assets/Scripts/";
export const LESE_FILE_BYTES = 64 * 1024;
export const LESE_PROJECT_BYTES = 256 * 1024;
export const LESE_MAX_FILES = 32;
export const LESE_MAX_BINDINGS = 256;

export type LeseAsset = { guid: string; name: string; source: string };
// A null model_id explicitly means the project itself. No binding means detached.
export type LeseBinding = { script_guid: string; model_id: string | null };
export type ProjectLese = {
  schema_version: typeof PROJECT_LESE_VERSION;
  scripts: LeseAsset[];
  bindings: LeseBinding[];
};

export function emptyProjectLese(): ProjectLese {
  return { schema_version: PROJECT_LESE_VERSION, scripts: [], bindings: [] };
}

// Match native project inspect --json. Never expose source to discovery or logs.
export function leseInventory(assets: ProjectLese) {
  return assets.scripts.map(({ guid, name, source }) => {
    const targets = assets.bindings.filter(link => link.script_guid === guid).map(link => link.model_id);
    return {
      guid, path: LESE_DIRECTORY + name, bytes: encoder.encode(source).length,
      project: targets.includes(null),
      model_ids: targets.filter((id): id is string => id !== null).sort(),
    };
  });
}

export type LeseIssue = "format" | "name" | "duplicate" | "size" | "source" | "target" | "archive" | "sensitive";
export class LeseAssetError extends Error {
  constructor(readonly issue: LeseIssue) {
    super("Invalid project Lese assets: " + issue);
  }
}

export function newLeseGuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function validLeseName(name: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.lese$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name);
}

function fields(value: unknown, ...keys: string[]): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new LeseAssetError("format");
  }
}

const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const encoder = new TextEncoder();

function sourceBytes(source: unknown) {
  if (typeof source !== "string" || !source.trim() || source.includes("\0") || /[\uD800-\uDFFF]/u.test(source)) {
    throw new LeseAssetError("source");
  }
  if (source.length > LESE_FILE_BYTES) throw new LeseAssetError("size");
  // Catch common paste mistakes, not a substitute for keeping secrets out of source.
  if (/\b(?:api[_-]?key|access[_-]?token|password|authorization)\b["']?\s*[:=]\s*["']\S|\bbearer[ \t]+\S+|\bsk-[\w-]{16,}/i.test(source)) {
    throw new LeseAssetError("sensitive");
  }
  const bytes = encoder.encode(source).length;
  if (bytes > LESE_FILE_BYTES) throw new LeseAssetError("size");
  return bytes;
}

export function parseLeseDescriptors(raw: unknown, modelIds: Iterable<string>, external: boolean) {
  fields(raw, "schema_version", "scripts", "bindings");
  if (raw.schema_version !== PROJECT_LESE_VERSION || !Array.isArray(raw.scripts) || !Array.isArray(raw.bindings)) {
    throw new LeseAssetError("format");
  }
  if (raw.scripts.length > LESE_MAX_FILES || raw.bindings.length > LESE_MAX_BINDINGS) throw new LeseAssetError("size");
  const models = new Set<string>();
  for (const id of modelIds) {
    if (typeof id !== "string" || !id.trim() || models.has(id)) throw new LeseAssetError("target");
    models.add(id);
  }
  const guids = new Set<string>();
  const names = new Set<string>();
  let total = 0;
  const scripts = raw.scripts.map((entry: unknown) => {
    fields(entry, "guid", "name", ...(external ? [] : ["source"]));
    const { guid, name } = entry;
    if (typeof guid !== "string" || !guidPattern.test(guid)) throw new LeseAssetError("format");
    if (typeof name !== "string" || !validLeseName(name)) throw new LeseAssetError("name");
    if (guids.has(guid) || names.has(name.toLowerCase())) throw new LeseAssetError("duplicate");
    guids.add(guid);
    names.add(name.toLowerCase());
    if (!external) total += sourceBytes(entry.source);
    if (total > LESE_PROJECT_BYTES) throw new LeseAssetError("size");
    return { guid, name, source: external ? "" : entry.source as string };
  });

  const seen = new Set<string>();
  const bindings = raw.bindings.map((binding: unknown) => {
    fields(binding, "script_guid", "model_id");
    const { script_guid, model_id } = binding;
    if (typeof script_guid !== "string" || !guids.has(script_guid) ||
        (model_id !== null && (typeof model_id !== "string" || !models.has(model_id)))) {
      throw new LeseAssetError("target");
    }
    const key = JSON.stringify([script_guid, model_id]);
    if (seen.has(key)) throw new LeseAssetError("duplicate");
    seen.add(key);
    return { script_guid, model_id };
  });
  return { schema_version: PROJECT_LESE_VERSION, scripts, bindings } satisfies ProjectLese;
}

export function parseProjectLese(raw: unknown, modelIds: Iterable<string>): ProjectLese {
  return parseLeseDescriptors(raw, modelIds, false);
}

export function remapProjectLese(assets: ProjectLese, models: ReadonlyMap<string, string>): ProjectLese {
  const mapped = assets.bindings.map(binding => {
    if (binding.model_id === null) return binding;
    const model_id = models.get(binding.model_id);
    if (!model_id) throw new LeseAssetError("target");
    return { ...binding, model_id };
  });
  return parseProjectLese({ ...assets, bindings: mapped }, models.values());
}

export function attachedScripts(assets: ProjectLese, target: string | null) {
  const guids = new Set(assets.bindings.filter(item => item.model_id === target).map(item => item.script_guid));
  return assets.scripts.filter(file => guids.has(file.guid));
}

export function saveLeseAsset(assets: ProjectLese, asset: LeseAsset, targets: Array<string | null>, modelIds: string[]) {
  const scripts = assets.scripts.slice();
  const index = scripts.findIndex(item => item.guid === asset.guid);
  if (index < 0) scripts.push(asset);
  else scripts[index] = asset;
  // A source edit or rename must not reorder other assets or their links in the manifest.
  const wanted = new Set(targets);
  if (wanted.size !== targets.length) throw new LeseAssetError("duplicate");
  const bindings = assets.bindings.filter(item => item.script_guid !== asset.guid || wanted.delete(item.model_id));
  for (const model_id of wanted) bindings.push({ script_guid: asset.guid, model_id });
  return parseProjectLese({ ...assets, scripts, bindings }, modelIds);
}

export function removeLeseAsset(assets: ProjectLese, guid: string): ProjectLese {
  return {
    ...assets, scripts: assets.scripts.filter(item => item.guid !== guid),
    bindings: assets.bindings.filter(item => item.script_guid !== guid),
  };
}
