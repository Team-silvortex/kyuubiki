import type { WorkflowGraphDefinition as Graph } from "@/lib/api/workflow-types";
import type { Labels } from "./copy";
import { root } from "./definition";
import { directions, parameterValue } from "./model";
import { modes, portChoices, portType, type MigrationRules, type ParameterMode } from "./migration-rules";

export function MappingForm({ base, next, rules, labels, onChange }: {
  base: Graph; next: Graph; rules: MigrationRules; labels: Labels; onChange: (rules: MigrationRules) => void;
}) {
  const source = root(base), target = root(next);
  const assigned = new Set([...rules.parameters.values()].map((rule) => rule.target));
  const defaults = target.parameters.filter((field) => !assigned.has(field.name));
  return <div className="sg-rule-fields">
    <p>{labels.mapHint}</p>
    {directions.map((direction) => {
      const mapped = new Set(rules[direction].values());
      const missing = target[direction].filter((port) => !mapped.has(port.name));
      return !!(source[direction].length || missing.length) && <fieldset key={direction}>
        <legend>{labels[direction]}</legend>
        {source[direction].map((port) => {
          const options = portChoices(base, next, direction, port);
          const contract = portType(base, direction, port)!;
          return <label key={port.name} className="sg-rule">
            <span>{port.name}<small>{contract.artifact_type}{contract.dataset_value && " · " + contract.dataset_value}</small></span>
            <span aria-hidden="true">→</span>
            <select data-map-port={direction} value={rules[direction].get(port.name)} onChange={(e) =>
              onChange({ ...rules, [direction]: new Map(rules[direction]).set(port.name, e.target.value) })}>
              <option value="">{labels.mapSelect}</option>
              {options.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
            {!options.length && <small className="sg-warning">{labels.mapNoPort}</small>}
          </label>;
        })}
        {direction === "inputs" && !!missing.length && <p className="sg-warning">
          {labels.mapInput} {missing.map((p) => p.name).join(", ")}
        </p>}
      </fieldset>;
    })}
    {!!(source.parameters.length || defaults.length) && <fieldset>
      <legend>{labels.parameters}</legend>
      {source.parameters.map((field) => {
        const name = field.name, value = parameterValue(base, field);
        const rule = rules.parameters.get(name)!;
        const binding = target.parameters.find((p) => p.name === rule.target);
        const allowed = binding ? modes(value, parameterValue(next, binding), field.numeric?.unit, binding.numeric?.unit) : [];
        const update = (patch: Partial<typeof rule>) => onChange({
          ...rules, parameters: new Map(rules.parameters).set(name, { ...rule, ...patch }),
        });
        return <div className="sg-rule" key={name}>
          <span>{name}<small>{typeof value} · {JSON.stringify(value)} {field.numeric?.unit}</small></span>
          <span aria-hidden="true">→</span>
          <select data-map-field={name} aria-label={name} value={rule.target} onChange={(e) =>
            update({ target: e.target.value, mode: "inherit" })}>
            <option value="">{labels.mapSelect}</option>
            {target.parameters.map((p) => <option key={p.name} value={p.name}>
              {p.name} · {typeof parameterValue(next, p)} {p.numeric?.unit}
            </option>)}
          </select>
          <div className="sg-rule-actions">
            <select data-map-mode={name} aria-label={labels.mapRules + " · " + name}
              value={rule.mode === "retire" || allowed.includes(rule.mode) ? rule.mode : ""}
              onChange={(event) => {
                const mode = event.target.value as ParameterMode;
                update({ mode, ...(mode === "retire" && { target: "" }) });
              }}>
              <option value="" disabled>{labels.mapRules}</option>
              {allowed.map((mode) => <option key={mode} value={mode}>{labels[mode]}</option>)}
              <option value="retire">{labels.retire}</option>
            </select>
            {rule.mode === "scale" && <input type="text" inputMode="decimal" aria-label={labels.factor + " · " + name}
              placeholder={labels.factor} value={rule.factor ?? ""} onChange={(e) => update({ factor: e.target.value })} />}
          </div>
        </div>;
      })}
      {!!defaults.length && <p>{labels.mapNew}: {defaults.map((field) =>
        field.name + " = " + JSON.stringify(parameterValue(next, field))).join(", ")}</p>}
      <p>{labels.mapValues}</p>
    </fieldset>}
  </div>;
}
