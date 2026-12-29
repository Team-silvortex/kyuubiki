"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  WorkflowGraphDefinition as Graph, WorkflowGroupPort as Port, WorkflowSubgraph as Group,
} from "@/lib/api/workflow-types";
import { readJsonFile } from "../workbench-workflow-builder-import";
import { hasValidCaseMaps } from "../workbench-workflow-case-map";
import { subgraphLibrary } from "../workbench-workflow-package-adapter";
import { Canvas } from "./canvas";
import { layout } from "./canvas-layout";
import { errorKey, type Labels } from "./copy";
import { AssetPanel } from "./asset-panel";
import { detach, resetDefaults } from "./definition";
import { readLibrary } from "./asset-storage";
import { InstancePanel, InterfaceForm } from "./inspector";
import { indexGraph, validSubgraphs } from "./model";
import { applyParameterChange } from "./parameter-action";
import { clearGroups, connect, instantiate, prepareGroup, saveGroup, suggestName, ungroup } from "./operations";
import "./subgraph.css";

type Props = {
  inputTexts?: Record<string, string>;
  language?: string;
  unitLabel: string;
  source: Graph; labels: Labels; stale: boolean; onClose: () => void; onApply: (graph: Graph) => void;
};
type Snapshot = { graph: Graph; scope?: string; selected: string[] };

