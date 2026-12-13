import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, type Annotations } from "./canvas";
import { layout } from "./canvas-layout";
import type { MigrationPreview, PublicationReview } from "./asset-storage";
import { directions } from "./model";
import { ImpactPanel } from "./impact-panel";
import type { Asset, RevisionComparison } from "./definition";
import type { Labels } from "./copy";
import { diffRevisions, type Difference, type Field } from "./revision-diff";
import "./revision-review.css";

export type ReviewRequest =
  | { mode: "history"; asset: Asset }
  | { mode: "publish"; proposal: PublicationReview }
  | { mode: "adopt" | "batch"; items: RevisionComparison[]; count?: number };
type Diff = ReturnType<typeof diffRevisions>;
type Side = "before" | "after";
const marks = { added: "+", removed: "−", changed: "Δ" };
const display = (value: unknown) => value === undefined ? "∅" : JSON.stringify(value);
const fieldName = (field: Field) => field.alias ?? field.path;

function Diagram({ side, scene, diff, zoom, selected, labels, pick }: {
  side: Side; scene: ReturnType<typeof layout>; diff: Diff; zoom: number; selected: number;
  labels: Labels; pick: (index: number) => void;
}) {
  const review: Annotations = { node: new Map(), wire: new Map() };
  const active = diff.changes[selected];
  diff.changes.forEach((item, i) => {
    const id = item[side];
    if (!id) return;
    const field = item.fields.find((field) => field.alias) ?? (item.status === "changed" ? item.fields[0] : undefined);
    const port = field?.path.match(/^groups\.\d+\.(inputs|outputs)\.\d+\.name$/);
    const caption = !field ? labels[item.status] : port ? labels[port[1] as "inputs" | "outputs"] + ": " + display(field[side])
      : field.path.endsWith(".revision") ? "v" + display(field[side]) : fieldName(field) + ": " + display(field[side]);
    review[item.kind].set(id, {
      tone: item.status, mark: marks[item.status], selected: selected === i, pick: () => pick(i),
      caption: marks[item.status] + " " + (item.kind === "wire" ? item.title : caption),
    });
  });
  return <div className="sg-view" data-diff-side={side}>
    <Canvas {...diff[side]} labels={labels} scene={scene} locked review={review} overview={!diff[side].scope}
      armed={null} zoom={zoom} selected={[]} focus={active?.kind === "node" ? active[side] : undefined}
      focusWire={active?.kind === "wire" ? active[side] : undefined}
      onSelect={() => {}} onEnter={() => {}} onOutput={() => {}} onInput={() => {}} />
  </div>;
}

function FieldList({ fields, labels }: { fields: Field[]; labels: Labels }) {
  const [limit, setLimit] = useState(24);
  return <>
    {fields.slice(0, limit).map((field, i) => <div className="sg-delta" key={i}>
      {field.alias && <b>{field.alias}</b>}
      <code>{field.path}</code>
      {field.before !== undefined && <del>{display(field.before)}</del>}
      {field.after !== undefined && <ins>{display(field.after)}</ins>}
    </div>)}
    {fields.length > limit && <button type="button" onClick={() => setLimit(limit + 24)}>{labels.showMore}</button>}
  </>;
}

