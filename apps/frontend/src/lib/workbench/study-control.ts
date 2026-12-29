export type StudyWrite = "project" | "save" | "solve" | "scripts" | null;
export type StudyExit = "manual" | "done" | "failed" | "detached";

type StudyClock = {
  now(): number;
  wait(ms: number): Promise<void>;
};

// One grant for one runner. This controls the right to dispatch, not the
// project records, the lifetime of the view, or cancellation of submitted jobs.
export function createStudyControl(clock: StudyClock, contextError: string) {
  const controller = new AbortController();
  let current: (() => boolean) | undefined;
  let exit: StudyExit | undefined;
  let sealed = false;
  let paused = false;
  let hidden = false;
  let revision = 0;
  let pending: { kind: NonNullable<StudyWrite> } | null = null;

  function ownsGrant() {
    if (!current || exit) return false;
    if (current()) return true;
    // An observed loss of authority cannot be undone by reattaching the old target.
    current = undefined;
    sealed = true;
    return false;
  }
  const valid = () => !sealed && ownsGrant();
  function requireActive() {
    if (!valid()) throw Error(contextError);
  }

  async function beforeDispatch(readOnlyCheck?: () => Promise<void>) {
    for (;;) {
      requireActive();
      while (paused || hidden) {
        await clock.wait(60);
        requireActive();
      }
      if (!readOnlyCheck) return;
      const stamp = revision;
      await readOnlyCheck();
      requireActive();
      // A whole pause/resume may fit inside a slow read. Only repeat the read.
      if (stamp === revision && !paused && !hidden) return;
    }
  }

  return {
    signal: controller.signal,
    start(owns: () => boolean) {
      if (current || sealed || exit) throw Error(contextError);
      current = owns;
      requireActive();
    },
    // Ownership also covers the final handshake. It does not permit dispatch
    // after seal(), so a heartbeat cannot reactivate a completed runner.
    ownsGrant, valid, requireActive, beforeDispatch,
    get paused() { return paused; },
    get hidden() { return hidden; },
    get outstanding() { return pending?.kind ?? null; },
    visibility(next: boolean) {
      if (exit || hidden === next) return;
      hidden = next;
      ++revision;
    },
    togglePause() {
      if (!valid()) return false;
      paused = !paused;
      ++revision;
      return true;
    },
    checkpoint(dwell: number) {
      return beforeDispatch(async () => {
        const stamp = revision;
        const until = clock.now() + dwell;
        while (stamp === revision && clock.now() < until) {
          await clock.wait(60);
          requireActive();
        }
      });
    },
    pending(write: StudyWrite) {
      requireActive();
      if (write && pending) throw Error("study:write_pending");
      pending = write ? { kind: write } : null;
    },
    captureWrite() {
      const issued = pending;
      return () => !!issued && pending === issued;
    },
    // The parent can still acknowledge a terminal message, never start a step.
    seal() { sealed = true; },
    canConfirm: () => sealed && ownsGrant() && pending === null,
    release(reason: StudyExit) {
      if (exit) return false;
      exit = reason;
      paused = false;
      controller.abort();
      return true;
    },
    // An exact receipt can clear a manual handback notice, not restore control.
    acknowledge(kind: "project" | "save") {
      if (exit !== "manual" || kind !== pending?.kind) return false;
      pending = null;
      return true;
    },
  };
}

export type StudyControl = ReturnType<typeof createStudyControl>;