export default function SubgraphEditor({ source, language = "en", labels, unitLabel, stale, onClose, onApply, inputTexts }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [graph, setGraph] = useState(source);
  const [undo, setUndo] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [scope, setScope] = useState<string>();
  const [armed, setArmed] = useState<Port | null>(null);
  const [editing, setEditing] = useState<Group | null>(null);
  const [library, setLibrary] = useState<Graph | null>(null);
  const [assets, setAssets] = useState(false);
  const [zoom, setZoom] = useState(85);
  const [error, setError] = useState<keyof Labels | "">("");
  const [focus, setFocus] = useState<string>();
  const index = useMemo(() => validSubgraphs(graph) ? indexGraph(graph) : null, [graph]);
  const scene = useMemo(() => index && layout(graph, index, scope), [index, graph, scope]);
  const group = selected.length === 1 ? index?.groups.get(selected[0]) : null;
  const path = scope && index ? [...index.ancestors(scope).reverse(), scope] : [];
  const locked = path.some((id) => index?.groups.get(id)?.reference);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  function close() {
    if ((graph === source && !editing) || window.confirm(labels.dirty)) onClose();
  }
  function attempt(action: () => void) {
    setError("");
    try { action(); } catch (reason) { setError(errorKey(reason)); }
  }
  function select(ids: string[]) {
    setSelected(ids);
    setArmed(null);
    setFocus(undefined);
    setError("");
  }
  function view(ids: string[], level?: string) {
    setScope(level);
    select(ids);
    setLibrary(null);
    setAssets(false);
    setEditing(null);
    setFocus(ids.length === 1 ? ids[0] : undefined);
  }
  function update(next: Graph, ids: string[], level = scope) {
    setUndo([...undo.slice(-11), { graph, scope, selected }]);
    setGraph(next);
    view(ids, level);
  }
  function reuse(sourceGraph: Graph, id: string) {
    attempt(() => {
      const instance = instantiate(graph, sourceGraph, id);
      update(instance.graph, [instance.id]);
      setScope(undefined);
    });
  }
  async function loadPackage(input: HTMLInputElement) {
    const upload = input.files?.[0];
    if (!upload) return;
    input.value = "";
    try {
      const imported = subgraphLibrary(await readJsonFile(upload));
      if (!imported) throw Error();
      select([]);
      setAssets(false);
      setLibrary(imported);
    } catch { setError("package"); }
  }
  function editSelection() {
    attempt(() => {
      const name = suggestName(labels.title, graph.editor_subgraphs ?? []);
      const picked = new Set(selected);
      const members = scene!.tiles.filter((tile) => picked.has(tile.id)).map((tile) => tile.id);
      setEditing(prepareGroup(graph, members, name));
      setArmed(null);
    });
  }
  return <dialog ref={dialog} className="sg-editor" aria-label={labels.open} lang={language}
    dir={/^(ar|fa|he|ur)(?:[-_]|$)/i.test(language) ? "rtl" : "ltr"}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (armed) setArmed(null); else close();
    }}>
    <div className="sg-frame">
      <header className="sg-bar">
        <strong>{labels.open}</strong>
        <button type="button" data-subgraph-assets="" aria-pressed={assets} disabled={!!editing || !index}
          onClick={() => { setLibrary(null); setArmed(null); setAssets(!assets); }}>{labels.assets}</button>
        <input ref={file} type="file" hidden accept=".json,application/json" onChange={(e) => void loadPackage(e.currentTarget)} />
        <button type="button" disabled={!!editing || !index} onClick={() => file.current?.click()}>{labels.import}</button>
        <span className="sg-space" />
        <button type="button" disabled={!undo.length || !!editing} onClick={() => {
          const last = undo.at(-1)!;
          setGraph(last.graph);
          view(last.selected, last.scope);
          setUndo(undo.slice(0, -1));
        }}>{labels.undo}</button>
        <button type="button" onClick={close}>{labels.cancel}</button>
        <button type="button" className="sg-primary" data-subgraph-apply=""
          disabled={stale || !index || !!editing || graph === source}
          onClick={() => attempt(() => {
            if (!hasValidCaseMaps(graph)) throw Error("connection");
            onApply(graph);
          })}>{labels.apply}</button>
      </header>
      {(stale || error || !index) && <div role="alert" className="sg-error">
        {stale ? labels.stale : labels[error || "invalid"]}
        {!index && <button type="button" onClick={() => update(clearGroups(graph), [])}>{labels.reset}</button>}
      </div>}
      {index && scene && <div className="sg-body">
        <div className="sg-stage">
          <div className="sg-bar">
            <nav>
              <button type="button" disabled={!scope || !!editing} onClick={() => view([path[0]])}>{labels.root}</button>
              {path.map((id, n) => <button type="button" key={id} disabled={scope === id || !!editing}
                onClick={() => view([path[n + 1]], id)}>{index.groups.get(id)!.name}</button>)}
            </nav>
            <button type="button" data-subgraph-create="" disabled={!selected.length || !!editing || locked || assets}
              onClick={editSelection}>{labels.make} · {selected.length}</button>
            <button type="button" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 15))}>−</button>
            <button type="button" onClick={() => setZoom(100)}>{zoom}%</button>
            <button type="button" disabled={zoom >= 160} onClick={() => setZoom(Math.min(160, zoom + 15))}>+</button>
          </div>
          <div className="sg-view" inert={!!editing || !!library || assets}>
            <Canvas key={scope ?? ""} graph={graph} index={index} labels={labels} scene={scene}
              selected={selected} focus={focus} zoom={zoom / 100} armed={armed} onSelect={select} onEnter={(id) => view([], id)}
              locked={locked} onOutput={(port) => { setArmed(port); setError(""); }}
              onInput={(port) => attempt(() => update(connect(graph, armed, port), selected))} />
          </div>
          <div className="sg-status" role="status">
            {locked ? labels.linkedHint : armed ? <button type="button" onClick={() => setArmed(null)}>{labels.choose}: {armed.name} ×</button> : labels.pins}
          </div>
        </div>
        <aside>
          {assets ? <AssetPanel graph={graph} group={group} stale={stale} labels={labels} inputTexts={inputTexts} onBack={() => setAssets(false)}
            onChange={(next, id) => {
              update(next, id ? [id] : locked ? [] : selected);
              if (id || locked) setScope(undefined);
            }} />
          : editing ? <InterfaceForm graph={graph} index={index} group={editing} labels={labels} unitLabel={unitLabel}
            onCancel={() => { setEditing(null); setError(""); }}
            onSave={(definition) => attempt(() => update(saveGroup(graph, definition), [definition.id]))} />
          : library ? <>
            <strong>{labels.import}</strong>
            <p>{labels.importHint}</p>
            <div className="sg-fields">{library.editor_subgraphs!.map((item) =>
              <button type="button" key={item.id} title={item.id} onClick={() => reuse(library, item.id)}>
                {item.name} · {item.id}
              </button>)}</div>
            <button type="button" onClick={() => setLibrary(null)}>{labels.back}</button>
          </> : group ? <InstancePanel graph={graph} group={group} labels={labels} locked={locked}
            allowVisit={!stale && !armed}
            onAction={(action) => {
              if (action === "assets") setAssets(true);
              if (action === "detach") update(detach(graph, group.id), selected);
              if (action === "defaults" && window.confirm(labels.confirmReset)) attempt(() => {
                const asset = readLibrary().assets.find((entry) => entry.id === group.reference?.asset);
                update(resetDefaults(graph, group.id, asset), selected);
              });
              if (action === "edit") { setEditing(group); setArmed(null); }
              if (action === "enter") view([], group.id);
              if (action === "reuse") reuse(graph, group.id);
              if (action === "break") attempt(() => update(ungroup(graph, group.id), group.members));
            }}
            onParameter={command => attempt(() => update(applyParameterChange(graph, command), selected))} />
          : <>
            <strong>{labels.selected} · {selected.length}</strong>
            <p>{labels.hint}</p>
            <div className="sg-fields">
              {selected.map((id) => <div className="sg-port-info" key={id}>{index.groups.get(id)?.name ?? id}
                <small>{index.nodes.get(id)?.operator_id ?? labels.title}</small>
              </div>)}
            </div>
          </>}
        </aside>
      </div>}
    </div>
  </dialog>;
}
