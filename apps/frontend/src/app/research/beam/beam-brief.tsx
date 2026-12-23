import { guidedBeam, type GuidedLoad } from "../../../../../desktop-shared/src/beam-mission";
import { guidedCopy } from "../../../../../desktop-shared/src/beam-guided-copy";
import { beamMissionCopy } from "./copy";
import css from "./guided.module.css";

// A dimensioned brief, not a deformed mesh. The editor behind it starts with
// an unrelated sample; only the geometry receipt reveals the live model.
export function BeamBrief({forceN, language, confirmed}: {
  forceN: GuidedLoad; language: string; confirmed: number;
}) {
  const t = beamMissionCopy(language);
  const labels = guidedCopy(language);
  const {widthMm, depthMm, spanMm, modulusGPa} = guidedBeam.input;
  return <section className={css.brief} data-study-input="beam" lang={language}>
    <header><strong>{t.drawing}</strong><span>{t.brief}</span></header>
    <svg viewBox="0 0 840 300" role="img" aria-label={t.drawing} direction="ltr">
      <defs>
        <pattern id="support" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M 0 0 V9" stroke="currentColor" strokeWidth="2"/>
        </pattern>
      </defs>
      <rect x="38" y="110" width="24" height="92" fill="url(#support)"/>
      <path d="M62 110V202" stroke="currentColor" strokeWidth="3"/>
      <g fill="#79c2ff12" stroke="#79c2ff" strokeWidth="2" strokeDasharray="8 4">
        <rect x="62" y="148" width="498" height="16"/>
        <rect x="650" y="136" width="120" height="40"/>
      </g>
      <path d="M62 209V254M560 180V254M62 242H560M650 192V211M770 192V211M650 202H770M780 136H800M780 176H800M791 136V176"
        stroke="currentColor" opacity=".7" fill="none"/>
      <path d="M558 46h4v74h7l-9 17-9-17h7Z" fill="#f7bf7a"/>
      <text x="538" y="64" textAnchor="end" fill="#f7bf7a">Fy = {forceN} N</text>
      <g fill="currentColor" textAnchor="middle">
        <text x="311" y="127">E = {modulusGPa} GPa</text>
        <text x="311" y="273">{spanMm} mm</text>
        <text x="710" y="231">{widthMm} mm</text>
        <text transform="translate(816 156) rotate(-90)">{depthMm} mm</text>
      </g>
    </svg>
    <footer>
      <ol>{([labels.project, labels.section, labels.geometry]).map((s,i) =>
        <li key={i} data-complete={confirmed>i}>{confirmed>i ? "✓" : i+1} · {s}</li>
      )}</ol>
      <bdi>|Uy| ≤ {guidedBeam.tipLimit} mm · σ ≤ {guidedBeam.stressLimit} MPa</bdi>
    </footer>
  </section>;
}
