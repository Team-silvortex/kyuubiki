import { useMemo, useState } from "react";
import type { WorkflowGraphDefinition as Graph, WorkflowSubgraph as Group } from "@/lib/api/workflow-types";
import { errorLabel, type Labels } from "./copy";
import { insertAsset, latest, linkMatchingGroup, root, updateReferences, type Asset, type RevisionComparison } from "./definition";
import { RevisionReview, type ReviewRequest } from "./revision-review";
import { MigrationWizard } from "./migration-wizard";
import { GateEditor } from "./gate-editor";
import { applyBatch, previewBatch, previewGraph, publish, readLibrary, removeAsset, reviewBatch, reviewPublication, saveGate,
  type Library, type PublicationReview, ASSET_LIBRARY } from "./asset-storage";

type Props = {
  inputTexts?: Record<string, string>;
  graph: Graph; group: Group | null | undefined; stale: boolean; labels: Labels; onBack: () => void;
  onChange: (graph: Graph, id?: string) => void;
};

function load() {
  try { return readLibrary(); } catch { return null; }
}

type Preview = NonNullable<ReturnType<typeof previewGraph>>;

function RevisionInfo({ preview, labels }: { preview: Preview; labels: Labels }) {
  const status = preview.error ? errorLabel(Error(preview.error), labels)
    : preview.pending ? labels.overrides + ": " + preview.kept : labels.current;
  return <small className={preview.error ? "sg-warning" : undefined}>
    {preview.versions.map((n) => "v" + n).join(", ")} · {preview.count} {labels.linked} · {status}
  </small>;
}

