"use client";

import { lazy, Suspense, useState } from "react";
import type { ProjectRecord } from "@/lib/api/project-types";
import type { ProjectScriptSession } from "@/lib/workbench/project-script-service";
import { projectScriptEntryCopy } from "./project-script-entry-copy";
import styles from "./project-scripts.module.css";

const Editor = lazy(() => import("./project-script-editor"));

type Props = {
  project: ProjectRecord;
  language: string;
  selectedModelId: string | null;
  modelOnly?: boolean;
  disabled?: boolean;
  open: () => ProjectScriptSession;
};

export function ProjectScriptEntry({ project, language, selectedModelId, open, disabled, modelOnly = false }: Props) {
  const [active, setActive] = useState<{
    session: ProjectScriptSession; project: ProjectRecord; modelId: string | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const t = projectScriptEntryCopy(language);
  const show = () => {
    setFailed(false);
    try { setActive({ session: open(), project, modelId: selectedModelId }); } catch { setFailed(true); }
  };
  return (
    <>
      <button type="button" className={styles.open} aria-haspopup="dialog" data-project-lese="open" disabled={disabled} onClick={show}>
        <span aria-hidden="true">{"{ }"}</span>
        <b>{t.title}</b>
        <span aria-hidden="true">›</span>
      </button>
      {failed && <p role="alert" className="card-copy">{t.read}</p>}
      {active && <Suspense fallback={<p role="status">{t.busy}</p>}>
        <Editor project={active.project} selectedModelId={active.modelId} session={active.session} modelOnly={modelOnly}
          language={language} close={() => setActive(null)} />
      </Suspense>}
    </>
  );
}
