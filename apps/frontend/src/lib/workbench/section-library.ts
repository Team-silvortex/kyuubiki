import { applySectionProfile, calculateSection, sectionFields, type MemberFamily,
  type SectionMesh, type SectionProfile, type SectionProperties } from "./section-profiles.ts";

export type SectionAsset = {
  id: number;
  name: string;
  profile: SectionProfile;
  member_ids: string[];
};

export type SectionEdit =
  | { kind: "once"; profile: SectionProfile }
  | { kind: "create"; name: string; profile: SectionProfile }
  | { kind: "link" | "remove"; id: number }
  | { kind: "update"; id: number; name: string; profile: SectionProfile }
  | { kind: "detach" };

// Object spread and immutable undo snapshots retain the authoring data. JSON jobs
// never see it; only the study serializer writes the versioned library.
const library = Symbol("section_library");
type Annotated = SectionMesh & { [library]?: readonly SectionAsset[] };
const empty: readonly SectionAsset[] = [];

export function sectionAssets(model: SectionMesh) {
  return (model as Annotated)[library] ?? empty;
}

export function savedSections(model: SectionMesh) {
  const assets = sectionAssets(model);
  return assets.length ? { section_library: { schema_version: 1, assets } } : {};
}

export function validSectionName(value: string, assets: readonly SectionAsset[], except?: number) {
  const name = value.trim().normalize("NFC");
  return name.length > 0 && name.length <= 80 && !/[\x00-\x1f\x7f]/.test(name)
    && !assets.some(item => item.id !== except && item.name.toLowerCase() === name.toLowerCase());
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const fields = {
  rectangle: ["width", "height"], round: ["diameter"], tube: ["diameter", "wall"],
  i: ["width", "height", "web", "flange"],
} as const;

function validProfile(value: unknown): value is SectionProfile {
  if (!record(value) || typeof value.shape !== "string" || !Object.hasOwn(fields, value.shape)) return false;
  const keys = fields[value.shape as SectionProfile["shape"]];
  const rotation = value.shape === "rectangle" || value.shape === "i";
  return Object.keys(value).length === keys.length + (rotation ? 2 : 1)
    && keys.every(key => typeof value[key] === "number") && (!rotation || typeof value.rotated === "boolean")
    && !!calculateSection(value as SectionProfile);
}

export function sameSection(left: SectionProfile, right: SectionProfile) {
  return left.shape === right.shape && Object.entries(left).every(([key, value]) => Reflect.get(right, key) === value);
}

function matches(row: SectionMesh["elements"][number], family: MemberFamily, values: SectionProperties) {
  return sectionFields[family].every(field => row[field] === values[field]);
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("section_library: invalid definition, member reference or inconsistent section properties");
}

const families = {
  frame_2d: "frame", thermal_frame_2d: "thermalFrame", beam_1d: "beam", thermal_beam_1d: "thermalBeam",
  truss_2d: "truss", truss_3d: "truss", thermal_truss_2d: "truss", thermal_truss_3d: "truss",
} as const;

export function restoreSections(kind: string, model: SectionMesh, raw: unknown) {
  check(Object.hasOwn(families, kind) && record(raw) && raw.schema_version === 1 && Array.isArray(raw.assets));
  const family = families[kind as keyof typeof families];
  const available = new Map(model.elements.map(row => [row.id, row]));
  check(available.size === model.elements.length);
  const ids = new Set<number>();
  const names = new Set<string>();
  const assets: SectionAsset[] = [];
  for (const asset of raw.assets) {
    check(record(asset) && typeof asset.id === "number" && Number.isSafeInteger(asset.id) && asset.id > 0
      && !ids.has(asset.id) && typeof asset.name === "string" && validSectionName(asset.name, [])
      && validProfile(asset.profile) && Array.isArray(asset.member_ids));
    const name = asset.name.trim().normalize("NFC");
    check(!names.has(name.toLowerCase()));
    names.add(name.toLowerCase());
    ids.add(asset.id);
    const values = calculateSection(asset.profile)!;
    for (const id of asset.member_ids) {
      const row = available.get(id);
      check(row && matches(row, family, values));
      available.delete(id);
    }
    assets.push({ id: asset.id, name, profile: asset.profile, member_ids: asset.member_ids });
  }
  if (assets.length) (model as Annotated)[library] = assets;
}

// Direct edits to A/I/W/h turn only those members into independent sections.
// Drop removed IDs immediately, before another member can reuse the same ID.
export function reconcileSections<T extends SectionMesh>(previous: T, next: T, family: MemberFamily): T {
  const assets = sectionAssets(next);
  if (!assets.length || assets !== sectionAssets(previous) || previous.elements === next.elements) return next;
  const rows = new Map(next.elements.map(row => [row.id, row]));
  let changed = false;
  const updated = assets.map(asset => {
    if (!asset.member_ids.length) return asset;
    const values = calculateSection(asset.profile)!;
    const member_ids = asset.member_ids.filter(id => {
      const row = rows.get(id);
      return row && matches(row, family, values);
    });
    if (member_ids.length === asset.member_ids.length) return asset;
    changed = true;
    return { ...asset, member_ids };
  });
  return changed ? { ...next, [library]: updated } : next;
}

export function editSection<T extends SectionMesh>(
  model: T, indices: readonly number[], family: MemberFamily, edit: SectionEdit,
): T {
  const assets = sectionAssets(model);
  const selected = new Set<string>();
  for (const index of indices) {
    const row = model.elements[index];
    if (!Number.isSafeInteger(index) || !row || !sectionFields[family].every(key => typeof row[key] === "number")) return model;
    selected.add(row.id);
  }
  if (!selected.size || selected.size !== indices.length) return model;

  if (edit.kind === "remove") {
    if (!assets.some(item => item.id === edit.id && !item.member_ids.length)) return model;
    return { ...model, [library]: assets.filter(item => item.id !== edit.id) };
  }
  if ("profile" in edit && !validProfile(edit.profile)) return model;
  const name = "name" in edit ? edit.name.trim().normalize("NFC") : "";
  if ("name" in edit && !validSectionName(name, assets, edit.kind === "update" ? edit.id : undefined)) return model;
  const target = "id" in edit ? assets.find(asset => asset.id === edit.id) : undefined;
  if (edit.kind === "update") {
    if (!target || (target.name === name && sameSection(target.profile, edit.profile))) return model;
    const users = new Set(target.member_ids);
    const affected: number[] = [];
    model.elements.forEach((row, index) => {
      if (users.has(row.id)) affected.push(index);
    });
    if (affected.length !== users.size || !indices.every(index => users.has(model.elements[index].id))) return model;
    const next = applySectionProfile(model, affected, family, edit.profile);
    return { ...next, [library]: assets.map(item => item === target ? { ...item, name, profile: edit.profile } : item) };
  }

  if (edit.kind === "link" && !target) return model;
  const profile = "profile" in edit ? edit.profile : target?.profile;
  const next = profile ? applySectionProfile(model, indices, family, profile) : model;
  if (!assets.length && edit.kind !== "create") return next;
  let changed = false;
  const updated = assets.map(asset => {
    if (asset === target) {
      const existing = new Set(asset.member_ids);
      const added = Array.from(selected).filter(id => !existing.has(id));
      if (!added.length) return asset;
      changed = true;
      return { ...asset, member_ids: asset.member_ids.concat(added) };
    }
    const member_ids = asset.member_ids.filter(id => !selected.has(id));
    if (member_ids.length === asset.member_ids.length) return asset;
    changed = true;
    return { ...asset, member_ids };
  });
  if (edit.kind === "create") {
    const used = new Set(assets.map(asset => asset.id));
    let id = 1;
    while (used.has(id)) id++;
    updated.push({ id, name, profile: edit.profile, member_ids: Array.from(selected) });
    changed = true;
  }
  return changed ? { ...next, [library]: updated } : next;
}

export type ProjectSection = { key: string; source: string; name: string; profile: SectionProfile };

// Copy definitions only, never the other model's member assignments or live history.
export function projectSections(models: readonly {
  project_id: string; model_id: string; name: string; payload: Record<string, unknown>;
}[], projectId: string | null, currentModelId: string | null): ProjectSection[] {
  const result: ProjectSection[] = [];
  for (const model of models) {
    if (!projectId || model.project_id !== projectId || model.model_id === currentModelId) continue;
    const raw = model.payload?.section_library;
    if (!record(raw) || raw.schema_version !== 1 || !Array.isArray(raw.assets)) continue;
    for (const item of raw.assets) {
      if (record(item) && typeof item.id === "number" && Number.isSafeInteger(item.id) && item.id > 0 &&
          typeof item.name === "string" && validSectionName(item.name, []) && validProfile(item.profile)) {
        // A project refresh can reorder the list or replace a definition while a copy is being edited.
        const key = "copy:" + JSON.stringify([model.model_id, item.id, item.name, item.profile]);
        result.push({ key, source: model.name, name: item.name, profile: item.profile });
      }
    }
  }
  return result;
}
