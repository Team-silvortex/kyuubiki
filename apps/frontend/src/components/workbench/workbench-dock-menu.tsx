import { useEffect, useRef, useState } from "react";
import { arrangements, type Arrangement, type DockPreset } from "./workbench-dock-layout";
import { dockLayoutCopy } from "./workbench-dock-copy";

export type DockMenuProps = {
  language: string;
  layout: Arrangement;
  tasks: Record<DockPreset, string>;
  onLayout: (layout: Arrangement) => void;
  onTask: (task: DockPreset) => void;
};

function LayoutIcon({ layout }: { layout: Arrangement }) {
  return <svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16">
    <rect x="1" y="1" width="18" height="14" rx="1" fill="none" stroke="currentColor" />
    {layout !== "end" && <rect x="3" y="3" width={layout === "start" ? 6 : 4} height="10"
      fill={layout === "reverse" ? "currentColor" : "var(--dock-blue)"} />}
    {layout !== "start" && <rect x={layout === "end" ? 11 : 13} y="3" width={layout === "end" ? 6 : 4}
      height="10" fill={layout === "split" ? "currentColor" : "var(--dock-blue)"} />}
  </svg>;
}

export function WorkbenchDockMenu({ language, layout, tasks, onLayout, onTask }: DockMenuProps) {
  const [open, setOpen] = useState(false);
  const [rtl, setRtl] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const copy = dockLayoutCopy(language, rtl);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open]);

  return <div className="dock-picker" ref={container} onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  }}>
    <button className="dock-picker__trigger" type="button" ref={trigger} data-workbench-layout-menu="true"
      aria-label={copy.title} title={copy.title} aria-expanded={open}
      onClick={event => {
        setRtl(getComputedStyle(event.currentTarget).direction === "rtl");
        setOpen(!open);
      }}>
      <LayoutIcon layout={layout} /><span>{copy.title}</span>
      <svg aria-hidden="true" width="10" height="6"><path d="M1 1l4 4 4-4" stroke="currentColor" fill="none"/></svg>
    </button>
    {open && <div className="dock-picker__options" role="group" aria-label={copy.title}>
      <strong>{copy.title}</strong>
      <div>{arrangements.map(item => (
        <button key={item} type="button" data-workbench-arrange={item} aria-pressed={layout === item}
          onClick={() => { dismiss(); onLayout(item); }}>
          <LayoutIcon layout={item} />{copy[item]}
        </button>
      ))}</div>
      <strong>{copy.tasks}</strong>
      <div>{(["model", "study", "result", "store"] as const).map(task => (
        <button key={task} type="button" data-workbench-preset={task}
          onClick={() => { dismiss(); onTask(task); }}>{tasks[task]}</button>
      ))}</div>
    </div>}
  </div>;
}
