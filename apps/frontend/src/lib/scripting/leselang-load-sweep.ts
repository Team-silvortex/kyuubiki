import { confirmsIdleCases, type CaseHost } from "./leselang-case-readback.ts";
import type { Adapter } from "../../../../desktop-shared/src/lese-bridge";
import { captureWorkbenchDocumentAuthority } from "../api/authority-document-lifecycle.ts";
import { editLoadCases, loadCases, maxSweepSize, type LoadCase } from "../workbench/load-cases.ts";
import type { CaseSeries } from "../workbench/load-case-series.ts";
import type { WorkbenchScriptSnapshot } from "./workbench-script-runtime-types";

export type SweepGrant = {
  contextId: string;
  prefix: string;
  count: number;
  allowed: readonly number[];
  required: readonly number[];
};

function check(value: unknown, code: string): asserts value {
  if (!value) throw Error("sweep:" + code);
}

function factorsList(xs: unknown, limit: number): xs is number[] {
  return Array.isArray(xs) && xs.length <= limit && Array.from(xs).every(Number.isFinite) &&
    new Set(xs).size === xs.length;
}

function sameRows(actual: readonly object[], expected: readonly object[]) {
  return actual.length === expected.length && expected.every((row, i) => {
    const other = actual[i];
    return other && (row === other || (Object.keys(row).length === Object.keys(other).length &&
      Object.entries(row).every(([key, value]) => other[key as keyof object] === value)));
  });
}

function matches(entry: LoadCase, other: LoadCase) {
  return entry === other || (entry.name === other.name && entry.missing === other.missing &&
    sameRows(entry.conditions, other.conditions) && !!entry.member_loads === !!other.member_loads &&
    sameRows(entry.member_loads ?? [], other.member_loads ?? []));
}

