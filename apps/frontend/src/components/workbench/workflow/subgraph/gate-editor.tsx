import { useEffect, useRef, useState } from "react";
import type { WorkflowGraphDefinition as Graph } from "@/lib/api/workflow-types";
import type { Asset } from "./definition";
import { errorKey, type Labels } from "./copy";
import { checkProgram, type GateProgram } from "@/lib/workbench/workflow-regression";
import { trialInputs } from "./trial";
import { downloadGate } from "./gate-files";
import "./gate.css";

const format = (value: unknown) => JSON.stringify(value, null, 2);
const emptyRule = { artifact: "", path: "/", absolute: "0", relativePercent: "0" };
function toForm(program: GateProgram) {
  return {
    rules: program.metrics.map((r) => ({ ...r, absolute: String(r.absolute), relativePercent: String(r.relativePercent) })),
    branches: program.allowBranchChanges.join("\n"),
    cases: program.cases.map((c) => ({ name: c.name, inputs: format(c.inputs) })),
  };
}
function number(text: string) {
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(text.trim()) ? Number(text) : NaN;
}

function fromForm(form: ReturnType<typeof toForm>) {
  return checkProgram({
    version: 1, allowBranchChanges: form.branches.split("\n").map((s) => s.trim()).filter(Boolean),
    metrics: form.rules.map((r) => ({ ...r, absolute: number(r.absolute), relativePercent: number(r.relativePercent) })),
    cases: form.cases.map((c, i) => {
      try { return { name: c.name, inputs: JSON.parse(c.inputs) }; } catch { throw Error("cases[" + i + "].inputs"); }
    }),
  });
}

