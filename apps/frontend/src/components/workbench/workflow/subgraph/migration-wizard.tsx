import { useEffect, useMemo, useRef, useState } from "react";
import type { WorkflowGraphDefinition as Graph } from "@/lib/api/workflow-types";
import { ASSET_LIBRARY, previewMigration, reviewMigrationBatch, type Library, type previewBatch } from "./asset-storage";
import { errorKey, errorLabel, type Labels } from "./copy";
import { latest, root, type Asset } from "./definition";
import { MappingForm } from "./migration-form";
import { checkMapping, initialRules, MappingError, type MigrationPlan } from "./migration-rules";
import { Comparison } from "./revision-review";
import { TrialPanel } from "./trial-panel";
import { GatePanel } from "./gate-panel";
import { gatePassed } from "./gate-run";
import "./migration-wizard.css";

type Source = { kind: "saved"; batch: ReturnType<typeof previewBatch>; done: (count: number) => void }
  | { kind: "canvas"; graph: Graph; versions: number[]; done: (graph: Graph) => void };

export function MigrationWizard({ library, asset, labels, source, stale, close, inputTexts, initialIds }: {
  inputTexts?: Record<string, string>;
  initialIds?: string[];
  library: Library; asset: Asset; labels: Labels; source: Source; stale: boolean; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [ids, setIds] = useState<string[]>(initialIds ?? []);
  const [active, setActive] = useState<number>();
  const [edited, setEdited] = useState<MigrationPlan>(new Map());
  const [preview, setPreview] = useState<ReturnType<typeof reviewMigrationBatch> | null>(null);
  const [cursor, setCursor] = useState(0);
  const [trial, setTrial] = useState<"gate" | "trial" | null>(null);
  const [passed, setPassed] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<{ key: keyof Labels; field?: string }>();
  const next = latest(asset).graph;
  const rows = source.kind === "saved" ? source.batch.rows : [];
  const selected = source.kind === "canvas" ? source.versions
    : rows.filter((row) => ids.includes(row.id)).flatMap((row) => row.versions);
  const revisions = [...new Set(selected)].filter((n) => n < asset.versions.length).sort((a, b) => a - b);
  const version = active && revisions.includes(active) ? active : revisions[0];
  const base = asset.versions[version - 1]?.graph;
  const initial = useMemo(() => base && initialRules(base, next), [base, next]);
  const rules = edited.get(version) ?? initial;
  const title = source.kind === "canvas" ? labels.mapCanvas : labels.migrate;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function back() {
    if (running) return;
    if (trial) return setTrial(null);
    if (!preview) return close();
    setPreview(null);
    setError(undefined);
  }

  function advance() {
    setError(undefined);
    try {
      if (stale || window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
      if (preview) {
        if (trial || running) return;
        if (asset.gate && (!passed || !gatePassed(preview.items, asset.gate))) {
          setPassed(false);
          throw Error("gateRequired");
        }
        preview.commit();
        if (source.kind === "saved") source.done(preview.items.length);
        else source.done(preview.items[0].after);
        return;
      }
      const plan: MigrationPlan = new Map();
      for (const from of revisions) {
        const graph = asset.versions[from - 1].graph;
        const rule = edited.get(from) ?? initialRules(graph, next);
        try { checkMapping(graph, next, rule); } catch (error) {
          setActive(from);
          throw error;
        }
        plan.set(from, rule);
      }
      setCursor(0);
      setPassed(false);
      setPreview(source.kind === "saved" ? reviewMigrationBatch(library, asset.id, source.batch.raw, ids, plan)
        : { items: [previewMigration(source.graph, asset, plan)], commit: () => {} });
    } catch (issue) {
      setError({ key: errorKey(issue), field: issue instanceof MappingError ? issue.field : undefined });
    }
  }

  return <dialog ref={dialog} className="sg-editor sg-review sg-migration" data-migration={preview ? "preview" : "rules"}
    aria-label={title} onCancel={(e) => { e.stopPropagation(); e.preventDefault(); back(); }}>
    <div className="sg-frame">
      <header className="sg-bar">
        <strong>{title}</strong>
        <b>{root(next).name} · v{asset.versions.length}</b>
        <span>{trial ? labels[trial] : preview ? "2 / 2 · " + labels.mapFull : "1 / 2 · " + labels.mapRules}</span>
        <span className="sg-space" />
        <button type="button" data-migration-back="" disabled={running} onClick={back}>{trial ? labels.trialBack : preview ? labels.back : labels.cancel}</button>
        {preview && !trial && <button type="button" data-migration-trial="" disabled={stale} onClick={() => setTrial("trial")}>{labels.trial}</button>}
        {preview && !trial && asset.gate && <button type="button" className={passed ? "" : "sg-primary"}
          data-migration-gate="" disabled={stale} onClick={() => { setError(undefined); setTrial("gate"); }}>
          {labels.gate} · {passed ? labels.gatePassed : labels.gateRequiredShort}
        </button>}
        {!trial && <button type="button" className="sg-primary" data-migration-next=""
          disabled={stale || !version || !!(preview && asset.gate && !passed)} onClick={advance}>
          {!preview ? labels.mapPreview : source.kind === "canvas" ? labels.confirmCanvas
            : labels.mapWrite + " · " + preview.items.length}
        </button>}
      </header>
      {(stale || error) && <div role="alert" className="sg-error">
        {stale ? labels.stale : error && (error.field ? error.field + ": " : "") + labels[error.key]}
      </div>}
      {preview ? <>
        {trial !== "gate" && <div className="sg-bar">
          <span>{labels.mapWorkflows} · {cursor + 1}/{preview.items.length}</span>
          <select aria-label={labels.mapWorkflows} data-migration-workflow="" value={cursor} disabled={running}
            onChange={(e) => setCursor(Number(e.target.value))}>
            {preview.items.map((item, i) => <option key={item.before.id} value={i}>{item.label || labels.draft}</option>)}
          </select>
          {preview.items.length > 1 && !running && <>
            <button type="button" aria-label={labels.mapPrevious} disabled={!cursor} onClick={() => setCursor(cursor - 1)}>‹</button>
            <button type="button" aria-label={labels.mapNext} disabled={cursor === preview.items.length - 1} onClick={() => setCursor(cursor + 1)}>›</button>
          </>}
        </div>}
        {asset.gate && <GatePanel program={asset.gate} items={preview.items} labels={labels} stale={stale}
          open={trial === "gate"} running={running} setRunning={setRunning} setPassed={setPassed} />}
        <TrialPanel items={preview.items} cursor={cursor} select={setCursor} labels={labels} inputTexts={inputTexts}
          stale={stale} open={trial === "trial"} running={running} setRunning={setRunning} />
        {!trial && <>
          <Comparison key={cursor} pair={preview.items[cursor]} labels={labels} />
          <div className="sg-status">{asset.gate && !passed ? labels.gateRequired : labels.mapPreviewHint} {source.kind === "saved" ? labels.batchNotice : labels.undo}</div>
        </>}
      </> : <div className="sg-migration-setup">
        <section>
          <strong>{source.kind === "canvas" ? labels.draft : labels.saved + " · " + ids.length + "/" + rows.length}</strong>
          <p>{source.kind === "canvas" ? source.graph.name ?? source.graph.id : labels.updateHint}</p>
          {rows.map((row) => <label key={row.id} className="sg-target">
            <input type="checkbox" data-migration-target={row.id} checked={ids.includes(row.id)}
              disabled={!row.pending && row.error !== "incompatible"} onChange={(e) => {
                setIds(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id));
                setError(undefined);
              }} />
            <span>{row.name}<small>{row.id}</small>
              <small className={row.error ? "sg-warning" : undefined}>
                {row.versions.map((n) => "v" + n).join(", ")} · {row.error === "incompatible" ? labels.mapRules
                  : row.error ? errorLabel(Error(row.error), labels) : row.pending ? labels.compatible : labels.current}
              </small>
            </span>
          </label>)}
        </section>
        <section>
          {!base ? <p>{labels.mapStart}</p> : <>
            <div className="sg-bar">
              <strong>{labels.mapRules}</strong>
              <select aria-label={labels.mapSource} data-migration-revision="" value={version} onChange={(e) => {
                setActive(Number(e.target.value)); setError(undefined);
              }}>
                {revisions.map((n) => <option value={n} key={n}>v{n} → v{asset.versions.length}</option>)}
              </select>
            </div>
            <MappingForm key={version} base={base} next={next} labels={labels} rules={rules} onChange={(value) => {
              setEdited(new Map(edited).set(version, value));
              setError(undefined);
            }} />
          </>}
        </section>
      </div>}
    </div>
  </dialog>;
}
