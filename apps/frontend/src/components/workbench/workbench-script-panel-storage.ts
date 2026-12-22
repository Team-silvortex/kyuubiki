"use client";

export type WorkbenchPanelStorageReadResult = {
  value: { code: string } | null;
  readable: boolean;
};

export function safeWorkbenchPanelStorageGetResult(key: string): WorkbenchPanelStorageReadResult {
  if (typeof window === "undefined") return { value: null, readable: false };
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) return { value: null, readable: true };
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
        "code" in parsed && typeof parsed.code === "string") {
      return { value: { code: parsed.code }, readable: true };
    }
  } catch {
    // A disabled store or a corrupt draft must not be overwritten on mount.
  }
  return { value: null, readable: false };
}

export function writeWorkbenchPanelStorage(key: string, code: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ code }));
    return true;
  } catch {
    return false;
  }
}
