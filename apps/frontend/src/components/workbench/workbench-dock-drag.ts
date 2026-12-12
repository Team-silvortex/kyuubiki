import { dropDock, isGrouped, type Arrangement, type Dock, type DockState, type DropTarget } from "./workbench-dock-layout";

// Only pointer gestures on our own headers participate. No global HTML drop/payload handler.
export function installDockDrag(root: HTMLElement, layout: Arrangement, commit: (state: DockState) => void) {
  let drag: {
    node: HTMLElement; dock: Dock; pointer: number; x: number; y: number;
    body: DOMRect; other?: DOMRect; rtl: boolean; active: boolean;
  } | null = null;
  let suppressClick = false;
  const edge = 54;

  function down(event: PointerEvent) {
    if (drag || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    suppressClick = false;
    const node = event.target.closest<HTMLElement>("[data-workbench-dock-grip]");
    const dock = node?.dataset.workbenchDockGrip;
    if (!node || (dock !== "sidebar" && dock !== "inspector")) return;
    const other = root.querySelector(dock === "sidebar" ? ".workbench-shell__inspector" : ".workbench-shell__sidebar");
    const bounds = root.getBoundingClientRect();
    const top = root.querySelector(".workbench-shell__rail")!.getBoundingClientRect().bottom;
    const body = new DOMRect(bounds.left, top, bounds.width, bounds.bottom - top);
    node.setPointerCapture(event.pointerId);
    drag = {
      node, dock, pointer: event.pointerId, x: event.clientX, y: event.clientY, body,
      other: isGrouped(layout) ? undefined : other?.getBoundingClientRect(),
      rtl: getComputedStyle(root).direction === "rtl", active: false,
    };
  }

  function move(event: PointerEvent): DropTarget | undefined {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { clientX: x, clientY: y } = event;
    if (!drag.active && Math.hypot(x - drag.x, y - drag.y) < 6) return;
    if (!drag.active) {
      drag.active = true;
      root.dataset.dockDragging = drag.dock;
      root.style.setProperty("--dock-edge", edge + "px");
    }
    const { body, other, rtl } = drag;
    let target: DropTarget | undefined;
    if (x >= body.left && x <= body.right && y >= body.top && y <= body.bottom) {
      if (x <= body.left + edge) target = rtl ? "end" : "start";
      else if (x >= body.right - edge) target = rtl ? "start" : "end";
      else if (other?.width && x >= other.left && x <= other.right && y >= other.top && y <= other.bottom) target = "join";
    }
    if (root.dataset.dockTarget !== target) {
      if (target) root.dataset.dockTarget = target;
      else delete root.dataset.dockTarget;
    }
    return target;
  }

  function cancel() {
    if (!drag) return;
    const { node, pointer, active } = drag;
    drag = null;
    if (active) {
      suppressClick = true;
      delete root.dataset.dockDragging;
      delete root.dataset.dockTarget;
      root.style.removeProperty("--dock-edge");
    }
    if (node.hasPointerCapture(pointer)) node.releasePointerCapture(pointer);
  }

  function up(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const target = move(event);
    const dock = drag.dock;
    cancel();
    if (target) commit(dropDock(layout, dock, target));
  }
  function lost(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) cancel();
  }
  function click(event: MouseEvent) {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.stopPropagation();
    event.preventDefault();
  }
  function key(event: KeyboardEvent) {
    if (drag && event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      cancel();
    }
  }
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", lost);
  root.addEventListener("lostpointercapture", lost);
  root.addEventListener("click", click, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
  window.addEventListener("resize", cancel);
  return () => {
    cancel();
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", up);
    root.removeEventListener("pointercancel", lost);
    root.removeEventListener("lostpointercapture", lost);
    root.removeEventListener("click", click, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
  };
}