function ChangeList({ diff, selected, pick, labels }: {
  diff: Diff; selected: number; pick: (i: number) => void; labels: Labels;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const button = list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    button?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return <div className="sg-diff-list" ref={list}>
    {!diff.changes.length && <p>{labels.noChanges}</p>}
    {diff.changes.map((item, i) => <div key={i} data-change={item.kind} data-diff={item.status}>
      <button type="button" aria-pressed={selected === i} onClick={() => pick(i)}>
        <small>{marks[item.status]} {labels[item.status]} · {labels[item.kind]}</small>
        {item.title}
      </button>
      {selected === i && <FieldList fields={item.fields} labels={labels} />}
    </div>)}
  </div>;
}

function MigrationResults({ pair, labels }: { pair: MigrationPreview; labels: Labels }) {
  return <div className="sg-diff-list sg-mapped">
    {pair.instances.map(({ id, name, from, rules, values }) => <section key={id}>
      <strong>{name} · v{from} → v{pair.to}</strong>
      <small>{id}</small>
      {directions.map((direction) => [...rules[direction]].map(([source, target]) =>
        <div key={direction + source} className="sg-delta">
          <small>{labels[direction]}</small>{source} → {target}
        </div>))}
      {values.map((value) => <div className="sg-delta" key={JSON.stringify([value.source, value.target])}>
        <b>{value.source || "∅"} → {value.target || "∅"}</b>
        <small>{labels[value.mode]}{value.override && " · " + labels.localValue}</small>
        {value.before !== undefined && <del>{display(value.before)}</del>}
        {value.after !== undefined && <ins>{display(value.after)}</ins>}
      </div>)}
    </section>)}
  </div>;
}

export function Comparison({ pair, labels, proposal }: {
  pair: RevisionComparison | MigrationPreview; labels: Labels; proposal?: PublicationReview;
}) {
  const workflow = "instances" in pair;
  const [results, setResults] = useState(workflow);
  const [both, setBoth] = useState(!workflow);
  const [selected, setSelected] = useState(0);
  const targets = proposal ? proposal.workflows.length + Number(!!proposal.canvas) : 0;
  const manual = proposal?.workflows.some((row) => !row.compatible) || proposal?.canvas?.compatible === false;
  const [impact, setImpact] = useState(targets > 0);
  function pick(index: number) {
    setSelected(index);
    setImpact(false);
    setResults(false);
  }
  const [zoom, setZoom] = useState<number>();
  const [fit, setFit] = useState(0.85);
  const [overviewFit, setOverviewFit] = useState(false);
  const scale = overviewFit ? fit : zoom ?? (workflow ? Math.max(0.75, fit) : fit);
  function resize(value: number) { setOverviewFit(false); setZoom(value); }
  const stage = useRef<HTMLDivElement>(null);
  const { diff, scenes } = useMemo(() => {
    const diff = diffRevisions(pair.before, pair.after, workflow);
    const place = (side: Side) => layout(diff[side].graph, diff[side].index, diff[side].scope);
    return { diff, scenes: { before: place("before"), after: place("after") } };
  }, [pair, workflow]);
  useEffect(() => {
    const element = stage.current!.querySelector(".sg-viewport")!;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(both ? scenes.before.width : 0, scenes.after.width);
      const height = Math.max(both ? scenes.before.height : 0, scenes.after.height);
      setFit(Math.max(workflow ? 0.05 : 0.55,
        Math.min(1.15, (entry.contentRect.width - 8) / width, (entry.contentRect.height - 8) / height)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scenes, both, workflow]);
  const tally = (status: Difference["status"]) => diff.changes.filter((item) => item.status === status).length;
  const sides: Side[] = both ? ["before", "after"] : ["after"];
  return <div className="sg-body sg-compare">
    <div className="sg-stage" ref={stage}>
      <div className="sg-bar sg-legend">
        {(["added", "removed", "changed"] as const).map((tone) => <span key={tone} data-diff={tone}>
          {marks[tone]} {labels[tone]} {tally(tone)}
        </span>)}
        <span className="sg-space" />
        {workflow && <button type="button" data-migration-compare="" aria-pressed={both}
          onClick={() => setBoth(!both)}>{both ? labels.proposed : labels.mapBoth}</button>}
        <button type="button" disabled={scale <= 0.25} onClick={() => resize(Math.max(0.25, scale - 0.15))}>−</button>
        <button type="button" onClick={() => { setZoom(undefined); setOverviewFit(workflow && !overviewFit); }}>
          {overviewFit ? labels.mapFocus : labels.fit} · {Math.round(scale * 100)}%
        </button>
        <button type="button" disabled={scale >= 1.6} onClick={() => resize(Math.min(1.6, scale + 0.15))}>+</button>
      </div>
      {sides.map((side) => <div key={side} className="sg-lane">
        <div className="sg-version">{side === "before" ? labels.previous : labels.proposed}
          <b>{workflow ? labels.mapFull : "v" + (side === "before" ? pair.from : pair.to)}</b>
          <span>{labels.nodes} {pair[side].nodes.length} · {labels.wire} {pair[side].edges?.length ?? 0}</span>
        </div>
        <Diagram side={side} scene={scenes[side]} diff={diff} selected={selected} pick={pick} zoom={scale} labels={labels} />
      </div>)}
    </div>
    <aside>
      {workflow ? <div className="sg-impact-tabs">
        <button type="button" aria-pressed={results} onClick={() => setResults(true)}>{labels.mapResults}</button>
        <button type="button" data-review-changes="" aria-pressed={!results} onClick={() => {
          setResults(false);
          setBoth(true);
        }}>{labels.details} · {diff.changes.length}</button>
      </div> : proposal ? <div className="sg-impact-tabs">
        <button type="button" data-review-changes="" aria-pressed={!impact} onClick={() => setImpact(false)}>
          {labels.details} · {diff.changes.length}
        </button>
        <button type="button" data-review-impact="" aria-pressed={impact} data-warning={manual} onClick={() => setImpact(true)}>
          {labels.impact}{manual && <small>{labels.needsWork}</small>}
        </button>
      </div> : <strong>{labels.details} · {diff.changes.length}</strong>}
      {!workflow && !!pair.retained.length && <p className="sg-kept">{labels.retained}: {pair.retained.join(", ")}</p>}
      {results && workflow ? <MigrationResults pair={pair} labels={labels} />
        : impact && proposal ? <ImpactPanel proposal={proposal} labels={labels} />
        : <ChangeList diff={diff} selected={selected} pick={pick} labels={labels} />}
    </aside>
  </div>;
}

export function RevisionReview({ request, name, labels, onBack, onCommit, stale }: {
  request: ReviewRequest; name: string; labels: Labels; onBack: () => void; onCommit: () => void; stale: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const history = request.mode === "history" ? request.asset.versions : null;
  const [from, setFrom] = useState((history?.length ?? 2) - 1);
  const [to, setTo] = useState(history?.length ?? 2);
  const [item, setItem] = useState(0);
  const pair = useMemo(() => request.mode === "publish" ? request.proposal : request.mode !== "history" ? request.items[item] : {
    label: name, from, to, before: request.asset.versions[from - 1].graph,
    after: request.asset.versions[to - 1].graph, retained: [],
  }, [request, item, from, to, name]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const definition = request.mode === "history" || request.mode === "publish";
  const action = request.mode === "publish" ? labels.confirmPublish : request.mode === "batch"
    ? labels.confirmBatch + " · " + request.count : labels.confirmCanvas;
  return <dialog ref={dialog} className="sg-editor sg-review" aria-label={labels.diff} data-review={request.mode}
    onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onBack(); }}>
    <div className="sg-frame">
      <header className="sg-bar">
        <strong>{labels.diff}</strong>
        <b>{name}</b>
        <span>{definition ? labels.definitionDiff : labels.instanceDiff}</span>
        <span className="sg-space" />
        <button type="button" data-review-back="" onClick={onBack}>{labels.back}</button>
        {!history && <button type="button" data-review-confirm="" className="sg-primary" disabled={stale}
          onClick={onCommit}>{action}</button>}
      </header>
      {history && <div className="sg-bar">
        <select aria-label={labels.previous} value={from} onChange={(e) => setFrom(Number(e.target.value))}>
          {history.map((v, i) => <option key={v.key} value={i + 1} disabled={i + 1 >= to}>v{i + 1}</option>)}
        </select> →
        <select aria-label={labels.proposed} value={to} onChange={(e) => setTo(Number(e.target.value))}>
          {history.map((v, i) => <option key={v.key} value={i + 1} disabled={i + 1 <= from}>v{i + 1}</option>)}
        </select>
      </div>}
      {request.mode !== "history" && !definition && <div className="sg-bar">
        <span>{labels.targets} · {item + 1}/{request.items.length}</span>
        <select aria-label={labels.targets} value={item} onChange={(e) => setItem(Number(e.target.value))}>
          {request.items.map((ref, i) => <option key={i} value={i}>{ref.label} · v{ref.from} → v{ref.to}</option>)}
        </select>
        {request.items.length > 1 && <>
          <button type="button" aria-label={labels.previousItem} disabled={!item} onClick={() => setItem(item - 1)}>‹</button>
          <button type="button" aria-label={labels.nextItem} disabled={item + 1 >= request.items.length} onClick={() => setItem(item + 1)}>›</button>
        </>}
      </div>}
      <Comparison key={[item, from, to].join(":")} pair={pair} labels={labels}
        proposal={request.mode === "publish" ? request.proposal : undefined} />
      {!history && <div className="sg-status">{stale ? labels.stale : request.mode === "publish"
        ? labels.publishHint : request.mode === "batch" ? labels.batchNotice : labels.draft + " · " + labels.undo}</div>}
    </div>
  </dialog>;
}
