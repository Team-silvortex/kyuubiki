"use client";

import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { VirtualList } from "@/components/ui/virtual-list";
import { compactStudyNumber } from "@/lib/workbench/helpers";
import { extendSelection, filterObjects, type HierarchyRow, type ObjectKind } from "./hierarchy-selection";
import { useFrameCommand, useModelInspection } from "./workbench-model-inspection";
import styles from "./workbench-hierarchy.module.css";
import { HierarchySets } from "./workbench-selection-sets";
import { HierarchyCases } from "./workbench-load-cases";

export function NodeValue({ axis, value }: { axis: string; value: number }) {
  return <span data-node-value={axis} title={String(value)}>{compactStudyNumber(value)}</span>;
}

type Group<T extends HierarchyRow> = {
  label: string;
  rows: T[];
  onPick: (index: number) => void;
  columns: ReactNode;
  render: (row: T) => ReactNode;
  rowClass?: (row: T) => string;
  toolbar?: ReactNode;
  layout?: string;
  order?: string;
};

export function WorkbenchHierarchy<N extends HierarchyRow, E extends HierarchyRow>({ title, hint, nodes, members }: {
  title: string;
  hint: string;
  nodes: Group<N>;
  members: Group<E>;
}) {
  const { copy, target, choose, frame } = useModelInspection();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState({ node: false, member: false });
  const anchor = useRef<{ kind: ObjectKind; index: number } | null>(null);
  const term = query.trim().toLowerCase();
  const nodeRows = filterObjects(nodes.rows, term);
  const memberRows = filterObjects(members.rows, term);
  const selected = new Set(target?.indices);

  function locate(kind: ObjectKind, index: number) {
    anchor.current = { kind, index };
    choose(kind, [index]);
    frame({ kind, indices: [index] });
  }

  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
    if (event.key !== "Enter" || !term) return;
    event.preventDefault();
    // Prefer a complete ID, even when a substring is earlier in the other group.
    const node = nodeRows.find(row => row.id.toLowerCase() === term);
    const member = memberRows.find(row => row.id.toLowerCase() === term);
    if (node) locate("node", node.index);
    else if (member) locate("member", member.index);
    else if (nodeRows.length) locate("node", nodeRows[0].index);
    else if (memberRows.length) locate("member", memberRows[0].index);
  }

  function group<T extends HierarchyRow>(kind: ObjectKind, spec: Group<T>, rows: T[]) {
    const open = term ? rows.length > 0 : !collapsed[kind];
    const current = target?.kind === kind ? target.indices : [];
    const last = current.at(-1);
    const active = last == null ? -1 : rows[last]?.index === last ? last : rows.findIndex(row => row.index === last);

    function pick(event: MouseEvent | KeyboardEvent, index: number) {
      const toggle = event.metaKey || event.ctrlKey;
      const start = anchor.current?.kind === kind && selected.has(anchor.current.index) && current.length
        ? anchor.current.index : current[0] ?? null;
      if (!event.shiftKey || start === null) anchor.current = { kind, index };
      if (event.shiftKey || toggle) {
        choose(kind, extendSelection(rows, start, index, current, event.shiftKey, toggle));
      } else if (term || event.type === "keydown") {
        locate(kind, index);
      } else {
        spec.onPick(index);
      }
    }

    function rowKey(event: KeyboardEvent<HTMLButtonElement>, position: number) {
      if (event.key === "Enter") {
        event.preventDefault();
        locate(kind, rows[position].index);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = rows[position + step];
      if (!next) return;
      const row = event.currentTarget.parentElement;
      const sibling = step === 1 ? row?.nextElementSibling : row?.previousElementSibling;
      sibling?.querySelector("button")?.focus();
      pick(event, next.index);
    }

    return <div className={styles.group} data-hierarchy-group={kind}>
      <button type="button" className={styles.heading} aria-expanded={open}
        disabled={!!term} onClick={() => setCollapsed({ ...collapsed, [kind]: open })}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        <strong>{spec.label}</strong>
        <span>{term ? rows.length + "/" : ""}{spec.rows.length}</span>
      </button>
      {open && <div className={"table-like " + (spec.layout ?? "")}>
        {spec.toolbar}
        <div className="table-like__head">{spec.columns}</div>
        <VirtualList key={term + ":" + (spec.order ?? "")} className="table-like__body"
          items={rows} itemHeight={40} maxHeight={200} revealIndex={active}
          itemKey={row => String(row.index)}
          renderItem={(row, position) => {
            const pressed = target?.kind === kind && selected.has(row.index);
            return <button type="button" title={row.id} aria-pressed={pressed}
              data-model-tree-node={kind === "node" ? row.index : undefined}
              data-model-tree-member={kind === "member" ? row.index : undefined}
              className={["table-like__row", pressed && "table-like__row--active", spec.rowClass?.(row)].filter(Boolean).join(" ")}
              onKeyDown={event => rowKey(event, position)} onClick={event => pick(event, row.index)}>
              {spec.render(row)}
            </button>;
          }}
        />
      </div>}
    </div>;
  }

  return <section className={styles.tree} data-model-hierarchy="" aria-label={title}>
    <div className={styles.caption}>
      <strong title={hint}>{title}</strong>
      <span title={"Shift · " + copy.range}>Shift · {copy.range}</span>
      <button type="button" title={copy.clear} aria-label={copy.clear} data-hierarchy-clear=""
        disabled={!target} onClick={() => { anchor.current = null; choose("node", []); }}>×</button>
    </div>
    <input type="search" data-hierarchy-search="" spellCheck={false} autoComplete="off"
      aria-label={copy.search + " · " + title} placeholder={copy.search + " · ID / #"}
      value={query} onChange={event => setQuery(event.target.value)} onKeyDown={searchKey} />
    <HierarchySets labels={{ node: nodes.label, member: members.label }} reveal={next => {
      setQuery("");
      setCollapsed({ ...collapsed, [next.kind]: false });
      anchor.current = { kind: next.kind, index: next.indices[0] };
      frame(next);
    }} />
    <HierarchyCases />
    {group("node", nodes, nodeRows)}
    {group("member", members, memberRows)}
    {term && !nodeRows.length && !memberRows.length && <p role="status">{copy.noMatches}</p>}
  </section>;
}

export function HierarchyFocusActions() {
  const { frame, target, copy } = useModelInspection();
  const command = useFrameCommand();
  if (!target && !command?.target) return null;
  return <div className={styles.focus}>
    <button type="button" data-hierarchy-frame="" disabled={!target} title={copy.frame}
      onClick={() => frame(target)}>
      <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
        <path d="M2 6V2H6 M10 2H14V6 M14 10V14H10 M6 14H2V10"/><circle cx="8" cy="8" r="2.5"/>
      </svg>
      {copy.frame}
    </button>
    <button type="button" data-hierarchy-fit="" title={copy.fit} aria-label={copy.fit} onClick={() => frame(null)}>
      <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
        <rect x="1.5" y="3" width="13" height="10" rx="1"/><path d="M5 8H11M8 5V11"/>
      </svg>
    </button>
  </div>;
}
