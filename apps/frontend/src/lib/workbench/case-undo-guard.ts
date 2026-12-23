import type { CaseSeries } from "./load-case-series";

// A host may take several async steps before history dispatch. Recheck at
// the last synchronous boundary, not just before invoking the controller.
const pending = new WeakMap<CaseSeries, { id: string; check: () => void }>();

export function reserveCaseUndo(series: CaseSeries, check: () => void) {
  if (pending.has(series)) throw Error("case_undo:busy");
  const ticket = {id:crypto.randomUUID(),check};
  pending.set(series,ticket);
  return {
    id:ticket.id,
    release() { if (pending.get(series) === ticket) pending.delete(series); },
  };
}

export function claimCaseUndo(series: CaseSeries | undefined, id: unknown) {
  const ticket = series && pending.get(series);
  if (!series || !ticket || ticket.id !== id) throw Error("case_undo:expired");
  pending.delete(series);
  series.assertScope({runId:null});
  ticket.check();
}
