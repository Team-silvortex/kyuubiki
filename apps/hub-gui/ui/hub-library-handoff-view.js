// The native handoff outlives a row redraw, but never belongs to another Hub window.
const lists = new WeakMap();
class LibraryHandoffView {
    revision = 0;
    pending = null;
    rows = new Map();
    redraw(visible) {
        this.rows.clear();
        if (this.pending && !visible.includes(this.pending.key))
            this.revision++;
    }
    async run(key, action, contextCurrent, perform) {
        if (this.pending)
            return;
        const request = ++this.revision;
        this.pending = { key, action };
        try {
            this.refresh();
            await perform(() => this.revision === request && this.rows.has(key) && contextCurrent());
        }
        finally {
            this.pending = null;
            this.refresh();
        }
    }
    refresh() {
        for (const row of this.rows.values())
            row.refresh();
    }
}
export function libraryHandoffView(list) {
    let view = lists.get(list);
    if (!view) {
        view = new LibraryHandoffView();
        lists.set(list, view);
    }
    return view;
}
