"use client";

import { useState } from "react";
import { exampleBeamDesignPlan, maxBeamDesigns, maxBeamMaterials, maxDesignJobs,
  type BeamDesignPlan, type BeamGrid } from "@/lib/workbench/beam-design-plan";
import type { BeamDesignReport } from "@/lib/workbench/beam-design-report";
import { caseParallelLimits, type CaseProgress } from "@/lib/workbench/load-case-series";
import { downloadTextFile } from "../workbench-file-helpers";
import type { BeamDesignController } from "../workbench-beam-design";
import { useModelInspection } from "./workbench-model-inspection";
import { BeamPilot, BeamPilotProgress } from "./workbench-beam-pilot";
import { beamDesignCopy } from "./beam-design-copy";
import { loadCaseCopy } from "./load-case-copy";
import tree from "./workbench-hierarchy.module.css";
import tools from "./workbench-model-tools.module.css";
import css from "./workbench-beam-design.module.css";

const number = (s: string) => /^\+?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(s.trim())
  ? Number(s.trim().replace(",", ".")) : NaN;
const sizes = (s: string) => s.trim().split(/\s+/).map(number);
const format = (n: number) => String(Number(n.toPrecision(7)));

function draftOf(p: BeamDesignPlan) {
  return { widths: p.widthsMm.join(" "), thicknesses: p.thicknessesMm.join(" "),
    displacement: String(p.maxDisplacementMm), stress: String(p.maxStressMPa),
    robust: !!p.uncertainty,
    db: String(p.uncertainty?.widthMm ?? 0.025), dh: String(p.uncertainty?.thicknessMm ?? 0.025),
    load: String(p.uncertainty?.loadPct ?? 10),
    materials: p.materials.map((m, i) => ({ name: m.name, modulus: String(m.modulusGPa), density: String(m.densityKgM3),
      deviation: String(p.uncertainty?.modulusPct[i] ?? (m.name === "A" ? 3 : 5)) })) };
}

