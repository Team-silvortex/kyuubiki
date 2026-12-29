import type { WorkbenchDocuments } from "@/lib/workbench/documents";

export function downloadTextFile(filename: string, contents: string) {
  const type = filename.endsWith(".html") ? "text/html" : "application/json";
  const blob = new Blob([contents], { type: type + ";charset=utf-8" });
  downloadBlobFile(filename, blob);
}

export function downloadBlobFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const browserWorkbenchDocuments: WorkbenchDocuments = {
  save(filename, contents, signal) {
    if (signal.aborted) return false;
    downloadTextFile(filename, contents);
    return "download-requested";
  },
  choose(signal) {
    if (signal.aborted) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,application/json";
      input.hidden = true;
      const cancel = () => finish(null);
      const select = () => finish(input.files?.[0] ?? null);
      function dispose() {
        signal.removeEventListener("abort", cancel);
        input.removeEventListener("change", select);
        input.removeEventListener("cancel", cancel);
        input.remove();
      }
      function finish(file: File | null) {
        dispose();
        resolve(file);
      }
      signal.addEventListener("abort", cancel);
      input.addEventListener("change", select);
      input.addEventListener("cancel", cancel);
      try {
        document.body.appendChild(input);
        input.click();
      } catch (error) {
        dispose();
        reject(error);
      }
    });
  },
};
