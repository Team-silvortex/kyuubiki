import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createWorkflowDocuments, workflowDocumentWrites, type WorkbenchDocuments, type WorkflowDocumentData } from "@/lib/workbench/documents";
import { useWorkbenchHeadlessHost } from "./workbench-study-host";
import { documentSaveCopy } from "./workbench-document-save-copy";

const unavailable: WorkbenchDocuments = {};

export function usePendingDocumentWrites(port: WorkbenchDocuments = unavailable) {
  const writes = workflowDocumentWrites(port);
  return useSyncExternalStore(writes.subscribe, writes.snapshot, writes.snapshot);
}

export function useWorkflowDocuments<Language extends string>(
  report: (message: string | null) => void, owner: object | null, language: Language,
) {
  const { documents, backendService } = useWorkbenchHeadlessHost();
  const pending = usePendingDocumentWrites(documents);
  const session = useRef<ReturnType<typeof createWorkflowDocuments> | null>(null);
  // A locale change can translate a pending reply without retiring its draft.
  const locale = useRef(language);
  useLayoutEffect(() => { locale.current = language; }, [language]);
  useLayoutEffect(() => {
    const current = createWorkflowDocuments(documents, report, key => documentSaveCopy(locale.current)[key]);
    session.current = current;
    return () => {
      current.close();
      session.current = null;
    };
  }, [documents, backendService, report, owner]);
  return {
    canSave: !!documents.save,
    canImport: !!documents.choose,
    isSaving: (name: string) => pending.has(name),
    save(name: string, data: WorkflowDocumentData, message?: string) {
      const save = session.current?.save;
      if (!save || workflowDocumentWrites(documents).snapshot().has(name)) return;
      report(null);
      return save(name, data, message);
    },
    importJson(consume: (value: unknown, currentLanguage: Language) => void) {
      const open = session.current?.importJson;
      if (!open) return;
      report(null);
      return open(value => consume(value, locale.current));
    },
  };
}