function BeamPlan({ controller, initial, initialParallel, start, cancel }: {
  controller: BeamDesignController; initial: BeamDesignPlan; initialParallel: number;
  start(plan: BeamDesignPlan, limit: number): void; cancel?: () => void;
}) {
  const { language } = useModelInspection();
  const t = beamDesignCopy(language), c = loadCaseCopy(language);
  const [draft, setDraft] = useState(() => draftOf(initial));
  const [parallel, setParallel] = useState(initialParallel);
  const { materials } = draft;
  function update(i: number, key: keyof typeof materials[number], value: string) {
    setDraft({ ...draft, materials: materials.map((m, j) => j === i ? { ...m, [key]: value } : m) });
  }
  let grid: BeamGrid | undefined;
  let problem = "";
  try {
    grid = controller.sweep.plan({
      materials: materials.map(m => ({ name: m.name, modulusGPa: number(m.modulus), densityKgM3: number(m.density) })),
      ...(draft.robust && { uncertainty: { widthMm: number(draft.db), thicknessMm: number(draft.dh),
        loadPct: number(draft.load), modulusPct: materials.map(m => number(m.deviation)) } }),
      widthsMm: sizes(draft.widths), thicknessesMm: sizes(draft.thicknesses),
      maxDisplacementMm: number(draft.displacement), maxStressMPa: number(draft.stress),
    });
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const reasons: Record<string, string> = {
    invalid_widths: t.widths + " · 0.001 mm", invalid_thicknesses: t.thicknesses + " · 0.001 mm",
    invalid_limits: "u, σ > 0", invalid_material: t.materials, incomplete: c.title, invalid_span: "L",
    invalid_uncertainty: "Δb, Δh ≥ 0 (0.001 mm) · 0 ≤ ΔE, ΔF < 100%",
    invalid_range: "b > Δb, h > Δh, E > 0", tip_load_required: t.envelopeHint,
    too_many: "≤ " + maxBeamDesigns + " · " + c.title + " ≤ " + maxDesignJobs,
  };
  function submit() {
    if (grid) start(grid.spec, parallel);
  }
  const axis = (key: "widths" | "thicknesses" | "displacement" | "stress" | "db" | "dh" | "load", label: string) =>
    <label className={tools.field}><span>{label}</span>
      <input data-design-field={key} dir="ltr" value={draft[key]} maxLength={384}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
    </label>;
  return <div className={css.plan}>
    <small className={tools.hint}>{t.hint}</small>
    <div className={css.matrix}>
      <span>{t.materials}</span><span>E (GPa)</span><span>ρ (kg/m³)</span>
      <button type="button" disabled={materials.length >= maxBeamMaterials} aria-label={"+ " + t.materials}
        data-design-add="" onClick={() => setDraft({ ...draft, materials: [...materials, { name: "", modulus: "", density: "", deviation: "" }] })}>+</button>
      {materials.map((m, i) => <div key={i} className={css.material} data-design-material={i}>
        {(["name", "modulus", "density"] as const).map((key, k) =>
          <input key={key} dir={k ? "ltr" : "auto"} data-design-field={key} maxLength={48}
            aria-label={[t.materials, "E (GPa)", "ρ (kg/m³)"][k] + " " + (i + 1)}
            value={m[key]} onChange={e => update(i, key, e.target.value)} />)}
        <button type="button" disabled={materials.length === 1} aria-label={c.remove + " " + m.name}
          onClick={() => setDraft({ ...draft, materials: materials.filter((_, j) => j !== i) })}>×</button>
      </div>)}
    </div>
    {axis("widths", t.widths + " · b (mm)")}
    {axis("thicknesses", t.thicknesses + " · h (mm)")}
    <div className={css.limits}>
      {axis("displacement", "uₘₐₓ ≤ (mm)")}
      {axis("stress", "σₘₐₓ ≤ (MPa)")}
    </div>
    <label className={css.robust}>
      <input type="checkbox" data-design-robust="" checked={draft.robust}
        onChange={e => setDraft({ ...draft, robust: e.target.checked })} />
      {t.robust}
    </label>
    {draft.robust && <>
      <small className={tools.hint}>{t.envelopeHint}</small>
      <div className={css.limits}>
        {axis("db", "± b (mm)")}{axis("dh", "± h (mm)")}
        {axis("load", "± F (%)")}
        {materials.map((m, i) => <label key={i} className={tools.field}>
          <span>± E (%) · <bdi>{m.name || i + 1}</bdi></span>
          <input data-design-deviation={i} dir="ltr" maxLength={48} value={m.deviation}
            onChange={e => update(i, "deviation", e.target.value)} />
        </label>)}
      </div>
    </>}
    <label className={tree.execution}><span>{c.parallel}</span>
      <select data-design-parallel="" value={parallel} onChange={e => setParallel(Number(e.target.value))}>
        {caseParallelLimits.map(n => <option key={n}>{n}</option>)}
      </select>
    </label>
    {grid ? <output className={tools.identity} data-design-count="">
      <span dir="ltr">L = {format(grid.lengthMm)} mm</span>
      <strong dir="ltr">{grid.designs.length} × {grid.cases.length}{grid.spec.uncertainty && " × 2"} = {grid.jobs}</strong>
    </output> : <span role="alert" className={tools.issue}>{t.invalid} · {reasons[problem.split(":")[1]] ?? problem}</span>}
    <div className={tools.commands}>
      {cancel && <button className="ghost-button" type="button" onClick={cancel}>{t.results}</button>}
      <button className="ghost-button" data-design-run="" type="button" onClick={submit} disabled={!grid}>{c.compare} · {grid?.jobs ?? 0}</button>
    </div>
  </div>;
}

function reserve(value: number, scale: number) {
  const displayed = value * scale;
  return (displayed > 0 ? "+" : "") + Number(displayed.toPrecision(5));
}

function BeamResults({ report, controller }: { report: BeamDesignReport; controller: BeamDesignController }) {
  const { language } = useModelInspection();
  const t = beamDesignCopy(language);
  const [id, select] = useState("");
  const robust = !!report.plan.uncertainty;
  const mass = (d: BeamDesignReport["designs"][number]) => d.envelope?.maxMassG ?? d.massG;
  const ranked = [...report.designs].sort((a, b) => Number(b.passed) - Number(a.passed) || mass(a) - mass(b));
  const chosen = ranked.find(d => d.id === id) ?? ranked[0];
  const best = ranked[0];
  const label = (d: typeof best) => d.material.name + " · " + d.widthMm + " × " + d.thicknessMm + " mm";
  const worst = chosen.envelope?.adverse;
  return <div className={css.result} data-design-results="">
    {robust && <div className={tools.identity} data-design-robust-count="">
      <span>{t.nominal} {report.nominalFeasibleCount}/{ranked.length}</span>
      <strong>{t.robust} {report.feasibleCount}/{ranked.length}</strong>
    </div>}
    {report.lightestIds.length ? <div className={css.best} data-design-best={best.id}>
      <div className={tools.identity}>
        <strong>{t.lightest} · {robust && "mₘₐₓ "}{format(mass(best))} g</strong>
        {!robust && <span>{t.feasible} {report.feasibleCount}/{ranked.length}</span>}
      </div>
      <bdi>{best.id} · {label(best)}</bdi>
      {report.lightestIds.length > 1 && <small>{report.lightestIds.join(" = ")}</small>}
    </div> : <span role="status" className={tools.issue} data-design-none="">{t.none}</span>}
    <label className={tools.field}>
      <select data-design-select="" aria-label={t.results} title={label(chosen)} value={chosen.id} onChange={e => select(e.target.value)}>
        {ranked.map(d => <option value={d.id} key={d.id}>
          {d.passed ? "✓" : "×"} {d.id} · {d.widthMm} × {d.thicknessMm} mm · {d.material.name}
        </option>)}
      </select>
    </label>
    <div className={tools.identity} data-design-choice="">
      <bdi>{chosen.material.name} · {chosen.material.modulusGPa} GPa · {chosen.material.densityKgM3} kg/m³</bdi>
      <strong dir="ltr">{robust && "m₀ "}{format(chosen.massG)} g</strong>
    </div>
    {worst && chosen.envelope && <div className={css.envelope} data-design-envelope="">
      <div className={tools.identity}>
        <bdi dir="ltr">{chosen.envelope.upperWidthMm} × {chosen.envelope.upperThicknessMm} mm</bdi>
        <strong dir="ltr">mₘₐₓ {format(mass(chosen))} g</strong>
      </div>
      <div className={tools.identity}>
        <span>{t.adverse} · u, σ</span>
        <bdi dir="ltr">{format(worst.material.modulusGPa)} GPa · {worst.widthMm} × {worst.thicknessMm} mm</bdi>
      </div>
    </div>}
    <div className={css.values} dir="ltr">
      <span>{robust && "F (N)"}</span><span>u (mm)</span><span>σ (MPa)</span>
      <span></span><strong>≤ {report.plan.maxDisplacementMm}</strong><strong>≤ {report.plan.maxStressMPa}</strong>
      {chosen.results.map(row => row.passed !== null && <div key={row.scenario + ":" + row.name} data-design-case={row.name} data-scenario={row.scenario}
        title={row.name + " · " + row.workerId + " · " + row.jobId}>
        <bdi>{row.tipForceN === undefined ? row.name : <>
          {row.scenario === "adverse" ? t.adverse : t.nominal} <bdi dir="ltr">{format(row.tipForceN)}</bdi>
        </>}</bdi>
        <b data-over={row.overDisplacement}>{format(row.maxDisplacement * 1e3)}{row.overDisplacement && " ↑"}</b>
        <b data-over={row.overStress}>{format(row.maxStress / 1e6)}{row.overStress && " ↑"}</b>
      </div>)}
    </div>
    {chosen.margins && <div className={css.margins} data-design-margins="">
      <span>{t.margins}{robust && " · " + t.adverse}</span>
      <div className={tools.identity}>
        <bdi>u · {chosen.peakDisplacement?.caseName}</bdi>
        <strong data-over={chosen.margins.displacement < 0} dir="ltr">{reserve(chosen.margins.displacement, 1e6)} µm</strong>
      </div>
      <div className={tools.identity}>
        <bdi>σ · {chosen.peakStress?.caseName}</bdi>
        <strong data-over={chosen.margins.stress < 0} dir="ltr">{reserve(chosen.margins.stress, 1e-6)} MPa</strong>
      </div>
    </div>}
    {robust && <span className={tools.hint}>{t.exportModel} · {chosen.id}</span>}
    <div className={tools.commands}>
      <button className="ghost-button" type="button" data-design-export="" aria-label={robust ? t.exportModel + " · " + t.nominal : undefined}
        title={t.exportModel + " · " + t.nominal} onClick={() => {
        const contents = controller.exportModel(report.runId, chosen.id);
        downloadTextFile(report.runId + "-" + chosen.id + ".json", contents);
      }}>{robust ? "↓ " + t.nominal : t.exportModel + " · " + chosen.id}</button>
      {robust && <button className="ghost-button" type="button" data-design-export-adverse="" aria-label={t.exportModel + " · " + t.adverse}
        title={t.exportModel + " · " + t.adverse} onClick={() => {
        const contents = controller.exportModel(report.runId, chosen.id, "adverse");
        downloadTextFile(report.runId + "-" + chosen.id + "-adverse.json", contents);
      }}>↓ {t.adverse}</button>}
    </div>
  </div>;
}

export function BeamDesignPanel({ controller, progress, blocked }: {
  controller: BeamDesignController; progress: CaseProgress | null; blocked: boolean;
}) {
  const { language } = useModelInspection();
  const c = loadCaseCopy(language), t = beamDesignCopy(language);
  const [open, toggle] = useState(false);
  const [editing, edit] = useState("");
  const [issue, setIssue] = useState("");
  const sweep = controller.sweep;
  const stats = sweep.summary();
  const id = stats.runId;
  const busy = sweep.busy();
  const report = open && id && !busy ? controller.report(id) : null;
  async function run(plan?: BeamDesignPlan, parallel?: number) {
    setIssue("");
    try {
      const work = plan ? controller.start(plan, parallel) : controller.resume(id, stats.maxParallel);
      edit("");
      await work;
    } catch (e) {
      if (sweep.getSnapshot()?.status !== "failed") setIssue(e instanceof Error ? e.message : String(e));
    }
  }
  return <div className={tree.group}>
    <button type="button" className={tree.heading} data-design-toggle="" aria-expanded={open} onClick={() => toggle(!open)}>
      <span aria-hidden="true">{open ? "▾" : "▸"}</span>
      <strong>{t.title}</strong>
      <span>{id ? stats.completed + "/" + stats.total : "b × h"}</span>
    </button>
    {open && <div className={tools.editor} data-design-editor="">
      {issue && <span role="alert" className={tools.issue}>{issue}</span>}
      {progress && sweep.isPilotRun() && editing !== id && <BeamPilotProgress progress={progress} />}
      {busy && <>
        <progress className={css.progress} value={stats.completed} max={stats.total} aria-label={t.title} />
        <div className={tools.identity} data-design-active=""><span>{progress?.current}</span></div>
        <div className={tools.commands}>
          <button type="button" className="ghost-button" data-design-stop="" disabled={stats.status === "stopping"}
            onClick={() => sweep.stop(id)}>{stats.status === "stopping" ? c.draining : c.stop}</button>
        </div>
      </>}
      {!busy && <fieldset className={css.content} disabled={blocked}>
        {report && editing !== id ? <>
          {stats.status === "stopped" && <div className={tools.commands}>
            <button className="ghost-button" type="button" data-design-resume=""
              onClick={() => run()}>{c.resume} · {stats.total - stats.completed}</button>
          </div>}
          {stats.status === "failed" && <span role="alert" className={tools.issue}>{progress?.current} · {progress?.error}</span>}
          {report.outcome !== "incomplete" && <BeamResults key={id} report={report} controller={controller} />}
          <div className={tools.commands}>
            <button className="ghost-button" type="button" data-design-report=""
              onClick={() => downloadTextFile(report.runId + "-designs.json", JSON.stringify(report, null, 2))}>{c.report}</button>
            <button className="ghost-button" type="button" data-design-edit="" onClick={() => edit(report.runId)}>{t.edit}</button>
          </div>
        </> : <BeamPilot controller={controller} enabled={!blocked && !id}>
          <BeamPlan controller={controller} initial={report?.plan ?? exampleBeamDesignPlan()}
            initialParallel={report?.maxParallel ?? 2} start={run} cancel={report ? () => edit("") : undefined} />
        </BeamPilot>}
      </fieldset>}
    </div>}
  </div>;
}
