// true confirms the host saved the file. A download request alone cannot
// tell us whether the browser or the user ultimately kept the file.
export type WorkbenchSaveReply = boolean | "download-requested";
export type WorkbenchSaveNotice = "saved" | "cancelled" | "download-requested";

export function saveNotice(reply: WorkbenchSaveReply): WorkbenchSaveNotice {
  if (reply === true) return "saved";
  if (reply === false) return "cancelled";
  if (reply === "download-requested") return reply;
  throw Error("workbench:invalid_save_reply");
}

// No File, URL or filesystem path crosses the host boundary. A missing
// operation is unsupported, and a null/false reply means the user cancelled.
export type WorkbenchDocuments = {
  save?(filename: string, contents: string, signal: AbortSignal): WorkbenchSaveReply | Promise<WorkbenchSaveReply>;
  choose?(signal: AbortSignal): Promise<{ size: number; text(): Promise<string> } | null>;
};

export function slugifyWorkflowAssetName(value: string): string {
  const words = value.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu);
  return words?.join("-") || "workflow";
}

export type WorkflowDocumentData = object | string | (() => Promise<object>);

// The host may still be writing after its editor has changed or unmounted.
// Keep that reservation with the document port, never with the draft's UI.
function createWriteScope() {
  let pending: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  function publish(next: Set<string>) {
    pending = next;
    listeners.forEach(notify => notify());
  }
  return {
    snapshot: () => pending,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    reserve(name: string) {
      if (pending.has(name)) return;
      publish(new Set(pending).add(name));
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const next = new Set(pending);
        next.delete(name);
        publish(next);
      };
    },
  };
}

const writesByPort = new WeakMap<WorkbenchDocuments, ReturnType<typeof createWriteScope>>();

export function workflowDocumentWrites(port: WorkbenchDocuments) {
  let scope = writesByPort.get(port);
  if (!scope) {
    scope = createWriteScope();
    writesByPort.set(port, scope);
  }
  return scope;
}

// Before handoff preparation can be cancelled. Afterwards only a host reply
// can release this name, even if its original view has already closed.
export async function saveWorkbenchFile(
  documents: WorkbenchDocuments, name: string, signal: AbortSignal, prepare: () => string | Promise<string>,
  checkOwner?: () => void,
): Promise<WorkbenchSaveNotice | undefined> {
  if (signal.aborted || !documents.save) return;
  const release = workflowDocumentWrites(documents).reserve(name);
  if (!release) return;
  signal.addEventListener("abort", release, { once: true });
  try {
    if (signal.aborted) return;
    const data = prepare();
    const contents = typeof data === "string" ? data : await data;
    signal.removeEventListener("abort", release);
    if (signal.aborted) return;
    checkOwner?.();
    const reply = await documents.save(name, contents, signal);
    if (!signal.aborted) return saveNotice(reply);
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}

// A native picker may finish after the owner has changed. Bind both reading
// and async export preparation to the original action, not the next screen.
export function createWorkflowDocuments(
  documents: WorkbenchDocuments, report: (message: string | null) => void,
  noticeText?: (notice: WorkbenchSaveNotice) => string,
) {
  let active: AbortController | undefined;
  const writes = workflowDocumentWrites(documents);
  let closed = false;

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (closed) return;
    active?.abort();
    const owner = new AbortController();
    active = owner;
    try {
      await action(owner.signal);
    } catch (error) {
      if (!owner.signal.aborted) report(error instanceof Error ? error.message : String(error));
    } finally {
      if (active === owner) active = undefined;
    }
  }

  function importJson(consume: (value: unknown) => void) {
    return run(async signal => {
      const source = await documents.choose?.(signal);
      if (!source || signal.aborted) return;
      const contents = await source.text();
      if (!signal.aborted) consume(JSON.parse(contents));
    });
  }

  function save(name: string, data: WorkflowDocumentData, message: string | null = null) {
    // Do not abort the owner of a write already handed to the host. The
    // picker or a newer action cannot tell us whether it has taken effect.
    if (closed || writes.snapshot().has(name)) return Promise.resolve();
    return run(async signal => {
      const notice = await saveWorkbenchFile(documents, name, signal, () => {
        if (typeof data === "function") return data().then((value: object) => JSON.stringify(value, null, 2));
        return typeof data === "string" ? data : JSON.stringify(data, null, 2);
      });
      if (signal.aborted || !notice) return;
      if (notice === "saved") report(message ?? noticeText?.(notice) ?? null);
      else if (noticeText) report(noticeText(notice));
    });
  }

  return {
    importJson: documents.choose && importJson,
    save: documents.save && save,
    close() {
      closed = true;
      active?.abort();
    },
  };
}
