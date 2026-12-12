"use client";

import { useMemo, useState, type ReactNode } from "react";
import { calculateSection, sectionFields, type SectionMesh, type SectionProfile } from "@/lib/workbench/section-profiles";
import { projectSections, sameSection, sectionAssets, validSectionName, type SectionEdit } from "@/lib/workbench/section-library";
import type { InspectorLabels } from "../workbench-inspector-types";
import { useModelInspection } from "./workbench-model-inspection";
import { getModelBatchCopy } from "./workbench-model-batch-copy";
import { meshPropertyCopy } from "./workbench-mesh-property-copy";
import { sectionCopy } from "./section-profile-copy";
import { sectionLibraryCopy } from "./section-library-copy";
import styles from "./workbench-model-tools.module.css";
import profileStyles from "./section-profile.module.css";

type Section = NonNullable<ReturnType<typeof useModelInspection>["section"]>;
type Shape = SectionProfile["shape"];
const initial = { width: "80", height: "160", web: "6", flange: "10", diameter: "60", wall: "4" };
type Dimension = keyof typeof initial;
const dimensions = {
  rectangle: ["width", "height"], round: ["diameter"], tube: ["diameter", "wall"],
  i: ["width", "height", "web", "flange"],
} as const satisfies Record<Shape, readonly Dimension[]>;
const symbols = { width: "b", height: "h", diameter: "D", wall: "t", web: "tw", flange: "tf" };
const outputs = {
  area: ["A", "m²"], moment_of_inertia: ["I", "m⁴"], section_modulus: ["W", "m³"], section_depth: ["h", "m"],
} as const;

