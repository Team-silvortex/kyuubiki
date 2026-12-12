"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { observeWorkbenchViewportFit } from "../workbench-viewport-fit";
import styles from "./workbench-case-viewport.module.css";

export function CasePane({ side, name, children }: { side: "A" | "B"; name: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) return observeWorkbenchViewportFit(ref.current);
  }, []);
  return <section className={styles.pane} data-case-pane={side} aria-label={side + " · " + name}>
    <div className={styles.caption}><b>{side}</b><span title={name}>{name}</span></div>
    <div className={styles.surface} ref={ref}>{children}</div>
  </section>;
}
