"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import type { CaseField } from "@/lib/workbench/load-case-fields";
import type { CaseComparison } from "@/lib/workbench/load-case-series";
import { useModelInspection } from "./workbench-model-inspection";
import { buildCaseView, stressRamp } from "./load-case-view";
import { caseViewCopy } from "./load-case-view-copy";
import styles from "./workbench-case-viewport.module.css";

const empty = () => null;
const inactive = () => () => {};
const metric = (value: number) => value === 0 ? "0" : value.toExponential(3);

export function useCaseViewport() {
  const { cases, language } = useModelInspection();
  const series = cases?.series;
  const read = series?.getSnapshot ?? empty;
  const state = useSyncExternalStore(series?.subscribe ?? inactive, read, read);
  const [rangeError, setRangeError] = useState<typeof state>(null);
  const view = useMemo(() => series && state?.preview ? buildCaseView(series, state) : null, [series, state]);
  if (!series || !state || series.busy() || !state.rows.length) return null;
  const c = caseViewCopy(language);
  const { preview, rows } = state;
  const valid = rows.filter(row => row.previewable);
  if (!valid.length) return null;
  const index = valid.findIndex(row => row.jobId === preview?.jobId);
  const row = valid[index];
  const pair = preview?.comparison;
  const delta = pair?.delta;
  const other = valid.find(item => item.jobId === pair?.jobId);
  const beam = series.kind === "beam_1d";
  const memberMax = series.kind === "frame_2d" || beam;
  const stress = preview?.field === "stress";
  const cycle = (delta: number) => valid[(index + delta + valid.length) % valid.length].name;
  function show(name: string | null, field?: CaseField, comparison?: CaseComparison) {
    try {
      series!.preview(name, field, comparison);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "load_case:delta_out_of_range") throw error;
      setRangeError(state);
    }
  }
  const toggle = (mode: CaseComparison["mode"]) => show(row.name, preview?.field,
    pair?.mode === mode ? undefined : { mode, name: pair?.name ?? cycle(1) });
  const magnitude = (item: typeof row) => stress ? metric(item.stress) + " Pa" : metric(item.displacement) + " m";
  const peak = stress ? view?.peakStress : delta?.displacement;
  const signed = stress && (!memberMax || !!delta);
  const hotspot = delta && (stress ? delta.member : delta.node);
  const bar = <div className={styles.bar} role="group" aria-label={c.title} data-case-viewport=""
    data-case-field={preview?.field} data-case-job={preview?.jobId} data-case-layout={pair?.mode ?? "single"}
    onKeyDown={e => { if (preview && e.key === "Escape") { e.stopPropagation(); series.preview(null); } }}>
    <label className={styles.picker}>
      <span>{pair ? "A" : c.title}</span>
      <select data-case-view="" aria-label={pair ? c.title + " A" : c.title} title={preview?.name ?? c.model} value={preview?.name ?? ""}
        onChange={e => show(e.target.value || null, preview?.field, pair)}>
        <option value="">{c.model}</option>
        {rows.map(item => <option key={item.jobId} disabled={!item.previewable || item.jobId === pair?.jobId} value={item.name}>
          {item.name}{item.previewable ? "" : " · " + c.peaks}
        </option>)}
      </select>
    </label>
    {preview && view && row && <>
      {pair && other && <>
        <button type="button" data-case-swap="" title={c.swap} aria-label={c.swap + " A / B"}
          onClick={() => show(other.name, preview.field, { name: row.name, mode: pair.mode })}>⇄</button>
        <label className={styles.picker}>
          <span>B</span>
          <select data-case-peer="" aria-label={c.title + " B"} title={other.name} value={other.name}
            onChange={e => show(row.name, preview.field, { name: e.target.value, mode: pair.mode })}>
            {valid.map(item => <option key={item.jobId} disabled={item.jobId === row.jobId} value={item.name}>{item.name}</option>)}
          </select>
        </label>
      </>}
      {valid.length > 1 && !pair && <div className={styles.switches}>
        {[-1, 1].map(delta => <button type="button" key={delta} data-case-step={delta}
          aria-label={c.title + " · " + cycle(delta)} title={cycle(delta)}
          onClick={() => series.preview(cycle(delta))}>{delta < 0 ? "‹" : "›"}</button>)}
      </div>}
      <div className={styles.switches}>
        <button type="button" data-case-mode="deformation" aria-pressed={!stress}
          onClick={() => show(row.name, "deformation", pair)}>{c.deformation}</button>
        <button type="button" data-case-mode="stress" aria-pressed={stress}
          onClick={() => show(row.name, "stress", pair)}>{beam ? c.bending : memberMax ? c.combined : c.axial}</button>
      </div>
      {valid.length > 1 && <div className={styles.switches}>
        <button type="button" data-case-split="" aria-pressed={pair?.mode === "split"}
          onClick={() => toggle("split")}>{c.split}</button>
        <button type="button" data-case-difference="" aria-pressed={!!delta}
          onClick={() => toggle("difference")}>{c.difference} <bdi dir="ltr">B − A</bdi></button>
      </div>}
      <output className={styles.readout} dir="ltr" data-case-scale={stress ? view.peakStress : view.scale}>
        {delta ? <span data-case-hotspot={peak ? hotspot : undefined}>
          {peak ? <bdi>{hotspot} · </bdi> : null}
          {stress ? (memberMax ? "Δσₘₐₓ " : "Δσ ") + metric(delta.stress) + " Pa" : "|Δu| " + metric(delta.displacement) + " m"}
        </span> : <span>
          {stress ? (memberMax ? "σₘₐₓ" : "|σ|ₘₐₓ") : "uₘₐₓ"} {pair && "A: "}{magnitude(row)}{other && " · B: " + magnitude(other)}
        </span>}
        {!stress && <span>×{Number(view.scale.toPrecision(4))}</span>}
        {!!peak && <span className={styles.ramp}>
          {signed ? "−" + metric(peak) : "0"}
          <i style={{ background: "linear-gradient(to right," + stressRamp.slice(signed ? 0 : 1).join(",") + ")" }} />
          {metric(peak)} {stress ? "Pa" : "m"}
        </span>}
      </output>
      {rangeError === state && <span role="alert">{c.range}</span>}
      <button type="button" className={styles.exit} data-case-exit="" title={c.model} aria-label={c.model}
        onClick={() => series.preview(null)}>×</button>
    </>}
  </div>;
  return { bar, overrides: view?.overrides };
}
