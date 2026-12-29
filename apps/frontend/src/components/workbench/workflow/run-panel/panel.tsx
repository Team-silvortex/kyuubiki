"use client";

import { useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import type { WorkflowCatalogEntry, WorkflowGraphDefinition as Graph, WorkflowOperatorDescriptor } from "@/lib/api/workflow-types";
import type { WorkflowSidebarLabels } from "../workbench-workflow-types";
import type { RunJournal, RunCheckpoint, RunSubmission } from "./journal";
import { beginDraft, editDraft } from "./interaction";
import { withResultPanel } from "@/lib/workbench/workflow-result-panel";
import { ResultEditorButton } from "./results/editor-button";
import { ResultDisplay } from "./results/display";
import { compact, resultSources } from "./results/quantities";
import { boundaryArtifacts } from "../workbench-workflow-boundary";
import { readJsonFile } from "../workbench-workflow-builder-import";
import { validateWorkflowGraphDefinition } from "../workbench-workflow-builder-validation";
import { subgraphLabels } from "../subgraph/copy";
import { ParameterFields } from "../subgraph/parameter-fields";
import type { ParameterChange } from "../subgraph/parameter-action";
import { publicGroups, runInputs, summarizeFields, type PanelOutcome, type Row, type RunSource } from "./model";
import "../subgraph/subgraph.css";
import "./panel.css";

type Props = {
  source: RunSource;
  current(): boolean;
  submitRun(frame: RunSubmission): symbol | undefined;
  present: RunJournal["present"];
  receipt: (Pick<RunCheckpoint, "key" | "attempt"> & { outcome: PanelOutcome }) | null;
  restored?: RunCheckpoint;
  labels: WorkflowSidebarLabels;
  busy: boolean;
  stale: boolean;
  operators?: WorkflowOperatorDescriptor[];
  catalog?: readonly WorkflowCatalogEntry[];
  close(): void;
  history(id?: string): void;
  edit(graph: Graph, texts: RunSource["texts"]): void;
};

function Reading({ row }: { row: Row }) {
  if (row.number === undefined && !row.vector) return <bdi>{row.value}</bdi>;
  return <data dir="ltr" value={row.value} title={row.value}>
    {row.vector ? "[" + row.vector.map(compact).join(", ") + "]" : compact(row.number!)}
  </data>;
}

function Values({ section, field }: { section: ReturnType<typeof summarizeFields>; field: string }) {
  const { fields, pair } = section;
  const list = (rows: Row[]) => <dl>{rows.map((row, i) =>
    <div key={i}><dt dir="auto">{row.key}</dt><dd data-field={row.key}><Reading row={row} /></dd></div>)}</dl>;
  const extra = fields.slice(pair ? 0 : 8);
  return <div className="wr-values">
    <strong dir="auto">{section.name}</strong>
    {pair ? <table dir="ltr">
      <thead><tr><th scope="col" dir="auto">{field}</th>
        <th scope="col" dir="auto">{pair.left}</th><th scope="col" dir="auto">{pair.right}</th></tr></thead>
      <tbody>{pair.rows.map(({ name, left, right }) => <tr key={name}>
        <th scope="row" dir="auto">{name.split("_").map((word, i) =>
          <span key={i}>{i > 0 && <>_<wbr /></>}{word}</span>)}</th>
        <td data-field={left.key}><Reading row={left} /></td>
        <td data-field={right.key}><Reading row={right} /></td>
      </tr>)}</tbody>
    </table> : list(fields.slice(0, 8))}
    {extra.length > 0 && <details className="wr-extra">
      <summary>{field} · +{extra.length}{section.more && "…"}</summary>{list(extra)}
    </details>}
  </div>;
}

export default function WorkflowRunPanel({ source, current, restored, labels, receipt, busy, stale, operators,
  submitRun, present, close, history, edit, catalog }: Props) {
  const copy = subgraphLabels(labels.language, labels.subgraphCopy);
  const { workflow } = source;
  const dialog = useRef<HTMLDialogElement>(null);
  const held = useRef(false);
  const [reading, setReading] = useState(false);
  const [draft, dispatch] = useReducer(editDraft, source, initial => beginDraft(initial, restored));
  const { graph, texts, active, before, layout, badFile, submission } = draft;
  const matched = receipt?.key === submission ? receipt : null;
  const attempt = matched?.attempt, outcome = matched?.outcome;
  const groups = useMemo(() => publicGroups(graph), [graph]);
  const group = groups.find(item => item.id === active);
  const [designing, setDesigning] = useState(false);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const inputs = useMemo(() => runInputs(source.graph, texts), [source.graph, texts]);
  const issue = useMemo(() => validateWorkflowGraphDefinition(graph,
    boundaryArtifacts(graph, "input"), boundaryArtifacts(graph, "output"), operators, undefined, catalog)[0],
    [graph, operators, catalog]);
  const rejected = group?.parameters.find(field => invalid.has(field.name));
  const range = rejected?.numeric;
  const invalidParameter = rejected && [
    range?.min !== undefined ? range.min + " ≤ " : "", rejected.name,
    range?.max !== undefined ? " ≤ " + range.max : "", range?.unit ? " · " + range.unit : "",
    range?.min === undefined && range?.max === undefined ? ": " + copy.parameter : "",
  ].join("");
  const blocker = stale ? copy.outdated : invalidParameter || (badFile ? copy.trialInvalid
    : inputs.missing !== undefined ? inputs.missing + ": " + labels.runDraftInvalidInputsLabel
    : issue?.message);
  const locked = reading || busy || stale || !!(receipt && !receipt.attempt.settled) || outcome?.phase === "unconfirmed";
  const title = reading ? copy.gatePending : blocker ? copy.gateBlocked : outcome ? ({
    pending: copy.trialProgress, failed: copy.trialBad, completed: copy.trialDone, unconfirmed: copy.trialUnknown,
  })[outcome.phase] : labels.statusReadyLabel;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function change(command: ParameterChange) {
    if (!group || designing || held.current || locked || !current()) return;
    dispatch(command);
  }
  function validity(name: string, ok: boolean) {
    setInvalid(current => {
      if (ok === !current.has(name)) return current;
      const next = new Set(current);
      if (ok) next.delete(name); else next.add(name);
      return next;
    });
  }
  async function loadInputs(file?: File) {
    if (!file || held.current || locked || !current()) return;
    held.current = true;
    setReading(true);
    dispatch({ kind: "editing" });
    let data: unknown;
    try {
      if (file.size <= 4 * 1024 * 1024) data = await readJsonFile(file);
    } catch {
      // Invalid files replace, rather than merge with, the previous inputs.
    } finally {
      if (current()) dispatch({ kind: "inputs", data });
      held.current = false;
      setReading(false);
    }
  }
  function submit() {
    if (held.current || locked || blocker || submission || designing) return;
    const key = submitRun({
      current, source: { ...source, graph, texts, sample: !!source.sample && source.texts === texts },
      group: active, layout,
    });
    if (key) dispatch({ kind: "submitted", key });
  }

  const decisions = outcome?.sections && outcome.run?.result?.branch_decisions;
  const sections = outcome?.sections;
  const reportOnly = !!sections && !group && !decisions?.length && !blocker;
  const activeOutputs = new Set(sections?.map(section => section.name));
  const represented = new Set(layout?.items.filter(item => activeOutputs.has(item.output)).flatMap(resultSources));
  const outputTables = sections?.map(section => {
    const values = <Values key={section.name} section={section} field={copy.trialField} />;
    return represented.has(section.name)
      ? <details key={section.name} className="wr-raw"><summary>{copy.viewRaw} · <bdi>{section.name}</bdi></summary>{values}</details>
      : values;
  });
  const datasets = (
    <details open={!outcome?.sections}>
      <summary>{copy.inputs}{source.sample && texts === source.texts && " · " + copy.runSample}</summary>
      {graph.nodes.some(n => n.kind === "input") && <label className="wr-file">
        <span>{copy.runLoad} · JSON ≤ 4 MiB</span>
        <input type="file" data-wr-input="" accept=".json,application/json" disabled={locked}
          onChange={event => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = "";
            void loadInputs(file);
          }} />
        {inputs.missing !== undefined && <code dir="ltr">{graph.nodes.filter(n => n.kind === "input").map(n => n.id).join(", ")}</code>}
      </label>}
      {Object.entries(inputs.inputArtifacts).map(([key, value]) =>
        <Values key={key} field={copy.trialField} section={summarizeFields(key, value)} />)}
      {!graph.nodes.some(n => n.kind === "input") && <p>{copy.empty}</p>}
    </details>
  );
  const inspect = !!attempt && (outcome?.phase !== "pending");
  const subtitle = source.origin === "draft" ? labels.runDraftLabel : labels.catalogPageLabel;
  return <dialog ref={dialog} className="wr-panel" data-workflow-run-panel={source.origin}
    lang={labels.language} dir={/^(ar|fa|he|ur)(?:[-_]|$)/i.test(labels.language ?? "") ? "rtl" : "ltr"}
    aria-labelledby="wr-name" onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      close();
    }}>
    <header className="wr-head">
      <div>
        <small>{subtitle} · <bdi>{graph.version ?? workflow.version}</bdi></small>
        <h2 id="wr-name" dir="auto" title={graph.name || workflow.name}>{graph.name || workflow.name}</h2>
      </div>
      <span className="wr-state" data-phase={blocker ? "blocked" : outcome?.phase ?? "ready"} role="status">{title}</span>
      <button type="button" aria-label={copy.back} title={copy.back} onClick={close} data-wr-close="">×</button>
    </header>
    <div className={reportOnly ? "wr-body wr-report" : "wr-body"}>
      {!reportOnly && <section className="wr-edit" aria-label={copy.parameters}
        onInputCapture={event => {
          if (!locked && (event.target as HTMLElement).closest(".sg-param")) dispatch({ kind: "editing" });
        }}>
        {group && <><div className="wr-section-head">
          {groups.length === 1 ? <h3 dir="auto">{group.name}</h3> :
            <select aria-label={copy.title} value={active} disabled={invalid.size > 0}
              onChange={event => dispatch({ kind: "select", group: event.currentTarget.value })}>
              {groups.map((g, i) => <option value={g.id} key={g.id}>{i + 1} · {g.name}</option>)}
            </select>}
          {before && <button type="button" disabled={locked || invalid.size > 0}
            onClick={() => dispatch({ kind: "undo" })}>{copy.undo}</button>}
        </div>
        <ParameterFields publicOnly graph={graph} group={group} labels={copy} locked={locked}
          allowVisit={!designing && !invalid.size} onValidity={validity} onParameter={change} /></>}
        {!reading && blocker && <p className="wr-warning" role="alert">{blocker}</p>}
        {decisions && decisions.length > 0 && <div className="wr-decisions">
          <h3>{copy.runPath}</h3>
          <dl dir="ltr">{decisions.map(d => <div key={d.node_id} data-wr-branch={d.node_id}>
            <dt>{d.node_id}</dt><dd>{d.chosen_output}</dd>
          </div>)}</dl>
        </div>}
        {(sections || !group) && datasets}
      </section>}
      <section className="wr-read" aria-label={copy.outputs}>
        {attempt && <div className="wr-receipt">
          {attempt.id && <code dir="ltr" data-wr-job="">{attempt.id}</code>}
          {outcome?.phase === "pending" && <progress aria-label={labels.progressLabel}
            max={1} value={outcome.run?.progress} />}
          {outcome?.phase === "failed" && outcome.run?.currentNode && <p role="alert">{outcome.run.currentNode}</p>}
        </div>}
        {sections && <>
          <div className="wr-output-head">
            <h3>{copy.trialExit}</h3>
            <ResultEditorButton graph={graph} panel={layout} sections={sections}
              labels={copy} language={labels.language} disabled={locked || !!invalid.size}
              onOpen={setDesigning} onEdit={panel => {
                if (!current() || locked) return;
                dispatch({ kind: "layout", panel });
                if (submission) present(submission, panel);
              }} />
          </div>
          {layout && <ResultDisplay panel={layout} sections={sections} labels={copy} />}
          {outputTables}
          {reportOnly && datasets}
        </>}
        {!sections && (group ? datasets : <>
          <h3>{copy.trialExit}</h3>
          <dl>{layout?.items.map((item, i) =>
            <div key={i}><dt dir="auto">{item.title}</dt><dd dir="ltr">{item.unit}</dd></div>)}</dl>
        </>)}
      </section>
    </div>
    <footer className="wr-foot">
      <p>{outcome?.phase === "unconfirmed" || outcome?.phase === "pending" ? copy.runJobHint : copy.runHint}</p>
      <div>
        {!stale && <button type="button" data-wr-edit="" disabled={locked || badFile || invalid.size > 0}
          onClick={() => edit(layout === graph.editor_results ? graph : withResultPanel(graph, layout), texts)}>
          {copy.apply}</button>}
        {inspect || stale
          ? <button type="button" className="sg-primary" data-wr-history="" onClick={() => history(attempt?.id)}>{copy.runHistory}</button>
          : <button type="button" className="sg-primary" data-wr-submit="" disabled={locked || !!blocker}
              onClick={submit}>{copy.runNow}</button>}
      </div>
    </footer>
  </dialog>;
}
