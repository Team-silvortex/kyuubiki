import { useMemo, type ReactNode } from "react";
import type { WorkflowGraphDefinition as Graph, WorkflowSubgraph as Group } from "@/lib/api/workflow-types";
import type { Labels } from "./copy";
import { paramKey } from "./model";
import { parameterActions, type ParameterChange } from "./parameter-action";
import { NumberControl } from "./parameter-controls";
import { useParameterVisit } from "./use-parameter-visit";

type Props = {
  graph: Graph; group: Group; labels: Labels;
  allowVisit: boolean; locked: boolean;
  onParameter: (command: ParameterChange) => void;
  onValidity?: (name: string, valid: boolean) => void;
  publicOnly?: boolean; children?: ReactNode;
};

// The editor and the run surface must bind the very same controls and Lese visit.
export function ParameterFields({ graph, group, labels, allowVisit, locked, onParameter, onValidity, publicOnly, children }: Props) {
  const actions = useMemo(() => parameterActions(graph, group), [graph, group]);
  const { root, notice, bind } = useParameterVisit(graph, group, actions, allowVisit && !locked, onParameter);
  return <div className="sg-fields sg-instance-fields" key={group.id} ref={root}>
    {group.parameters.length > 0 && <fieldset disabled={locked}>
      <legend>{labels.parameters}</legend>
      {group.parameters.map((field, index) => {
        const value = actions.read(field.name);
        const fieldRef = bind(field.name);
        const commit = (next: typeof value) => onParameter(actions.change(field.name, next));
        return <label className="sg-param" key={paramKey(field)} data-sg-parameter={index}
          title={publicOnly ? undefined : field.node + " · " + field.path.join(".")}>
          <span><bdi>{field.name}{field.numeric?.unit && <> · <bdi dir="ltr">{field.numeric.unit}</bdi></>}</bdi>
            {group.reference?.overrides?.includes(field.name) && <small> · {labels.localValue}</small>}</span>
          {typeof value === "boolean"
            ? <input ref={fieldRef} type="checkbox" aria-label={field.name} checked={value}
                onChange={(event) => commit(event.target.checked)} />
            : typeof value === "number"
            ? <NumberControl inputRef={fieldRef} key={value} name={field.name} value={value} numeric={field.numeric}
                onValidity={onValidity && (ok => onValidity(field.name, ok))}
                onChange={commit} />
            : <input ref={fieldRef} type="text" key={value} aria-label={field.name} dir="auto" defaultValue={value}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur(); }
                }}
                onBlur={({ currentTarget: input }) => {
                  if (input.value !== value) commit(input.value);
                }} />}
          {notice?.name === field.name && <span role="status" data-sg-lese={notice.phase}>
            <bdi>Lese</bdi> · {notice.phase === "preview" ? labels.preview : labels.draft}
            {" "}<bdi dir="ltr">{JSON.stringify(notice.before)} → {JSON.stringify(notice.after)} {field.numeric?.unit}</bdi>
          </span>}
        </label>;
      })}
    </fieldset>}
    {children}
  </div>;
}
