type Action = "services" | "workbench";
type Pending = { key: string; action: Action };
type Row = { refresh: () => void; note: (message: string) => void };

// The native handoff outlives a row redraw, but never belongs to another Hub window.
const lists = new WeakMap<HTMLElement, LibraryHandoffView>();

class LibraryHandoffView {
  revision = 0;
  pending: Pending | null = null;
  rows = new Map<string, Row>();

  redraw(visible: string[]) {
    this.rows.clear();
    if (this.pending && !visible.includes(this.pending.key)) this.revision++;
  }

  async run(key: string, action: Action, contextCurrent: () => boolean,
    perform: (isCurrent: () => boolean) => Promise<void>) {
    if (this.pending) return;
    const request = ++this.revision;
    this.pending = { key, action };
    try {
      this.refresh();
      await perform(() => this.revision === request && this.rows.has(key) && contextCurrent());
    } finally {
      this.pending = null;
      this.refresh();
    }
  }

  private refresh() {
    for (const row of this.rows.values()) row.refresh();
  }
}

export function libraryHandoffView(list: HTMLElement) {
  let view = lists.get(list);
  if (!view) { view = new LibraryHandoffView(); lists.set(list, view); }
  return view;
}
