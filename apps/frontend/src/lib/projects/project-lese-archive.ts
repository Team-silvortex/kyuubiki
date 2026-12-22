import type JSZip from "jszip";
import type { ProjectAssetMetaRecord, ProjectAssetReferenceRecord, ProjectFileManifest } from "./project-format-contract";
import {
  LESE_DIRECTORY, LESE_FILE_BYTES, LESE_PROJECT_BYTES, LeseAssetError, parseLeseDescriptors,
  type LeseAsset, type ProjectLese,
} from "./project-lese.ts";

export function leseMetadata({ guid, name }: LeseAsset): ProjectAssetMetaRecord {
  return {
    guid, meta_version: "kyuubiki.asset-meta/v1", kind: "lese_script", source_id: guid,
    name, path: LESE_DIRECTORY + name,
  };
}

const scriptPath = /^assets\/scripts(?:\/|$)/i;

type CatalogEntry = ProjectAssetMetaRecord;
type Link = ProjectAssetReferenceRecord;
type ScriptIndex = {
  lese?: ProjectLese;
  project?: { project_id: string };
  models?: { model_id: string }[];
  project_file_manifest?: ProjectFileManifest;
  asset_catalog?: CatalogEntry[];
  asset_references?: Link[];
};

function sameMetadata(actual: CatalogEntry, expected: CatalogEntry) {
  return actual && Object.entries(expected).every(([key, value]) => actual[key as keyof CatalogEntry] === value);
}

function checkScriptGraph(
  bundle: ScriptIndex,
  catalog: CatalogEntry[] = [],
  references: Link[] = [],
  required = false,
) {
  if (!Array.isArray(catalog) || !Array.isArray(references)) throw new LeseAssetError("archive");
  const files = catalog.filter(item => item?.kind === "lese_script");
  const declared = bundle.lese?.scripts ?? [];
  const ids = new Set(declared.map(item => item.guid));
  const isLink = (item: Link) => item?.relation === "lese_binding" || ids.has(item?.to_guid) || ids.has(item?.from_guid);
  const actual = references.filter(isLink);
  if (!declared.length || (!required && !files.length && !actual.length)) {
    if (files.length || actual.length || catalog.some(item => scriptPath.test(item?.path))) throw new LeseAssetError("archive");
    return;
  }
  if (files.length !== declared.length || declared.some(file =>
    !files.some(item => sameMetadata(item, leseMetadata(file))))) throw new LeseAssetError("archive");
  const { assetReferences } = projectLeseIndex(bundle, catalog, references);
  const byLink = (link: Link) => JSON.stringify([link.from_guid, link.relation, link.to_guid]);
  const expected = new Set(assetReferences.filter(isLink).map(byLink));
  if (expected.size !== declared.length + bundle.lese!.bindings.length ||
      actual.some(link => !expected.delete(byLink(link))) || expected.size) throw new LeseAssetError("archive");
}

export function checkProjectLeseIndex(bundle: ScriptIndex, required = false) {
  checkScriptGraph(bundle, bundle.asset_catalog ?? [], bundle.asset_references ?? [], required);
}

export function projectLeseIndex(
  bundle: ScriptIndex, catalog: ProjectAssetMetaRecord[], references: ProjectAssetReferenceRecord[],
) {
  const { lese } = bundle;
  if (!lese) return { assetCatalog: catalog, assetReferences: references };
  const assetCatalog = catalog.filter(entry => entry.kind !== "lese_script");
  const models = assetCatalog.filter(entry => entry?.kind === "model");
  const owners = new Map(models.map(entry => [entry.source_id, entry.guid]));
  const projects = assetCatalog.filter(entry => entry?.kind === "project" && entry.source_id === bundle.project?.project_id);
  const project = projects[0];
  const existing = new Set(assetCatalog.map(entry => entry?.guid));
  if (!project?.guid || projects.length !== 1 || owners.size !== models.length ||
      existing.size !== assetCatalog.length || assetCatalog.some(entry => !entry?.guid || scriptPath.test(entry.path))) throw new LeseAssetError("archive");
  const ids = new Set(catalog.filter(entry => entry.kind === "lese_script").map(entry => entry.guid));
  const assetReferences = references.filter(entry =>
    entry.relation !== "lese_binding" && !(entry.relation === "contains" && ids.has(entry.to_guid)));
  for (const script of lese.scripts) {
    if (existing.has(script.guid)) throw new LeseAssetError("duplicate");
    assetCatalog.push(leseMetadata(script));
    assetReferences.push({ from_guid: project.guid, relation: "contains", to_guid: script.guid });
  }
  for (const { script_guid, model_id } of lese.bindings) {
    const owner = model_id === null ? project.guid : owners.get(model_id);
    if (!owner) throw new LeseAssetError("target");
    assetReferences.push({ from_guid: owner, relation: "lese_binding", to_guid: script_guid });
  }
  return { assetCatalog, assetReferences };
}

