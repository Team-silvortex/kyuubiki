// A newer workspace observation owns the UI. This is not a failure to undo.
export class WorkbenchRunSuperseded extends Error {
  constructor(cause?: unknown) {
    super("Job observation was superseded.", { cause });
    this.name = "WorkbenchRunSuperseded";
  }
}

export type WorkbenchOperationFailure = {
  ok: false;
  error: Error;
};

export type WorkbenchOperationResult<T extends object = Record<never, never>> =
  | ({ ok: true } & T)
  | WorkbenchOperationFailure;

export function workbenchOperationFailure(
  error: unknown,
  fallback: string,
): WorkbenchOperationFailure {
  return {
    ok: false,
    error: error instanceof Error ? error : new Error(fallback),
  };
}

export function runWorkbenchTransitionOperation<T>(
  startTransition: ((callback: () => void) => void) | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (!startTransition) return run();

  return new Promise((resolve, reject) => {
    startTransition(() => {
      void run().then(resolve, reject);
    });
  });
}
