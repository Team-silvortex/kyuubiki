import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { WorkflowGraphDefinition as Graph, WorkflowSubgraph as Group } from "@/lib/api/workflow-types";
import { mountWorkflowInspector } from "@/lib/scripting/workflow-parameter-port";
import { openParameterVisit, type ParameterField } from "@/lib/scripting/leselang-workflow-parameters";
import { parseParameterNumber, type Scalar } from "./model";
import type { ParameterActions, ParameterChange } from "./parameter-action";

type Feedback = { name: string; phase: "preview" | "draft"; before: Scalar; after: Scalar };
type Readback = { instance: string; graph: Graph; read(name: string): Scalar };
const encoder = new TextEncoder();
const shortText = (s: string) => !/[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(s) && encoder.encode(s).length <= 512;

export function useParameterVisit(graph: Graph, group: Group, actions: ParameterActions,
  enabled: boolean, onParameter: (command: ParameterChange) => void) {
  const root = useRef<HTMLDivElement>(null);
  const controls = useRef(new Map<string, HTMLInputElement>());
  const bind = (name: string) => (field: HTMLInputElement | null) => {
    if (field) controls.current.set(name, field);
    else controls.current.delete(name);
  };
  const mounted = useRef<Readback | null>(null);
  const apply = useRef(onParameter);
  useLayoutEffect(() => { apply.current = onParameter; });
  const [notice, show] = useState<Feedback | null>(null);

  useLayoutEffect(() => {
    // A sibling, undo, or return from a locked view can display the same
    // field names and values. None of them owns the previous visit's badge.
    show(null);
    const element = root.current;
    const dialog = element?.closest("dialog");
    if (!enabled || !element || !dialog || !group.parameters.length) return;
    const available = () => dialog.open && element.isConnected && !element.matches(":focus-within")
      && !!element.getClientRects().length;
    const fields: ParameterField[] = [];
    group.parameters.forEach(field => {
      const value = actions.read(field.name);
      if (!shortText(field.name) || (typeof value === "string" && !shortText(value))) return;
      fields.push({ name: field.name, type: typeof value as ParameterField["type"],
        ...(field.numeric && { numeric: field.numeric }) });
    });
    if (!fields.length) return;

    function read(name: string) {
      const expected = actions.read(name);
      const input = controls.current.get(name);
      if (!input || !element?.contains(input) || input.matches(":disabled") || !input.validity.valid || !input.getClientRects().length)
        throw Error("parameter:unavailable");
      const visible = input.type === "checkbox" ? input.checked
        : input.type === "number" ? parseParameterNumber(input.value) : input.value;
      if (visible !== expected) throw Error("parameter:uncommitted");
      return expected;
    }
    const view = { graph, instance: group.id, read };
    mounted.current = view;
    let stop: (() => void) | undefined;
    const detach = mountWorkflowInspector(window, {
      workflow: graph.id, instance: group.id, label: group.name, fields, available,
      open(field, access, lease) {
        const { name } = field;
        const before = read(name);
        stop = lease.stop;
        return openParameterVisit(field, access, {
          instance: group.id, read: () => read(name),
          parse: text => field.type === "string" && !shortText(text)
            ? { reason: "invalid_string" } : actions.parse(name, text),
          preview(after) {
            if (mounted.current !== view) return;
            show(after === undefined ? null : { name, before, after, phase: "preview" });
          },
          apply(after) {
            // Use the same editor action and undo history as a manual edit.
            // A proposal isn't evidence. Read back both the new graph and its rendered input.
            const command = actions.change(name, after);
            flushSync(() => apply.current(command));
            const fresh = mounted.current;
            if (!fresh || fresh.instance !== group.id || fresh.graph === graph || fresh.graph.id !== graph.id)
              throw Error("parameter:unconfirmed_check_draft");
            const actual = fresh.read(name);
            if (actual === after) show({ name, before, after, phase: "draft" });
            return actual;
          },
        }, lease);
      },
    });
    return () => {
      mounted.current = null;
      detach();
      stop?.();
    };
  }, [graph, group, actions, enabled]);

  useLayoutEffect(() => {
    if (notice) {
      root.current?.querySelector("[data-sg-lese]")?.scrollIntoView({ block: "nearest" });
    }
  }, [notice]);
  return { root, notice, bind };
}