export function AssetPanel({ graph, group, stale, labels, onBack, onChange, inputTexts }: Props) {
  const [review, setReview] = useState<ReviewRequest | null>(null);
  const [migration, setMigration] = useState<"saved" | "checked" | "canvas" | null>(null);
  const [editingGate, setEditingGate] = useState(false);
  const [library, setLibrary] = useState<Library | null>(load);
  const [active, setActive] = useState(group?.reference?.asset);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState(group?.name ?? "");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const asset = library?.assets.find((item) => item.id === active);
  const batch = useMemo(() => {
    try { return asset ? previewBatch(asset) : null; } catch { return null; }
  }, [asset]);
  const draft = useMemo(() => asset ? previewGraph(graph, asset) : null, [graph, asset]);
  const current = asset && latest(asset).graph;
  const name = current ? root(current).name : "";

  function choose(id?: string) {
    setActive(id);
    setChecked([]);
    setError("");
    setNotice("");
  }
  function act(callback: () => void) {
    setError("");
    setNotice("");
    try {
      if (library && window.localStorage.getItem(ASSET_LIBRARY) !== library.raw) throw Error("outdated");
      callback();
    } catch (issue) { setError(errorLabel(issue, labels)); }
  }
  function save(proposal?: PublicationReview) {
    if (!library || !group) return;
    act(() => {
      const saved = proposal ? proposal.commit() : publish(library, graph, group.id, title);
      setLibrary(saved.library);
      choose(saved.asset.id);
      setNotice(labels.updated + ": " + root(latest(saved.asset).graph).name + " v" + saved.asset.versions.length);
    });
  }
  function insert(item: Asset, mode: "copy" | "reference") {
    act(() => {
      const result = insertAsset(graph, item, mode);
      onChange(result.graph, result.id);
    });
  }
  function writeChecked() {
    if (!asset || !library || !batch || !checked.length) return;
    act(() => {
      applyBatch(library, asset.id, batch.raw, checked);
      setNotice(labels.updated + ": " + checked.length);
      setChecked([]);
      setLibrary(load());
    });
  }

  function commit() {
    if (!asset || !review || stale) return;
    setReview(null);
    if (asset.gate && (review.mode === "batch" || review.mode === "adopt"))
      return setMigration(review.mode === "batch" ? "checked" : "canvas");
    if (review.mode === "publish") save(review.proposal);
    if (review.mode === "batch") writeChecked();
    if (review.mode === "adopt") act(() => onChange(updateReferences(graph, asset).graph));
  }

  return <>
    {library && asset && editingGate && <GateEditor asset={asset} graph={graph} labels={labels} inputTexts={inputTexts}
      close={() => setEditingGate(false)} save={(program) => {
        setLibrary(saveGate(library, asset.id, program));
        setEditingGate(false);
        choose(asset.id);
      }} />}
    {library && asset && (migration === "saved" || migration === "checked") && batch &&
      <MigrationWizard library={library} asset={asset} inputTexts={inputTexts} initialIds={migration === "checked" ? checked : []}
      stale={stale} labels={labels} close={() => setMigration(null)} source={{ kind: "saved", batch, done: (count) => {
        setMigration(null);
        choose(asset.id);
        setLibrary(load());
        setNotice(labels.updated + ": " + count);
      } }} />}
    {library && asset && migration === "canvas" && draft && <MigrationWizard library={library} asset={asset} inputTexts={inputTexts}
      stale={stale} labels={labels} close={() => setMigration(null)} source={{ kind: "canvas", graph,
        versions: draft.versions, done: (updated) => { setMigration(null); onChange(updated); } }} />}
    {review && <RevisionReview request={review} name={name} labels={labels} stale={stale}
      onBack={() => setReview(null)} onCommit={commit} />}
    <div className="sg-actions">
      <button type="button" onClick={active ? () => choose() : onBack}>{labels.back}</button>
      <strong>{labels.assets}</strong>
      <button type="button" onClick={() => { choose(active); setLibrary(load()); }}>{labels.reload}</button>
    </div>
    {(!library || error) && <p role="alert" className="sg-warning">{error || labels.storage}</p>}
    {notice && <span role="status">{notice}</span>}
    <div className="sg-fields sg-assets">
      {library && asset && current ? <>
        <strong>{name} · v{asset.versions.length}</strong>
        <button type="button" data-asset-action="gate" disabled={stale} onClick={() => act(() => setEditingGate(true))}>
          {asset.gate ? labels.gateEnabled + " · " + asset.gate.cases.length + " " + labels.gateCases : labels.gateSetup}
        </button>
        <p>{labels.nodes} {current.nodes.length} · {labels.inputs} {root(current).inputs.length} · {labels.outputs} {root(current).outputs.length}</p>
        <div className="sg-commands">
          <button type="button" data-asset-action="copy" onClick={() => insert(asset, "copy")}>{labels.insertCopy}</button>
          <button type="button" data-asset-action="reference" className="sg-primary" onClick={() => insert(asset, "reference")}>{labels.link}</button>
        </div>
        {asset.versions.length > 1 && <button type="button" data-asset-action="compare"
          onClick={() => setReview({ mode: "history", asset })}>{labels.diff} · v1 – v{asset.versions.length}</button>}
        {group && <details open>
          <summary>{labels.selected} · {group.name}</summary>
          {!group.reference && <button type="button" data-asset-action="bind" onClick={() =>
            act(() => onChange(linkMatchingGroup(graph, group.id, asset)))}>{labels.bind}</button>}
          <button type="button" data-asset-action="publish" disabled={stale} onClick={() =>
            act(() => setReview({ mode: "publish", proposal: reviewPublication(library, graph, group.id, asset) }))}>
            {labels.preview} · {labels.publish} v{asset.versions.length + 1}</button>
        </details>}
        {draft && <fieldset>
          <legend>{labels.draft}</legend>
          <RevisionInfo preview={draft} labels={labels} />
          {(draft.pending || draft.error === "incompatible") && <button type="button" data-asset-action="migrate-canvas"
            disabled={stale} onClick={() => act(() => setMigration("canvas"))}>{labels.mapCanvas}</button>}
          {draft.pending && <button type="button" data-asset-action="adopt" disabled={stale} onClick={() => act(() => {
            if (asset.gate) return setMigration("canvas");
            const items: RevisionComparison[] = [];
            updateReferences(graph, asset, items);
            setReview({ mode: "adopt", items });
          })}>{labels.preview} · {labels.adopt} → v{asset.versions.length}</button>}
        </fieldset>}
        <fieldset>
          <legend>{labels.saved} · {batch?.rows.length ?? 0}</legend>
          {!batch && <p className="sg-warning">{labels.storage}</p>}
          {batch?.rows.some((row) => row.pending || row.error === "incompatible") &&
            <button type="button" data-asset-action="migrate" disabled={stale}
              onClick={() => act(() => setMigration("saved"))}>{labels.migrate} → v{asset.versions.length}</button>}
          {!!batch?.rows.length && <p>{labels.updateHint}</p>}
          {batch?.rows.map((row) => <label key={row.id} className="sg-target">
            <input type="checkbox" data-workflow-target={row.id} disabled={!row.pending} checked={checked.includes(row.id)}
              onChange={(event) => setChecked(event.target.checked ? [...checked, row.id] : checked.filter((id) => id !== row.id))} />
            <span>{row.name}<small>{row.id}</small><RevisionInfo preview={row} labels={labels} /></span>
          </label>)}
          {!!batch?.rows.length && <button type="button" data-asset-action="batch" className="sg-primary"
            disabled={!checked.length || stale} onClick={() => act(() => asset.gate ? setMigration("checked") : setReview({
              mode: "batch", items: reviewBatch(library, asset.id, batch.raw, checked), count: checked.length,
            }))}>{labels.preview} · {labels.applySaved} · {checked.length}</button>}
        </fieldset>
        <button type="button" onClick={() => {
          if (window.confirm(labels.removeHint)) act(() => {
            setLibrary(removeAsset(library, asset.id));
            choose();
          });
        }}>{labels.remove}</button>
      </> : library && <>
        {active && <p className="sg-warning">{labels.missingVersion}</p>}
        {group && <fieldset>
          <legend>{labels.selected} · {group.name}</legend>
          <input type="text" maxLength={80} aria-label={labels.name} value={title} onChange={(event) => setTitle(event.target.value)} />
          <button type="button" className="sg-primary" data-asset-action="create" onClick={() => save()}>{labels.createAsset}</button>
        </fieldset>}
        <p>{labels.assetHint}</p>
        {!library.assets.length ? <p>{labels.emptyLibrary}</p> : <>
          <input type="search" aria-label={labels.search} placeholder={labels.search} value={query} onChange={(e) => setQuery(e.target.value)} />
          {library.assets.filter((item) => root(latest(item).graph).name.toLowerCase().includes(query.trim().toLowerCase()))
            .map((item) => <button type="button" key={item.id} data-asset-id={item.id} onClick={() => choose(item.id)}>
              {root(latest(item).graph).name} · v{item.versions.length}
            </button>)}
        </>}
      </>}
    </div>
  </>;
}