function readProfile(shape: Shape, draft: typeof initial, rotated: boolean): SectionProfile {
  function mm(key: Dimension) {
    const text = draft[key].trim();
    return /^[+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : NaN;
  }
  switch (shape) {
    case "rectangle": return { shape, width: mm("width"), height: mm("height"), rotated };
    case "round": return { shape, diameter: mm("diameter") };
    case "tube": return { shape, diameter: mm("diameter"), wall: mm("wall") };
    case "i": return { shape, width: mm("width"), height: mm("height"), web: mm("web"), flange: mm("flange"), rotated };
  }
}

function SectionDrawing({ profile, bending }: { profile: SectionProfile; bending: boolean }) {
  const rotation = "rotated" in profile && profile.rotated;
  const width = "width" in profile ? profile.width : profile.diameter;
  const height = "height" in profile ? profile.height : profile.diameter;
  const scale = Math.min((rotation ? 68 : 108) / width, (rotation ? 108 : 68) / height);
  const b = width * scale / 2, h = height * scale / 2;
  const t = profile.shape === "i" ? profile.web * scale / 2 : 0;
  const y = profile.shape === "i" ? h - profile.flange * scale : 0;
  return <svg className={profileStyles.drawing} viewBox="-80 -42 160 84" aria-hidden="true">
    <g transform={rotation ? "rotate(90)" : undefined}>
      {profile.shape === "rectangle" ? <rect x={-b} y={-h} width={2 * b} height={2 * h} />
        : profile.shape === "i" ? <path d={`M${-b} ${-h} H${b} V${-y} H${t} V${y} H${b} V${h} H${-b} V${y} H${-t} V${-y} H${-b} Z`} />
        : <>
          <circle r={b} />
          {profile.shape === "tube" && <circle r={Math.max(0, b - profile.wall * scale)} fill="var(--dock-field)" />}
        </>}
    </g>
    {bending && <>
      <path d="M-71 0 H68" stroke="currentColor" strokeDasharray="4 3" />
      <text x="70" y="3" fill="currentColor" fontSize="10">z</text>
    </>}
    {profile.shape === "i" && <text x="-75" y="37" fill="currentColor" fontSize="9">r = 0</text>}
  </svg>;
}

export function SingleSectionPages({ children, t }: { children: ReactNode; t: InspectorLabels }) {
  const { section, request, geometryBatch, language, key } = useModelInspection();
  const [active, setActive] = useState(false);
  if (request && active !== (request === "section")) setActive(request === "section");
  if (!section || geometryBatch) return children;
  const label = sectionCopy(language).section;
  const multiple = section.count > 1;
  return <div className={styles.editor}>
    {multiple ? <strong>{section.sample}</strong> :
      <div className={styles.segments} role="group" aria-label={t.properties}>
        <button type="button" aria-pressed={!active} onClick={() => setActive(false)}>{t.properties}</button>
        <button type="button" aria-pressed={active} onClick={() => setActive(true)}>{label}</button>
      </div>}
    {active || multiple ? <SectionEditor key={key} section={section} t={t} /> : children}
  </div>;
}

function currentValues(mesh: SectionMesh, identity: Section["identity"], family: Section["family"]) {
  const rows = sectionFields[family].map(field => ({ field, min: Infinity, max: -Infinity }));
  for (const i of typeof identity === "number" ? [identity] : identity) {
    const element = mesh.elements[i];
    if (!element) return [];
    for (const range of rows) {
      const value = element[range.field];
      if (value === undefined || !Number.isFinite(value)) return [];
      range.min = Math.min(range.min, value);
      range.max = Math.max(range.max, value);
    }
  }
  return rows;
}

function selectedReferences(model: SectionMesh, identity: Section["identity"]) {
  const assets = sectionAssets(model);
  if (!assets.length) return { linked: undefined, count: 0 };
  const indices = typeof identity === "number" ? [identity] : identity;
  const ids = new Set(indices.map(i => model.elements[i]?.id));
  let count = 0;
  for (const asset of assets) {
    let matches = 0;
    for (const id of asset.member_ids) if (ids.has(id)) matches++;
    if (matches === indices.length) return { linked: asset, count: matches };
    count += matches;
  }
  return { linked: undefined, count };
}

function loadDraft(pick: string, source?: { name: string; profile: SectionProfile }) {
  const profile = source?.profile;
  const draft = { ...initial };
  if (profile) {
    for (const key of dimensions[profile.shape]) {
      draft[key] = String(Reflect.get(profile, key));
    }
  }
  return {
    pick, draft, name: source?.name ?? "", shape: profile?.shape ?? pick as Shape | "",
    rotated: !!profile && "rotated" in profile && profile.rotated,
  };
}

export function SectionEditor({ section, t }: { section: Section; t: InspectorLabels }) {
  const { language, notify, projectId, modelId, projectModels } = useModelInspection();
  const copy = sectionCopy(language);
  const labels = sectionLibraryCopy(language);
  const { model, identity, family } = section;
  const current = useMemo(() => currentValues(model, identity, family), [model, identity, family]);
  const assets = sectionAssets(model);
  const { linked, count } = useMemo(() => selectedReferences(model, identity), [model, identity]);
  const sources = useMemo(() => projectSections(projectModels ?? [], projectId, modelId), [projectModels, projectId, modelId]);
  const start = () => ({
    model, identity, projectId, modelId, ...loadDraft(linked ? "asset:" + linked.id : "", linked),
  });
  const [form, setForm] = useState(start);
  const copying = form.pick.startsWith("copy:");
  if (form.identity !== identity || form.model !== model || form.projectId !== projectId || form.modelId !== modelId ||
      (copying && !sources.some(item => item.key === form.pick))) {
    setForm(start());
  }
  const { pick, shape, name, draft, rotated } = form;
  const asset = assets.find(item => pick === "asset:" + item.id);
  const editing = asset && asset === linked;
  const linking = asset && !editing;
  const bending = section.family !== "truss";
  const profile = shape ? readProfile(shape, draft, rotated) : null;
  const result = profile && calculateSection(profile);
  const titles = { area: t.area, moment_of_inertia: t.momentOfInertia, section_modulus: t.sectionModulus, section_depth: copy.height };
  const hint = shape === "tube" ? "D > 2t > 0" : shape === "i" ? "h > 2tf > 0 · b > tw > 0" : "> 0";
  const named = editing || copying || name.length > 0;
  const invalid = named && !linking && !validSectionName(name, assets, asset?.id);
  const action = (editing ? labels.update : linking ? labels.link : named ? labels.create : copy.apply)
    + " · " + (editing ? asset.member_ids.length : section.count);
  const changed = result && !invalid && (editing
    ? name.trim().normalize("NFC") !== asset.name || !sameSection(asset.profile, profile)
    : linking || named || current.some(({ field, min, max }) => min !== result[field] || max !== result[field]));
  function submit(change: SectionEdit, message: string) {
    notify(section.edit(change) ? message : getModelBatchCopy(language).unchanged);
  }
  function choose(value: string) {
    const source = value.startsWith("copy:") ? sources.find(item => item.key === value)
      : assets.find(item => value === "asset:" + item.id);
    if (value && !source && !Object.hasOwn(dimensions, value)) return;
    setForm({ ...form, ...loadDraft(value, source) });
  }
  const shapes = Object.keys(dimensions).map(id => <option key={id} value={id}>{copy[id as Shape]}</option>);
  return <div className={styles.editor} data-model-section-editor={section.family}>
    <label className={styles.field}><span>{copy.section} (mm)</span>
      <select data-model-field="section" value={pick} onChange={event => choose(event.target.value)}>
        <option value="">{getModelBatchCopy(language).current}</option>
        {assets.length > 0 && <optgroup label={labels.library}>
          {assets.map(item => <option key={item.id} value={"asset:" + item.id}>{item.name} · {item.member_ids.length}</option>)}
        </optgroup>}
        <optgroup label={copy.section}>{shapes}</optgroup>
        {sources.length > 0 && <optgroup label={labels.project}>
          {sources.map(item => <option key={item.key} value={item.key}>{item.source} / {item.name}</option>)}
        </optgroup>}
      </select>
    </label>
    {profile && shape && <>
      {!linking && <label className={styles.field}>
        <span className={profileStyles.name}>{labels.name}</span>
        <input data-section-name="" aria-label={labels.name} placeholder={named ? labels.name : labels.optional}
          autoComplete="off" maxLength={80} value={name} aria-invalid={invalid}
          onChange={event => setForm({ ...form, name: event.target.value })} />
      </label>}
      {invalid && <p role="alert" className={styles.issue}>{labels.invalid}</p>}
      {editing ? <label className={profileStyles.dimension}>
        <span>{copy.section}</span>
        <select className={profileStyles.shape} data-section-shape="" value={shape}
          onChange={event => setForm({ ...form, shape: event.target.value as Shape, rotated: false })}>{shapes}</select>
      </label> : (linking || copying) && <span className={styles.hint}>{copy[shape]}</span>}
      {result ? <SectionDrawing profile={profile} bending={bending} />
        : <div className={profileStyles.invalid} role="alert">{meshPropertyCopy(language).number}<bdi>{hint}</bdi></div>}
      {(bending || rotated) && "rotated" in profile && <div className={styles.segments} role="group" aria-label={copy.section}>
        {[false, true].map(turn => <button type="button" key={String(turn)} data-section-rotation={turn ? 90 : 0}
          aria-pressed={turn === rotated} disabled={linking || !bending}
          onClick={() => setForm({ ...form, rotated: turn })}>{turn ? "90°" : "0°"}</button>)}
      </div>}
      {dimensions[shape].map(field => <label key={field} className={profileStyles.dimension}>
        <span>{copy[field]} <bdi>{symbols[field]}</bdi></span>
        <input type="text" autoComplete="off" dir="ltr" data-section-dimension={field} value={draft[field]}
          readOnly={linking} onChange={event => setForm({ ...form, draft: { ...draft, [field]: event.target.value } })} />
      </label>)}
    </>}
    <dl className={profileStyles.results} dir="ltr">
      {current.map(({ field, min, max }) => {
        const value = result?.[field] ?? min;
        const mixed = !result && min !== max;
        return <div key={field} title={titles[field]}>
          <dt aria-label={titles[field]}>{outputs[field][0]}</dt>
          <dd data-section-value={field} title={profile && !result ? undefined : mixed ? min + " … " + max : String(value)}>
            {profile && !result ? "--" : <>{Number(value.toPrecision(7))}{mixed && " … " + Number(max.toPrecision(7))}</>} {outputs[field][1]}
          </dd>
        </div>;
      })}
    </dl>
    {(profile || count > 0) && <div className={styles.commands}>
      {profile && <button type="button" className="ghost-button" data-section-apply="" disabled={!changed}
        onClick={() => submit(editing ? { kind: "update", id: asset.id, profile, name }
          : linking ? { kind: "link", id: asset.id }
          : named ? { kind: "create", name, profile } : { kind: "once", profile }, action)}>{action}</button>}
      {count > 0 && (editing || !profile) && <button type="button" className="ghost-button" data-section-detach=""
        onClick={() => submit({ kind: "detach" }, labels.detach + " · " + count)}>{labels.detach} · {count}</button>}
      {asset && !asset.member_ids.length && <button type="button" className="ghost-button" data-section-remove=""
        onClick={() => submit({ kind: "remove", id: asset.id }, labels.remove)}>{labels.remove}</button>}
    </div>}
  </div>;
}