export function writeLeseEntries(zip: JSZip, lese: ProjectLese) {
  const scripts = lese.scripts.map(asset => {
    const meta = leseMetadata(asset);
    if (zip.file(meta.path) || zip.file(meta.path + ".meta")) throw new LeseAssetError("archive");
    zip.file(meta.path, asset.source);
    zip.file(meta.path + ".meta", JSON.stringify(meta));
    return { guid: asset.guid, name: asset.name };
  });
  return { ...lese, scripts };
}

// JSZip's async() accumulates the entire entry. Bound inflated bytes before decoding.
function readEntry(zip: JSZip, path: string, limit: number) {
  const entry = zip.file(path);
  if (!entry || entry.unsafeOriginalName !== path) throw new LeseAssetError("archive");
  const stream = (entry as JSZip.JSZipObject & {
    internalStream(type: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array>;
  }).internalStream("uint8array");
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let used = 0;
    stream.on("data", bytes => {
      if (used + bytes.length > limit) {
        stream.pause();
        reject(new LeseAssetError("size"));
        return;
      }
      chunks.push(bytes);
      used += bytes.length;
    }).on("error", () => reject(new LeseAssetError("archive")))
      .on("end", () => {
        if (chunks.length === 1) return resolve(chunks[0]);
        const buffer = new Uint8Array(used);
        let offset = 0;
        for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
        resolve(buffer);
      }).resume();
  });
}

export async function readLeseEntries(zip: JSZip, raw: ScriptIndex) {
  const paths = new Set(Object.keys(zip.files).filter(path => scriptPath.test(path) && !zip.files[path].dir));
  if (!Object.hasOwn(raw, "lese")) {
    if (paths.size) throw new LeseAssetError("archive");
    checkProjectLeseIndex(raw);
    return;
  }
  const lese = parseLeseDescriptors(raw.lese, (raw.models ?? []).map(model => model.model_id), true);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  raw.lese = lese;
  checkProjectLeseIndex(raw, true);
  if (lese.scripts.length) {
    const layout = raw.project_file_manifest;
    if (!layout?.asset_catalog_path || !layout.asset_references_path) throw new LeseAssetError("archive");
    const readIndex = async (path: string) => {
      if (typeof path !== "string" || /[:\\]/.test(path) ||
          path.split("/").some(part => !part || part === "." || part === "..")) throw new LeseAssetError("archive");
      const bytes = await readEntry(zip, path, 64 * 1024 * 1024);
      try { return JSON.parse(decoder.decode(bytes)); }
      catch { throw new LeseAssetError("archive"); }
    };
    const catalog = await readIndex(layout.asset_catalog_path);
    const references = await readIndex(layout.asset_references_path);
    checkScriptGraph(raw, catalog, references, true);
  }
  let remaining = LESE_PROJECT_BYTES;
  for (const asset of lese.scripts) {
    const meta = leseMetadata(asset);
    if (!paths.delete(meta.path) || !paths.delete(meta.path + ".meta")) throw new LeseAssetError("archive");
    const bytes = await readEntry(zip, meta.path, Math.min(LESE_FILE_BYTES, remaining));
    remaining -= bytes.length;
    const sidecar = await readEntry(zip, meta.path + ".meta", 2048);
    try {
      const actual = JSON.parse(decoder.decode(sidecar));
      if (!sameMetadata(actual, meta)) throw new Error();
      asset.source = decoder.decode(bytes);
    } catch {
      throw new LeseAssetError("archive");
    }
  }
  if (paths.size) throw new LeseAssetError("archive");
}
