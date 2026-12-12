import { dockAtStart, type Dock, type DockState } from "./workbench-dock-layout";

const labels: Record<string, [string, string]> = {
  en: ["Tool panel", "Inspector"], zh: ["工具面板", "属性检查器"], "zh-tw": ["工具面板", "屬性檢視器"],
  ja: ["ツールパネル", "インスペクター"], es: ["Panel de herramientas", "Inspector"],
  ar: ["لوحة الأدوات", "الفاحص"], bn: ["টুল প্যানেল", "পরিদর্শক"],
  cs: ["Panel nástrojů", "Inspektor"], da: ["Værktøjspanel", "Inspektør"],
  de: ["Werkzeugleiste", "Inspektor"], el: ["Πίνακας εργαλείων", "Επιθεωρητής"],
  fa: ["پنل ابزار", "بازرس"], fi: ["Työkalupaneeli", "Tarkastelu"],
  fr: ["Panneau d’outils", "Inspecteur"], he: ["חלונית כלים", "מאפיינים"],
  hi: ["उपकरण पैनल", "निरीक्षक"], id: ["Panel alat", "Inspektur"],
  it: ["Pannello strumenti", "Ispettore"], ko: ["도구 패널", "속성 검사기"],
  ms: ["Panel alat", "Pemeriksa"], nl: ["Gereedschapspaneel", "Inspecteur"],
  no: ["Verktøypanel", "Inspektør"], pl: ["Panel narzędzi", "Inspektor"],
  "pt-br": ["Painel de ferramentas", "Inspetor"], ro: ["Panou de instrumente", "Inspector"],
  ru: ["Панель инструментов", "Инспектор"], sv: ["Verktygspanel", "Inspektör"],
  sw: ["Paneli ya zana", "Kikaguzi"], ta: ["கருவிப் பலகம்", "ஆய்வாளர்"],
  th: ["แผงเครื่องมือ", "ตัวตรวจสอบ"], tr: ["Araç paneli", "Denetçi"],
  uk: ["Панель інструментів", "Інспектор"], ur: ["اوزار کا پینل", "معائنہ کار"],
  vi: ["Bảng công cụ", "Trình kiểm tra"],
};

export function WorkbenchDockSwitches({ language = "en", docks, toggle, grouped = false }: {
  language?: string; docks: DockState; toggle: (dock: Dock) => void; grouped?: boolean;
}) {
  const copy = labels[language.toLowerCase()] ?? labels.en;
  return <div className={grouped ? "dock-group-tabs" : "dock-switches"}>
    {(["sidebar", "inspector"] as const).map((dock, i) => (
      <button key={dock} type="button" data-workbench-toggle-dock={grouped ? undefined : dock}
        data-workbench-dock-grip={grouped ? dock : undefined} aria-pressed={docks[dock]}
        title={copy[i]} aria-label={copy[i]} onClick={() => { if (!grouped || !docks[dock]) toggle(dock); }}>
        {grouped ? <span>{copy[i]}</span> : (
          <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true">
            <rect x="1" y="1.5" width="16" height="13" rx="1" fill="none" stroke="currentColor"/>
            <rect x={dockAtStart(docks.layout, dock) ? 3 : 11} y="3.5" width="4" height="9" fill="currentColor"/>
            {i === 1 && <path d="M8 5h1M8 8h1M8 11h1" stroke="currentColor"/>}
          </svg>
        )}
      </button>
    ))}
  </div>;
}
