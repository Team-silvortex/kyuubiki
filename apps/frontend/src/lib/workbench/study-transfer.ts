import type { OpenStudyExchange, StudyExchange } from "./study-exchange";
import { saveWorkbenchFile, type WorkbenchDocuments } from "./documents.ts";

export type StudyTransferAction = "export" | "verify" | "show";
export type StudyTransferState =
  | { phase: "ready" | "busy" | "exported" | "download-requested" | "closed" }
  | { phase: "verified"; id: string; values: Awaited<ReturnType<StudyExchange["verify"]>> };

const maxReceiptBytes = 4 * 1024 * 1024;

export function transferFilename(kind: string) {
  return kind + ".job.json";
}

function readReceipt(contents: string) {
  if (contents.length > maxReceiptBytes || new TextEncoder().encode(contents).byteLength > maxReceiptBytes) {
    throw Error("study:oversize");
  }
  const output = JSON.parse(contents);
  if (!output || typeof output !== "object" || typeof output.job_id !== "string") throw Error("study:wrong_receipt");
  // The Rust example wraps the bare StudyReceipt with the original submission ID.
  return { id: output.job_id, record: Object.hasOwn(output, "schema_version") ? output : output.record };
}

export function createStudyTransfer(open: OpenStudyExchange, documents: WorkbenchDocuments) {
  const abort = new AbortController();
  const exchange = open(() => !abort.signal.aborted);
  const request = exchange.takeStudy();
  let state: StudyTransferState = { phase: "ready" };

  function close() {
    state = { phase: "closed" };
    exchange.close();
    abort.abort();
  }

  async function run(action: StudyTransferAction): Promise<StudyTransferState> {
    const previous = state;
    if (previous.phase === "closed" || previous.phase === "busy" ||
        (action === "show") !== (previous.phase === "verified") ||
        (action === "export" && previous.phase !== "ready" && previous.phase !== "download-requested")) throw Error("study:out_of_order");
    state = { phase: "busy" };
    try {
      exchange.check();
      if (action === "export" && documents.save) {
        const notice = await saveWorkbenchFile(documents, transferFilename(request.solve_kind), abort.signal,
          () => JSON.stringify(request) + "\n", () => exchange.check());
        exchange.check();
        state = !notice || notice === "cancelled" ? previous : { phase: notice === "saved" ? "exported" : notice };
      } else if (action === "verify" && documents.choose) {
        const source = await documents.choose(abort.signal);
        exchange.check();
        if (!source) {
          state = previous;
        } else {
          if (!Number.isSafeInteger(source.size) || source.size < 0 || source.size > maxReceiptBytes) {
            throw Error("study:oversize");
          }
          const contents = await source.text();
          exchange.check();
          const { id, record } = readReceipt(contents);
          exchange.offerResult(id, record);
          const values = await exchange.verify();
          exchange.check();
          state = { phase: "verified", id, values };
        }
      } else if (action === "show") {
        await exchange.show();
        close();
      } else {
        throw Error("study:unavailable");
      }
      return state;
    } catch (error) {
      close();
      throw error;
    }
  }
  return { run, close };
}
