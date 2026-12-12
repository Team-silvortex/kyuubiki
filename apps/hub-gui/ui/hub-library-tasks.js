export function bindLibraryTasks(menu, onChange) {
  const entries = new Map(Array.from(menu.querySelectorAll("button[aria-controls]"), button => {
    const panel = document.getElementById(button.getAttribute("aria-controls"));
    return [panel.id.slice("library-task-".length), { button, panel }];
  }));
  function open(task) {
    if (!entries.has(task)) throw new Error("Unknown library task");
    if (!entries.get(task).panel.hidden) return;
    onChange();
    for (const [id, { button, panel }] of entries) {
      const active = id === task;
      panel.hidden = !active;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("hub-panel-tab--active", active);
    }
  }
  for (const [task, { button }] of entries) button.addEventListener("click", () => open(task));
  return {
    list: () => [...entries.keys()],
    current: () => [...entries].find(([, { panel }]) => !panel.hidden)?.[0],
    open,
  };
}
