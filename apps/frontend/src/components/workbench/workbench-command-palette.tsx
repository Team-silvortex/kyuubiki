"use client";

import { useEffect, useRef } from "react";
import { mountCommandPalette, type Destination } from "../../../../desktop-shared/src/command-palette";
import type { WorkbenchCopy } from "./workbench-copy";
import type { SidebarSection } from "./workbench-types";

// Only expose navigation. In particular, picking a study kind would reset the current result.
function editorPages(t: WorkbenchCopy): Destination[] {
  const host = window.__kyuubikiGui;
  const pages: Destination[] = [];
  function add(section: SidebarSection, label: string, tabs?: Record<string, string>, aliases = "") {
    pages.push({
      label,
      group: t.rail[section],
      keywords: [section, ...Object.values(tabs ?? {}), aliases].join(" "),
      async open() {
        if (host?.surface !== "workbench") throw new Error("Workbench navigation unavailable");
        await host.invoke("nav/setSidebarSection", { section });
        if (tabs) await host.invoke("nav/setTabs", tabs);
      },
    });
  }

  for (const [modelToolsPage, label] of Object.entries({
    overview: t.modelOverviewPage, study: t.modelStudyPage, studio: t.modelStudioPage,
    materials: t.modelMaterialsPage, generate: t.modelGeneratePage,
  })) add("model", label, { modelTab: "tools", modelToolsPage });
  add("model", t.tabs.tree, { modelTab: "tree" });
  for (const [workflowPanelTab, label] of Object.entries({
    overview: t.workflowOverviewPage, catalog: t.workflowCatalogPage,
    builder: t.workflowBuilderPage, runs: t.workflowRunsPage,
  })) add("workflow", label, { workflowPanelTab });
  add("store", t.sections.store);
  for (const libraryTab of ["results", "samples", "projects", "models", "jobs"] as const) {
    add("library", t.tabs[libraryTab], { libraryTab });
  }
  add("system", t.overview, { systemPanelTab: "overview" });
  add("system", t.settings, { systemPanelTab: "config" }, "settings preferences " + t.config);
  add("system", t.scripts, { systemPanelTab: "scripts" }, "pwdt python");
  add("system", t.runtime, { systemPanelTab: "runtime" });
  add("system", t.data, { systemPanelTab: "data" });
  return pages;
}

export function WorkbenchCommandPalette({ t, language }: { t: WorkbenchCopy; language: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (trigger.current) return mountCommandPalette(trigger.current, () => editorPages(t), () => language);
  }, [t, language]);
  return <button type="button" data-command-trigger="" ref={trigger} />;
}
