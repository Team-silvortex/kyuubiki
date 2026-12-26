// A workspace owns one foreground study. History and cancellation share its observation
// counter; a background batch only borrows the slot, never the displayed job.
export function createWorkbenchStudyObserver() {
  let active: { isCurrent: () => boolean; generation: number } | null = null;
  let displayed: number | null = null;
  let binding = 0;
  const observer = {
    current: 0,
    // Retained workflow panels can outlive foreground selection, but never
    // the project, endpoint, or credentials that supplied their job IDs.
    captureBinding() {
      const bound = binding;
      return () => bound === binding;
    },
    detachBinding() {
      ++binding;
      // Navigation to history, cancellation and restart all advance the counter.
      // In those cases the visible result now belongs to another publisher.
      const clearDisplay = displayed === observer.current;
      if (active?.generation === observer.current || clearDisplay) ++observer.current;
      active = null;
      displayed = null;
      return clearDisplay;
    },
    acquire(scope: () => boolean, mode: "display" | "batch") {
      if (active?.isCurrent()) return null;
      const generation = mode === "display" ? ++observer.current : observer.current;
      if (mode === "display") displayed = generation;
      const isCurrent = (): boolean => active?.isCurrent === isCurrent && observer.current === generation && scope();
      active = { isCurrent, generation };
      return {
        isCurrent,
        release() {
          if (active?.isCurrent === isCurrent) active = null;
        },
      };
    },
  };
  return observer;
}

export type WorkbenchStudyObserver = ReturnType<typeof createWorkbenchStudyObserver>;

// A panel has its own result surface and must not take the ordinary study's
// display slot, even when its acknowledgement arrives after a user takeover.
export function observeWorkflow(observer: WorkbenchStudyObserver, current: () => boolean, panel: boolean) {
  let foreground = observer.current;
  const ownsFeedback = () => current() && foreground === observer.current;
  return {
    ownsFeedback,
    tracking: () => current() && (panel || foreground === observer.current),
    claimDisplay() {
      if (panel || !ownsFeedback()) return false;
      foreground = ++observer.current;
      return true;
    },
  };
}
