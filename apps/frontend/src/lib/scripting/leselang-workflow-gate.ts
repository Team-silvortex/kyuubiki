import { reportChunks } from "./leselang-report-parts.ts";

type Click = { commit: (action: () => void) => void };

declare global {
  interface Window {
    __kyuubikiWorkflowGateLeseControls?: () => ReturnType<typeof workflowGateControls>;
  }
}

// A grant can run only the currently visible, reviewed suite. No input editing,
// diagnostic substitution, migration write or replay is exposed to the VM.
export function workflowGateControls(current: () => boolean, start: () => Promise<unknown>) {
  let state = "ready", header = "", cursor = 0;
  let chunks: string[] = [];
  function check() {
    if (!current()) throw Error("Workflow gate grant is stale.");
  }
  function read(title: string, value: string) {
    check();
    return { role: "text_field", title, value, enabled: true, editable: false, clicks: 0 };
  }
  return {
    gate_start: {
      read: () => ({ role: "button", title: "Run reviewed regression suite", value: state,
        enabled: current() && state === "ready", editable: false, clicks: Number(state !== "ready") }),
      click({ commit }: Click) {
        commit(() => {
          check();
          if (state !== "ready") throw Error("Already submitted.");
          state = "running";
          void start().then((report) => {
            if (!current()) return;
            const json = JSON.stringify(report);
            chunks = reportChunks(json);
            header = chunks.length === 1 ? json : JSON.stringify({
              format: "kyuubiki.workflow-regression-report.parts/v1",
              parts: chunks.length, bytes: new TextEncoder().encode(json).length,
            });
            state = "finished";
          }).catch(() => { state = "stopped"; });
        });
      },
    },
    gate_report: { read: () => read("Gate result", header || JSON.stringify({ status: state })) },
    gate_part: { read: () => read("Report part " + cursor, chunks[cursor] ?? "") },
    gate_next: {
      read: () => ({ role: "button", title: "Next report part", value: String(cursor),
        enabled: current() && cursor + 1 < chunks.length, editable: false, clicks: cursor }),
      click({ commit }: Click) {
        commit(() => {
          check();
          if (cursor + 1 >= chunks.length) throw Error("No more report parts.");
          cursor++;
        });
      },
    },
  };
}
