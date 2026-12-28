// Only the test editor in a disposable Workbench loads this driver. The host
// journal, library client, lost-save handling and panel are production code.
async function observe(event, data = {}) {
  const response = await fetch("/_test/" + event, {
    method: "POST", body: JSON.stringify(data), cache: "no-store",
  });
  if (!response.ok) throw new Error("Observer rejected " + event);
}

function waitFor(condition, label) {
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error("Panel did not reach " + label));
    }, 6000);
    function check() {
      if (!condition()) return;
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.querySelector("main"), { childList: true, subtree: true, attributes: true });
    check();
  });
}

async function visit(phase) {
  const { workbenchCheckpointRecovery: recovery, workbenchProjectLibraryBackendService: library }
    = window.parts["project-library-backend-service"];
  const { CheckpointRecoveryPanel } = window.parts["checkpoint-recovery-panel"];
  const opened = [];
  let reportList;
  const panelList = new Promise(resolve => { reportList = resolve; });
  const actions = [];
  const invoke = async (action, { key } = {}) => {
    if (action === "model/listPendingSaves") {
      const pending = await recovery.list();
      reportList(pending);
      return { pending };
    }
    actions.push(action);
    if (action === "model/checkPendingSave") {
      const checkpoint = await recovery.check(key);
      if (phase === 2) {
        // Real native commit finished, but this invocation has not returned
        // to React. The observer holds its reply until the process exits.
        await observe("bound", { ...state(), boundIds: [checkpoint.project_id, checkpoint.model_id, checkpoint.version_id] });
        throw new Error("Expected an interruption before the receipt reached the panel");
      }
      return { checkpoint };
    }
    if (action === "model/acknowledgeSave") return { checkpoint: await recovery.acknowledge(key) };
    if (action === "model/openRecoveredSave") {
      return { checkpoint: await recovery.open(key, async (id, guard) => {
        const { version } = await library.fetchModelVersion(id);
        await guard(version);
        opened.push([version.version_id, version.payload.text]);
        return { ok: true };
      }) };
    }
    throw new Error("Unexpected recovery action");
  };

  if (phase === 1) {
    if ((await recovery.list()).length) throw new Error("Test home was not empty");
    for (const letter of ["A", "B"]) {
      const parent = "collection-river-2026-" + letter;
      const input = { name: "Document " + letter, kind: "document",
        request_id: "article-save-attempt-" + letter, payload: { text: "River notes " + letter } };
      try {
        if (letter === "A") await library.createModel(parent, input);
        else await library.createModelVersion(parent, { ...input, expected_version_id: "draft-07-B" });
      } catch {
        // The independent fixture must also verify the POST and committed row.
        continue;
      }
      throw new Error("A save unexpectedly received its response");
    }
  }

  const items = await recovery.list();
  const root = ReactDOM.createRoot(document.querySelector("main"));
  ReactDOM.flushSync(() => root.render(React.createElement(CheckpointRecoveryPanel, {
    language: "en", invoke, labels: { tabs: { projects: "Projects", models: "Models" },
      versions: "Versions", refresh: "Refresh", offline: "Offline", clusterHealth: "Connection" },
  })));
  if (phase === 5) {
    const displayed = await panelList;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (displayed.length || document.querySelector("[data-checkpoint-recovery-panel]")) {
      throw new Error("Recovered entries reappeared after cleanup");
    }
    await observe("empty", { items, opened, actions, displayed });
    return;
  }
  const find = selector => document.querySelector("[data-checkpoint-recovery-panel] " + selector);
  const select = () => find("select");
  const status = () => find("[data-checkpoint-recovery-status]")?.dataset.checkpointRecoveryStatus;
  const button = label => [...document.querySelectorAll("[data-checkpoint-recovery-panel] button")]
    .find(item => item.textContent === label);
  const check = "Check receipt", open = "Open saved version", clear = "Clear confirmed receipt";
  const state = () => ({
    key: select().value, ids: [...find("dl").querySelectorAll("dd")].map(item => item.textContent),
    status: status(), alert: find('[role="alert"]')?.textContent ?? null, options: [...select().options].map(o => o.value),
    disabled: [check, open, clear].map(label => button(label).disabled), actions, opened,
  });
  await waitFor(select, "pending list");
  find("summary").click();
  await observe("reopened", { ...state(), items });

  async function choose(letter) {
    const target = items.find(item => item.requestId === "article-save-attempt-" + letter);
    if (select().disabled || !target) throw new Error("Missing selectable request " + letter);
    select().value = target.key;
    select().dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => status() === "unchecked" && find("dd")?.textContent === target.parentId, "selected " + letter);
  }
  async function act(label, expected) {
    if (button(label).disabled) throw new Error("Disabled: " + label);
    button(label).click();
    await waitFor(() => select()?.disabled, "request pending");
    if (expected === "bound") return;
    if (expected === "held") {
      await observe("busy", state());
      return;
    }
    if (expected === "clear") {
      await waitFor(() => !select() || (!select().disabled && select().options.length < items.length), "cleared");
      await observe("cleared", { items: await recovery.list(), opened, actions });
      return;
    }
    await waitFor(() => !select().disabled && (expected === "failed" ? find('[role="alert"]') : status() === expected), expected);
    await observe(expected, state());
  }
  if (phase === 1) {
    await choose("A");
    await act(check, "failed"); // First response has the wrong version ID.
    await act(check, "failed"); // Legacy response without a write identity.
    await act(check, "failed"); // The library found an inconsistent write index.
    await act(check, "committed");
    await choose("B");
    await act(check, "held");
  } else if (phase === 2) {
    await choose("B");
    await act(check, "failed"); // Intact response for a previous save of B.
    await act(check, "failed"); // A's receipt is deliberately returned for B.
    await act(check, "bound");
  } else if (phase === 3) {
    await choose("B");
    await act(check, "failed"); // B changed after its first check, before it was displayed.
    await act(check, "committed");
    await act(open, "failed"); // Same document, but the receipt now claims an older version.
    await act(check, "committed");
    await act(clear, "failed");
    await act(check, "committed");
    await act(open, "committed");
    await act(clear, "clear");
    await choose("A");
    await act(check, "held");
  } else {
    await choose("A");
    await act(check, "failed"); // A was confirmed in the first process, three hard exits ago.
    await act(check, "committed");
    await act(open, "committed");
    await act(clear, "clear");
  }
}

window.addEventListener("load", () => {
  visit(window.documentVisit).catch(error => observe("failure", { message: error.message }));
}, { once: true });
