import { useState } from "react";
import type {
  WorkflowGraphDefinition as Graph, WorkflowGroupParameter as Parameter,
  WorkflowGroupPort as Port, WorkflowSubgraph as Group,
} from "@/lib/api/workflow-types";
import type { Labels } from "./copy";
import { interfaceOptions, paramKey, portKey, parameterValue, validRange, type Index } from "./model";
import type { ParameterChange } from "./parameter-action";
import { RangeFields, parseRange, rangeText, type RangeText } from "./parameter-controls";
import { suggestName } from "./operations";
import { ParameterFields } from "./parameter-fields";

type Common = { graph: Graph; group: Group; labels: Labels };
type Section = "inputs" | "outputs" | "parameters";
function keyOf(field: Port | Parameter) {
  return "path" in field ? paramKey(field) : portKey(field);
}

export function InterfaceForm({ graph, index, group, labels, unitLabel, onSave, onCancel }: Common & {
  index: Index; unitLabel: string; onSave: (group: Group) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(group);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState(new Map<string, RangeText>());
  const options = interfaceOptions(graph, index, draft.members);
  const parameters = draft.parameters.map<Parameter>(field => {
    const text = ranges.get(paramKey(field));
    if (!text) return field;
    const numeric = parseRange(text);
    const { numeric: _old, ...base } = field;
    return numeric ? { ...base, numeric } : base;
  });
  const invalid = parameters.find((field, i) =>
    !validRange(field.numeric, parameterValue(graph, draft.parameters[i])));

  function section(kind: Section) {
    const fields = draft[kind];
    const bindings = new Map(fields.map((item) => [keyOf(item), item]));
    const matches = options[kind].filter((item) =>
      [item.node, item.name, bindings.get(keyOf(item))?.name].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
    if (!options[kind].length) return null;

    function change(field: Parameter | Port, alias?: string) {
      const key = keyOf(field);
      const next = alias === undefined ? fields.filter((item) => keyOf(item) !== key)
        : bindings.has(key) ? fields.map((item) => keyOf(item) === key ? { ...item, name: alias } : item)
          : [...fields, { ...field, name: alias }];
      setDraft({ ...draft, [kind]: next });
    }

    return <fieldset data-section={kind}>
      <legend>{labels[kind]} · {fields.length}/{options[kind].length}</legend>
      {matches.map((field) => {
        const key = keyOf(field), current = bindings.get(key);
        const locked = kind !== "parameters" && options.required[kind].has(key);
        const source = field.node + " · " + field.name;
        const value = current && "path" in current ? parameterValue(graph, current) : undefined;
        return <div className="sg-field" key={key}>
          <label title={source}>
            <input type="checkbox" checked={Boolean(current)} disabled={locked}
              onChange={(event) => change(field, event.target.checked ? suggestName(field.name, fields) : undefined)} />
            <span>{source}</span>{locked && <small>{labels.wired}</small>}
          </label>
          {current && <input type="text" value={current.name} aria-label={labels.expose + ": " + source}
            maxLength={80} onChange={(event) => change(field, event.target.value)} />}
          {current && "path" in current && typeof value === "number" &&
            <RangeFields name={current.name} value={value} unitLabel={unitLabel}
              inherited={!draft.members.includes(current.node)}
              text={ranges.get(key) ?? rangeText(current.numeric)}
              onChange={text => setRanges(previous => new Map(previous).set(key, text))} />}
        </div>;
      })}
    </fieldset>;
  }

  return <>
    <div className="sg-form-head">
      <strong>{labels.edit}</strong>
      <label>{labels.name}<input type="text" maxLength={80} autoFocus value={draft.name}
        onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <input type="search" placeholder={labels.filter} aria-label={labels.filter} value={query}
        onChange={(event) => setQuery(event.target.value)} />
    </div>
    <div className="sg-fields">{section("inputs")}{section("outputs")}{section("parameters")}</div>
    <div className="sg-actions">
      {invalid && <small role="alert">{labels.invalid} · {invalid.name}</small>}
      <button type="button" onClick={onCancel}>{labels.cancel}</button>
      <button type="button" className="sg-primary" disabled={!!invalid}
        onClick={() => onSave({ ...draft, parameters })}>{labels.save}</button>
    </div>
  </>;
}

export function InstancePanel({ graph, group, labels, onAction, onParameter, locked, allowVisit }: Common & {
  allowVisit: boolean;
  locked: boolean;
  onAction: (action: "enter" | "edit" | "reuse" | "break" | "assets" | "detach" | "defaults") => void;
  onParameter: (command: ParameterChange) => void;
}) {
  return <>
    <strong>{group.name}{group.reference && " · " + labels.linked + " v" + group.reference.revision}</strong>
    <ParameterFields graph={graph} group={group} labels={labels} locked={locked}
      allowVisit={allowVisit} onParameter={onParameter}>
      {!!group.reference?.overrides?.length &&
        <button type="button" data-group-action="defaults" onClick={() => onAction("defaults")}>{labels.defaults}</button>}
      <p>{group.reference ? labels.linkedHint : labels.copyHint}</p>
      {(["inputs", "outputs"] as const).map((kind) => group[kind].length > 0 && <fieldset key={kind}>
        <legend>{labels[kind]}</legend>
        {group[kind].map((field) => <div className="sg-port-info" key={portKey(field)}>
          {field.name}<small>{field.node} · {field.port}</small>
        </div>)}
      </fieldset>)}
    </ParameterFields>
    <div className="sg-commands">
      {(["enter", "assets", "reuse", "edit", "break", "detach"] as const).map((action) => {
        if ((action === "break" || action === "edit") && (group.reference || locked)) return null;
        if (action === "detach" && !group.reference) return null;
        return (
        <button type="button" data-group-action={action} key={action}
          onClick={() => onAction(action)}>{action === "reuse" ? labels.insertCopy : labels[action]}</button>);
      })}
    </div>
  </>;
}
