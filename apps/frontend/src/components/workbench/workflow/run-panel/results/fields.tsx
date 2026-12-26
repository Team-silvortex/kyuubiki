import { useId, useMemo } from "react";
import { rowOptions } from "./curve";
import { removePoint } from "./quantities";
import type { WorkflowResultItem as Item } from "@/lib/api/workflow-types";
import { displayUnits, knownSource, nativeUnit, resultLimits, sourceUnits } from "@/lib/workbench/workflow-result-panel";
import { hasSolidView, resultHints, sourceChoices } from "@/lib/workbench/workflow-result-fields";
import { choicesFor, type Options } from "./bindings";
import type { Labels } from "../../subgraph/copy";

export const kindLabel = { metric: "viewMetric", bars: "viewBars", line: "viewLine", xy: "viewXY", solid3d: "viewSolid" } as const;


type Props = Options & { item: Item; labels: Labels; payload?: unknown; update(item: Item): void };

export function ItemFields({ ports, paths, item, labels, payload, update }: Props) {
  const list = useId(), rowsList = useId();
  const type = ports.get(item.output);
  const rows = useMemo(() => item.kind === "xy" ?
    (payload === undefined ? resultHints(type)?.rows : rowOptions(payload)) : null, [payload, type, item.kind]);
  const source = nativeUnit(item);
  const options = item.kind === "xy" ? rows?.get(item.path) ?? [] : paths.get(item.output) ?? [];
  const known = choicesFor(item, type);
  function pathField(path: string, onChange: (value: string) => void, suffix = "", choices = list) {
    return <label><span>{labels.gatePath}{suffix}</span>
      <input dir="ltr" value={path} list={choices} placeholder="/…" spellCheck={false} maxLength={256}
        data-wr-pointer="" onChange={event => onChange(event.currentTarget.value)} />
    </label>;
  }
  return <div className="wr-setup">
    <label><span>{labels.name}</span>
      <input dir="auto" type="text" data-wr-title="" value={item.title} maxLength={80}
        onChange={event => update({ ...item, title: event.currentTarget.value })} />
    </label>
    <label><span>{labels.gateMetric}</span>
      <select dir="ltr" value={item.output} data-wr-port="" onChange={event => update({ ...item, output: event.currentTarget.value })}>
        {!ports.has(item.output) && <option disabled value={item.output}>{item.output} · ?</option>}
        {Array.from(ports, ([id, type]) =>
          <option key={id} value={id} disabled={item.kind === "solid3d" && !hasSolidView(type)}>{id}</option>)}
      </select>
    </label>
    <datalist id={list}>{options.map(path => <option key={path} value={path} />)}</datalist>
    {item.kind === "xy" ? <>
      <label><span>{labels.gatePath}</span>
        <input dir="ltr" data-wr-rows="" value={item.path} list={rowsList} maxLength={256}
          onChange={event => update({ ...item, path: event.currentTarget.value })} />
        <datalist id={rowsList}>{Array.from(rows?.keys() ?? [], path => <option key={path} value={path} />)}</datalist>
      </label>
      <small>{labels.viewAscending}</small>
      <label><span>X · {labels.name}</span>
        <input dir="auto" data-wr-x-name="" value={item.x_title} maxLength={80}
          onChange={event => update({ ...item, x_title: event.currentTarget.value })} />
      </label>
      {pathField(item.x_path, x_path => update({ ...item, x_path }), " · X")}
      <div className="wr-units">
        <label><span>X · {labels.viewSource}</span>
          <select dir="ltr" data-wr-x-source="" value={item.x_source_unit} disabled={known.x?.length === 1} onChange={({ currentTarget: s }) =>
            update({ ...item, x_source_unit: s.value, x_unit: s.value })}>
            {!item.x_source_unit && <option value="" disabled>…</option>}
            {(known.x ?? sourceUnits).map(u => <option key={u}>{u}</option>)}
          </select>
        </label>
        <label><span>X · {labels.viewUnit}</span>
          <select dir="ltr" data-wr-x-unit="" value={item.x_unit} disabled={!item.x_source_unit}
            onChange={event => update({ ...item, x_unit: event.currentTarget.value })}>
            {displayUnits(item.x_source_unit).map(u => <option key={u}>{u}</option>)}
          </select>
        </label>
      </div>
      {pathField(item.y_path, y_path => update({ ...item, y_path }), " · Y")}
    </> : item.kind === "solid3d" ? <>
      <label><span>{labels.viewSolid}</span>
        <select data-wr-solid-field="" value={item.field} onChange={event => {
          const field = event.currentTarget.value as typeof item.field;
          update({ ...item, field, unit: field === "displacement" ? "m" : "Pa" });
        }}>
          <option value="displacement">{labels.viewMotion}</option>
          <option value="von_mises_stress">{labels.viewStress}</option>
        </select>
      </label>
      <label><span>{labels.viewScale} ×</span>
        <input type="number" min={0} max={resultLimits.scale} step="any" dir="ltr" data-wr-scale=""
          value={Number.isFinite(item.deformation_scale) ? item.deformation_scale : ""}
          onChange={event => update({ ...item, deformation_scale: event.currentTarget.valueAsNumber })} />
      </label>
    </> : item.kind === "metric" ? pathField(item.path, path => update({ ...item, path })) : <div className="wr-toggle">
      {(["bars", "line"] as const).map(kind => <button type="button" key={kind} data-wr-kind={kind}
        aria-pressed={item.kind === kind} onClick={() => update({ ...item, kind })}>{labels[kindLabel[kind]]}</button>)}
    </div>}
    <div className="wr-units">
      <label><span>{item.kind === "xy" && "Y · "}{labels.viewSource}</span>
        <select dir="ltr" data-wr-source="" value={source} disabled={known.y !== undefined && known.y.length <= 1}
          onChange={event => {
            const unit = event.currentTarget.value;
            if (item.kind !== "solid3d") update({ ...item, source_unit: unit, unit });
          }}>
          {!source && <option value="" disabled>…</option>}
          {(known.y ?? sourceUnits).map(unit => <option key={unit}>{unit}</option>)}
        </select>
      </label>
      <label><span>{item.kind === "xy" && "Y · "}{labels.viewUnit}</span>
        <select dir="ltr" data-wr-unit="" value={item.unit} disabled={!source}
          onChange={event => update({ ...item, unit: event.currentTarget.value })}>
          {displayUnits(source).map(unit => <option key={unit}>{unit}</option>)}
        </select>
      </label>
    </div>
    {(item.kind === "bars" || item.kind === "line") && <>
      {item.points.map((point, i) => {
        const replace = (next: typeof point) => update({ ...item, points: item.points.map((p, j) => j === i ? next : p) });
        const units = point.output ? sourceChoices(ports.get(point.output), point.path) : undefined;
        const choices = point.output ? list + "-" + i : list;
        const bind = (output: string, path: string) => replace(output ? {
          path, label: point.label, output, source_unit: knownSource(ports.get(output), path) ?? "",
        } : { label: point.label, path });
        return <div className="wr-bind-sample" key={i}>
          {i > 0 && (ports.size > 1 || point.output) && <div className="wr-bind">
            <label><span>{labels.gateMetric} {i + 1}</span>
              <select dir="ltr" data-wr-point-port={i} value={point.output ?? ""}
                onChange={event => bind(event.currentTarget.value, point.path)}>
                <option value="">↳ {item.output}</option>
                {point.output && !ports.has(point.output) && <option disabled value={point.output}>{point.output} · ?</option>}
                {Array.from(ports.keys(), port => (port !== item.output || point.output === port) &&
                  <option key={port} value={port}>{port}</option>)}
              </select>
            </label>
            {point.output && <>
              <label><span>{labels.viewSource} {i + 1}</span>
                <select dir="ltr" data-wr-point-source={i} disabled={units?.length === 1} value={point.source_unit ?? ""}
                  onChange={event => replace({ ...point, source_unit: event.currentTarget.value })}>
                  {!point.source_unit && <option value="" disabled>…</option>}
                  {(units ?? (source ? displayUnits(source) : sourceUnits)).map(u => <option key={u}>{u}</option>)}
                </select>
              </label>
              <datalist id={choices}>{paths.get(point.output)?.map(path => <option key={path} value={path} />)}</datalist>
            </>}
          </div>}
          <div className="wr-point">
            <label><span>{labels.name} {i + 1}</span>
              <input dir="auto" type="text" maxLength={48} value={point.label}
                onChange={event => replace({ ...point, label: event.currentTarget.value })} />
            </label>
            {pathField(point.path, path => bind(point.output ?? "", path), " " + (i + 1), choices)}
            <button type="button" disabled={item.points.length <= 2} aria-label={labels.viewRemove + " " + (i + 1)}
              onClick={() => update(removePoint(item, i))}>×</button>
          </div>
        </div>;
      })}
      <button type="button" data-wr-point="" disabled={item.points.length >= resultLimits.points}
        onClick={() => update({ ...item, points: item.points.concat({ path: "", label: String(item.points.length + 1) }) })}>
        + {labels.trialField}
      </button>
    </>}
  </div>;
}
