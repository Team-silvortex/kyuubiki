"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WorkflowGraphDefinition as Graph, WorkflowResultItem as Item, WorkflowResultPanel as Panel } from "@/lib/api/workflow-types";
import { invalidResultIndex, resultLimits, resultPorts } from "@/lib/workbench/workflow-result-panel";
import { hasSolidView, resultHints } from "@/lib/workbench/workflow-result-fields";
import type { Labels } from "../../subgraph/copy";
import type { ConfirmedOutput } from "../model";
import { ItemFields, kindLabel } from "./fields";
import { bindSource, newItem } from "./bindings";
import { ResultDisplay } from "./display";
import { suggestPaths } from "./quantities";
import "../../subgraph/subgraph.css";
import "../panel.css";
import "./designer.css";

type Props = {
  graph: Graph; panel?: Panel; sections?: ConfirmedOutput[]; labels: Labels; language?: string; stale: boolean;
  close(): void; apply(panel?: Panel): void;
};

export default function Designer({ graph, panel, sections, labels, language, stale, close, apply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState(panel?.items ?? []);
  const [index, select] = useState(0);
  const [kind, choose] = useState<Item["kind"]>("metric");
  const current = items[index];
  const ports = useMemo(() => resultPorts(graph), [graph]);
  const paths = useMemo(() => new Map(Array.from(ports, ([name, type]) => {
    const section = sections?.find(s => s.name === name);
    return [name, section ? suggestPaths(section.payload) : resultHints(type)?.paths ?? []];
  })), [ports, sections]);
  const solid = Array.from(ports).find(([, t]) => hasSolidView(t))?.[0];
  const atLimit = items.length >= resultLimits.items;
  const canAddSolid = !!solid && items.filter(i => i.kind === "solid3d").length < resultLimits.views;
  const next: Panel | undefined = items.length ? { version: 1, items } : undefined;
  const invalid = invalidResultIndex(ports, items);
  const valid = invalid < 0;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function add() {
    const preferred = current?.output ?? sections?.[0]?.name;
    let output = preferred && ports.has(preferred) ? preferred : ports.keys().next().value;
    if (kind === "solid3d" && (!output || !hasSolidView(ports.get(output)))) output = solid;
    if (!output || atLimit || (kind === "solid3d" && !canAddSolid)) return;
    const title = labels[kindLabel[kind]];
    let name = title;
    for (let n = 2; items.some(i => i.title === name && i.output === output); n++) name = title + " " + n;
    setItems([...items, bindSource(newItem(kind, output, { ports, paths }, name), ports.get(output))]);
    select(items.length);
  }
  function move(delta: number) {
    const dest = index + delta;
    const reordered = items.slice();
    reordered.splice(index, 1);
    reordered.splice(dest, 0, current);
    setItems(reordered);
    select(dest);
  }
  return <dialog ref={dialog} className="wr-panel wr-designer" data-wr-designer=""
    lang={language} dir={/^(ar|fa|he|ur)(?:[-_]|$)/i.test(language ?? "") ? "rtl" : "ltr"}
    aria-labelledby="wr-designer-name" onCancel={e => { e.preventDefault(); close(); }}>
    <header className="wr-head">
      <div>
        <small dir="auto">{graph.name || graph.id}</small>
        <h2 id="wr-designer-name">{labels.viewName}</h2>
      </div>
      <button type="button" data-wr-close="" aria-label={labels.cancel} onClick={close}>×</button>
    </header>
    <div className="wr-body">
      <section className="wr-order">
        <div className="wr-new">
          <select aria-label={labels.viewAdd} data-wr-new="" value={kind}
            onChange={event => choose(event.currentTarget.value as Item["kind"])}>
            {(Object.keys(kindLabel) as Item["kind"][]).map(k =>
              <option key={k} value={k} disabled={k === "solid3d" && !canAddSolid}>{labels[kindLabel[k]]}</option>)}
          </select>
          <button data-wr-add="" type="button" disabled={atLimit || !ports.size || (kind === "solid3d" && !canAddSolid)}
            onClick={add}>+ {labels.viewAdd}</button>
        </div>
        {current && <select className="wr-picker" aria-label={labels.selected} value={index}
          onChange={e => select(Number(e.currentTarget.value))}>
          {items.map((entry, i) =>
            <option key={i} value={i}>{i === invalid && "! "}{i + 1} · {entry.title || labels[kindLabel[entry.kind]]} · {entry.output}</option>)}
        </select>}
        {items.map((item, i) => <button key={i} className="wr-select" type="button" data-wr-index={i}
          aria-pressed={i === index} onClick={() => select(i)}>
          <small>{i === invalid && <b className="wr-warning">! </b>}{i + 1} · {labels[kindLabel[item.kind]]}</small>
          <bdi>{item.title || "…"}</bdi>
          <code dir="ltr">{item.output}</code>
        </button>)}
        {current && <div className="wr-order-actions">
          <button type="button" disabled={index === 0} aria-label={labels.viewUp} title={labels.viewUp}
            onClick={() => move(-1)}>↑</button>
          <button type="button" disabled={index === items.length - 1} aria-label={labels.viewDown} title={labels.viewDown}
            onClick={() => move(1)}>↓</button>
          <button type="button" data-wr-remove="" onClick={() => {
            setItems(items.filter((_, i) => i !== index));
            select(Math.max(0, index - 1));
          }}>{labels.viewRemove}</button>
        </div>}
      </section>
      <section className="wr-edit">
        {current ? <ItemFields key={index} item={current} ports={ports} paths={paths} labels={labels}
          payload={sections?.find(s => s.name === current.output)?.payload}
          update={item => setItems(items.map((v, i) => index === i ? bindSource(item, ports.get(item.output), v) : v))} /> : <p>{labels.viewAuto}</p>}
      </section>
      <section className="wr-read">
        <h3>{labels.preview}</h3>
        {sections && <code dir="ltr">{sections.map(s => s.name).join(", ")}</code>}
        {!next ? <p>{labels.viewAuto}</p> : !valid ?
          <button type="button" data-wr-invalid={invalid} onClick={() => select(invalid)}>
            {invalid + 1} · <bdi>{items[invalid].title || labels[kindLabel[items[invalid].kind]]}</bdi>
          </button> :
          sections ? <>
            {current && !paths.has(current.output) && <p>{current.output} · {labels.viewPending}</p>}
            <ResultDisplay panel={next} labels={labels} sections={sections} />
          </> : <>
            <p>{labels.viewPending}</p>
            <dl>{items.map((item, i) => <div key={i}>
              <dt dir="auto">{item.title}</dt><dd><bdi>{labels[kindLabel[item.kind]]}</bdi> · <bdi>{item.unit}</bdi></dd>
            </div>)}</dl>
          </>}
      </section>
    </div>
    <footer className="wr-foot">
      {stale || !valid ? <p className="wr-warning" role="alert">{stale ? labels.stale : (invalid + 1) + " · " + labels.viewInvalid}</p>
        : <p>{items.length} / {resultLimits.items}</p>}
      <div>
        <button type="button" data-wr-cancel="" onClick={close}>{labels.cancel}</button>
        <button type="button" data-wr-accept="" className="sg-primary" disabled={!valid || stale}
          onClick={() => apply(next)}>{sections ? labels.viewUse : labels.apply}</button>
      </div>
    </footer>
  </dialog>;
}