// The host owns the project, prefix and discrete load envelope. The script
// has no save/solve/replace authority, even after a successful confirmation.
export function loadSweepVisit(host: CaseHost, current: () => CaseSeries | null, grant: SweepGrant, valid: () => boolean) {
  check(grant && host.surface === "workbench" && typeof grant.contextId === "string" &&
    typeof grant.prefix === "string" && grant.prefix.length <= 60 &&
    grant.prefix === grant.prefix.trim() && grant.prefix.length && !/[\x00-\x1f\x7f]/.test(grant.prefix) &&
    Number.isInteger(grant.count) && grant.count >= 2 && grant.count <= maxSweepSize &&
    factorsList(grant.allowed, 64) && grant.allowed.length >= grant.count &&
    factorsList(grant.required, grant.count) && grant.required.every(n => grant.allowed.includes(n)), "grant");
  const { prefix, count, contextId } = grant;
  const allowed = [...grant.allowed], required = [...grant.required];
  const observedSource = current();
  check(observedSource && observedSource.summary().contextId === contextId, "context");
  const source = observedSource;
  const get = () => host.state() as WorkbenchScriptSnapshot;
  const start = get(), alive = captureWorkbenchDocumentAuthority();
  const { selectedProjectId, selectedModelId, selectedVersionId } = start;
  const kind = source.kind;
  let closed = false, dispatched = false, epoch = 0, receipt = "";
  let committed: CaseSeries | undefined;

  function active() {
    check(!closed && valid() && alive(), "expired");
    const state = get();
    check(selectedProjectId && state.selectedProjectId === selectedProjectId &&
      state.selectedModelId === selectedModelId && state.selectedVersionId === selectedVersionId &&
      state.studyKind === kind && state.jobStatus === start.jobStatus && state.hasResult === start.hasResult &&
      !["running", "pending", "queued"].includes(state.jobStatus ?? "") &&
      !state.beamDesignBatch?.runId, "scope");
    const series = current();
    check(series && series.kind === kind, "context");
    series.assertScope({ runId: null });
    const summary = series.summary();
    check(summary.contextId === state.loadCaseBatch?.contextId && !summary.missing && summary.status === "idle" &&
      summary.total === state.loadCaseBatch.total && state.loadCaseBatch.runId === null, "context");
    return series;
  }

  check(active() === source, "context");
  const readOnly = (read: () => string): Adapter => ({
    read: () => ({ role: "text_field", title: "Load sweep", value: read(), enabled: true, editable: false, clicks: 0 }),
  });

  function open() {
    check(!dispatched && active() === source && epoch < 3, "closed");
    const id = ++epoch;
    function ready() {
      check(!dispatched && id === epoch && active() === source, "expired");
    }
    let input: string | undefined, clicked = false;
    let expected: readonly LoadCase[] | undefined;
    let factors: number[] = [];
    let value = JSON.stringify({ phase: "ready", nonce: crypto.randomUUID() });
    const controls: Record<string, Adapter> = {
      receipt: readOnly(() => { ready(); return value; }),
      factors: {
        read() {
          ready();
          return { role: "text_field", title: "Load multipliers", value: input ?? "",
            enabled: !clicked, editable: input === undefined, clicks: 0 };
        },
        setText(text, ctx) { ctx.commit(() => {
          ready();
          check(!clicked && input === undefined && typeof text === "string" && text.length <= 768, "invalid_field");
          input = text;
        }); },
      },
      propose_sweep: {
        read() {
          ready();
          return { role: "button", title: "Preview load sweep", value: "propose", clicks: Number(clicked),
            enabled: !clicked && input !== undefined, editable: false };
        },
        click(ctx) { ctx.commit(() => {
          ready();
          check(!clicked && input !== undefined, "unavailable");
          clicked = true;
          const nonce = crypto.randomUUID();
          let parsed: unknown;
          try { parsed = JSON.parse(input); } catch { /* A malformed proposal has no effects. */ }
          if (!factorsList(parsed, count) || parsed.length !== count || !parsed.every(f => allowed.includes(f)) ||
              !required.every(f => parsed.includes(f)) || parsed.some((v, i) => i && v <= parsed[i - 1])) {
            value = JSON.stringify({ phase: "rejected", nonce,
              reason: "Use exactly " + count + " distinct allowed numbers, increasing, including every required factor." });
            return;
          }
          factors = parsed;
          expected = loadCases(editLoadCases(kind, source.model, { op: "sweep", name: prefix, factors }));
          value = JSON.stringify({ phase: "prepared", nonce, contextId, kind, prefix, factors,
            added: expected.slice(-count).map(x => x.name), previous: source.entries.length });
        }); },
      },
    };
    function card() {
      ready();
      return { kind, prefix, count, allowed: allowed.slice(), required: required.slice(),
        task: "Write exactly count distinct allowed numbers in increasing order, including all required. " +
          "Set factors to the JSON array as text, press propose_sweep once and return receipt. Preview only.",
        available: { factors: "set_text", propose_sweep: "click", receipt: "observe" } };
    }

    async function confirm(observed: string) {
      ready();
      check(expected && value === observed, "receipt");
      dispatched = true;
      const names = expected.slice(-count).map(x => x.name);
      try {
        const reply = await host.invoke("state/createLoadSweep", { contextId, runId: null, name: prefix, factors: [...factors] }) as
          { changed: boolean; names: string[] };
        check(reply?.changed === true && Array.isArray(reply.names) && reply.names.length === count &&
          names.every((name, i) => reply.names[i] === name), "reply");
        // React commits on the next render. Never resubmit on a late or lost acknowledgment.
        for (let n = 0; !closed && valid() && alive() && current() === source && n < 80; n++)
          await new Promise(resolve => setTimeout(resolve, 16));
        const after = active();
        const next = after.summary().contextId;
        check(next !== contextId && after.model.nodes === source.model.nodes && after.model.elements === source.model.elements &&
          after.entries.length === expected.length && expected.every((entry, i) => matches(entry, after.entries[i])), "mismatch");
        check(await confirmsIdleCases(host, next, expected) && active() === after, "mismatch");
        committed = after;
        receipt = JSON.stringify({ phase: "applied", nonce: crypto.randomUUID(), contextId: next, previousContext: contextId,
          added: names, factors, total: after.entries.length, runId: null });
        return receipt;
      } catch {
        closed = true;
        throw Error("sweep:unconfirmed_check_cases_before_retry");
      }
    }
    return { controls, card, confirm };
  }

  function observe() {
    check(committed && active() === committed, "unconfirmed");
    return { receipt: readOnly(() => { check(active() === committed, "expired"); return receipt; }) };
  }
  return { open, observe, close() { closed = true; } };
}
