"use client";

import type { SidebarSection } from "@/components/workbench/workbench-types";
import { KYUUBIKI_DISPLAY_VERSION_LABEL } from "@/lib/product-version";

const paths: Record<SidebarSection, string> = {
  model: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10",
  study: "M4 3v17h17M8 15l4-5 3 2 5-7",
  workflow: "M2 8h6v7H2zM16 2h6v6h-6zM16 15h6v6h-6zM8 11.5h4M16 5h-4v13h4",
  store: "M4 10v11h16V10M2 10l2-7h16l2 7c0 4-5 4-5 0-1 4-5 4-5 0-1 4-5 4-5 0 0 4-5 4-5 0zM9 21v-6h6v6",
  library: "M4 6v5h5M4 11a8.5 8.5 0 1 1 2 7M12 7v6l4 2",
  system: "M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10M7 4h4v4H7zM14 10h4v4h-4zM7 16h4v4H7z",
};

type RailItem = {
  key: SidebarSection;
  symbol: string;
  label: string;
};

type WorkbenchAppRailProps = {
  shortTitle: string;
  railItems: RailItem[];
  sidebarSection: SidebarSection;
  onSidebarSectionChange: (section: SidebarSection) => void;
  assistantLabel: string;
  assistantOpen: boolean;
  onAssistantToggle: () => void;
};

export function WorkbenchAppRail({
  shortTitle,
  railItems,
  sidebarSection,
  onSidebarSectionChange,
  assistantLabel,
  assistantOpen,
  onAssistantToggle,
}: WorkbenchAppRailProps) {
  return (
    <aside className="app-rail panel">
      <div className="rail-brand">
        <img alt={`${shortTitle} mark`} className="rail-brand__mark" src="/kyuubiki.png" />
        <strong>{shortTitle}</strong>
        <span>{KYUUBIKI_DISPLAY_VERSION_LABEL}</span>
      </div>
      <div className="rail-nav">
        {railItems.map((item) => (
          <button
            key={item.key}
            aria-label={`workbench-rail:${item.key}`}
            aria-current={sidebarSection === item.key ? "page" : undefined}
            title={item.label}
            className={`rail-button${sidebarSection === item.key ? " rail-button--active" : ""}`}
            onClick={() => onSidebarSectionChange(item.key)}
            type="button"
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
              <path d={paths[item.key]} />
            </svg>
            <small>{item.label}</small>
          </button>
        ))}
      </div>
      <div className="rail-utility">
        <button
          aria-expanded={assistantOpen}
          className={`rail-button rail-button--assistant${assistantOpen ? " rail-button--active" : ""}`}
          onClick={onAssistantToggle}
          type="button"
        >
          <span>A</span>
          <small>{assistantLabel}</small>
        </button>
      </div>
    </aside>
  );
}