export function GateEditor({ asset, graph, labels: l, inputTexts, save, close }: {
  asset: Asset; graph: Graph; labels: Labels; inputTexts?: Record<string, string>;
  save: (program: GateProgram | null) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(() => asset.gate ? toForm(asset.gate) : {
    rules: [emptyRule], branches: "", cases: [{ name: l.gateCase + " 1", inputs: "{}" }],
  });
  const [raw, setRaw] = useState<string | null>(null);
  const [error, setError] = useState<{ key: keyof Labels; detail?: string }>();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const choices = graph.nodes.flatMap((n) => (n.kind === "solve" ? n.outputs : n.kind === "output" ? n.inputs : [])
    ?.map((port) => n.id + "." + port.id) ?? []);
  function attempt(action: () => void) {
    setError(undefined);
    try { action(); } catch (e) {
      setError(e instanceof Error && ["outdated", "storage", "limit"].includes(e.message)
        ? { key: errorKey(e) }
        : { key: "gateInvalid", detail: e instanceof SyntaxError ? "JSON" : e instanceof Error ? e.message : undefined });
    }
  }
  function editCase(i: number, patch: Partial<{ name: string; inputs: string }>) {
    setForm({ ...form, cases: form.cases.map((c, j) => i === j ? { ...c, ...patch } : c) });
  }
  const program = () => raw === null ? fromForm(form) : checkProgram(JSON.parse(raw));
  async function loadRules(source: File) {
    setLoading(true);
    try {
      if (source.size > 4 * 1024 * 1024) throw Error("size");
      const value = checkProgram(JSON.parse(await source.text()));
      setRaw(null);
      setForm(toForm(value));
      setError(undefined);
    } catch {
      setError({ key: "gateInvalid" });
    } finally {
      setLoading(false);
    }
  }
  function toggle() {
    if (raw !== null) {
      if (raw.trim()) setForm(toForm(checkProgram(JSON.parse(raw))));
      setRaw(null);
    } else {
      // Allow a blank form to switch to JSON for pasting an existing program.
      try { setRaw(format(fromForm(form))); } catch { setRaw(""); }
    }
  }
  return <dialog className="sg-editor sg-gate-editor" ref={dialog} aria-label={l.gateSetup}
    onCancel={(e) => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }}>
    <div className="sg-frame">
      <header className="sg-bar">
        <strong>{l.gateSetup}</strong>
        <button type="button" disabled={loading} data-gate-toggle="" onClick={() => attempt(toggle)}>{raw === null ? "JSON" : l.gateEditor}</button>
        <input ref={file} hidden type="file" accept=".json,application/json" data-gate-import=""
          onChange={(event) => {
            const source = event.target.files?.[0];
            event.target.value = "";
            if (source) void loadRules(source);
          }} />
        <button type="button" disabled={loading} onClick={() => file.current?.click()}>{l.gateLoad}</button>
        <button type="button" disabled={loading} data-gate-export=""
          onClick={() => attempt(() => downloadGate("gate", program()))}>{l.gateExport}</button>
        <span className="sg-space" />
        <button type="button" onClick={close}>{l.cancel}</button>
        <button type="button" className="sg-primary" data-gate-save="" disabled={loading}
          onClick={() => attempt(() => save(program()))}>{l.gateSave}</button>
      </header>
      {error && <div role="alert" className="sg-error">{l[error.key]}{error.detail && <> · <bdi dir="ltr">{error.detail}</bdi></>}</div>}
      {raw !== null ? <textarea className="sg-gate-json" data-gate-json="" aria-label="JSON" spellCheck={false}
        value={raw} onChange={(e) => setRaw(e.target.value)} /> :
        <div className="sg-gate-settings">
          <h3>{l.gateLimits}</h3>
          <p>{l.gateFormula.split(/(\/nodes\/\*\/displacement|% \/ 100)/).map((part, i) =>
            i % 2 ? <bdi key={i} dir="ltr">{part}</bdi> : part)}</p>
          <datalist id="sg-gate-ports">{choices.map((key) => <option key={key} value={key} />)}</datalist>
          {form.rules.map((rule, i) => <div key={i} className="sg-gate-rule">
            {([["artifact", l.gateMetric], ["path", l.gatePath], ["absolute", l.gateAbsolute],
              ["relativePercent", l.gateRelative]] as const).map(([key, label]) =>
              <label key={key}>{label}
                <input type="text" data-gate-field={key} value={rule[key]} list={key === "artifact" ? "sg-gate-ports" : undefined}
                  placeholder={key === "artifact" ? "node.port" : undefined} onChange={(e) => setForm({ ...form,
                    rules: form.rules.map((r, j) => i === j ? { ...r, [key]: e.target.value } : r) })} />
              </label>)}
            <button type="button" aria-label={l.gateLimits + " − " + (i + 1)} disabled={form.rules.length === 1}
              onClick={() => setForm({ ...form, rules: form.rules.filter((_, j) => i !== j) })}>−</button>
          </div>)}
          <button type="button" disabled={form.rules.length >= 32}
            onClick={() => setForm({ ...form, rules: [...form.rules, { ...emptyRule }] })}>+ {l.gateAdd}</button>
          <h3>{l.gateBranches}</h3>
          <p>{l.gateBranchHint}</p>
          <textarea rows={2} spellCheck={false} aria-label={l.gateBranches} data-gate-branches=""
            value={form.branches} onChange={(e) => setForm({ ...form, branches: e.target.value })} />
          <h3>{l.gateCases}</h3>
          <p>{l.gateInputHint}</p>
          {form.cases.map((c, i) => <section key={i}>
            <div className="sg-gate-case">
              <input type="text" aria-label={l.gateCase} value={c.name} onChange={(e) => editCase(i, { name: e.target.value })} />
              <button type="button" disabled={!inputTexts} onClick={() => attempt(() => {
                const inputs = Object.fromEntries(trialInputs(graph).map((id) => [id, JSON.parse(inputTexts![id])]));
                editCase(i, { inputs: format(inputs) });
              })}>{l.gateUseDraft}</button>
              <button type="button" disabled={form.cases.length >= 32} onClick={() => setForm({ ...form,
                cases: [...form.cases, { ...c, name: l.gateCase + " " + (form.cases.length + 1) }] })}>{l.gateDuplicate}</button>
              <button type="button" disabled={form.cases.length === 1} aria-label={l.gateCase + " − " + (i + 1)}
                onClick={() => setForm({ ...form, cases: form.cases.filter((_, j) => i !== j) })}>−</button>
            </div>
            <textarea spellCheck={false} data-gate-inputs="" aria-label={c.name + " JSON"} rows={6} value={c.inputs}
              onChange={(e) => editCase(i, { inputs: e.target.value })} />
          </section>)}
        </div>}
      <div className="sg-bar">
        <p>{l.gateLocal}</p><span className="sg-space" />
        {asset.gate && <button type="button" onClick={() => {
          if (window.confirm(l.gateConfirm)) attempt(() => save(null));
        }}>{l.gateRemove}</button>}
      </div>
    </div>
  </dialog>;
}
