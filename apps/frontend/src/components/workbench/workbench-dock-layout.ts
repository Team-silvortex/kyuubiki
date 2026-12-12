export const DOCK_LAYOUT_KEY = "kyuubiki.workbench.dockArrangement.v1";
export const arrangements = ["split", "reverse", "start", "end"] as const;
export type Arrangement = typeof arrangements[number];
export type Dock = "sidebar" | "inspector";
export type DockPreset = "model" | "study" | "result" | "store";
export type DockState = { layout: Arrangement; sidebar: boolean; inspector: boolean };
export type DropTarget = "start" | "end" | "join";
export const isGrouped = (layout: Arrangement) => layout === "start" || layout === "end";

export function readArrangement(value: string | null): Arrangement {
  return arrangements.find(item => item === value) ?? "split";
}

export function arrange(layout: Arrangement, active: Dock = "sidebar"): DockState {
  return { layout, sidebar: !isGrouped(layout) || active === "sidebar",
    inspector: !isGrouped(layout) || active === "inspector" };
}

export function reveal(state: DockState, dock: Dock): DockState {
  if (state[dock]) return state;
  return isGrouped(state.layout) ? arrange(state.layout, dock) : { ...state, [dock]: true };
}

export function presetState(preset: DockPreset): DockState {
  switch (preset) {
    case "model": return arrange("split");
    case "study": return arrange("start");
    case "result": return arrange("end", "inspector");
    case "store": return arrange("end", "sidebar");
  }
}

export function dockAtStart(layout: Arrangement, dock: Dock) {
  return isGrouped(layout) ? layout === "start" : (layout === "split") === (dock === "sidebar");
}

// Dropping on a panel groups the two built-in surfaces; dropping on an edge splits them.
export function dropDock(layout: Arrangement, dock: Dock, target: DropTarget): DockState {
  if (target === "join") {
    const other = dock === "sidebar" ? "inspector" : "sidebar";
    return arrange(dockAtStart(layout, other) ? "start" : "end", dock);
  }
  return arrange((target === "start") === (dock === "sidebar") ? "split" : "reverse");
}
