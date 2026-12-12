"use client";

import { useState } from "react";
import type { ParametricPanelConfig, ParametricTrussConfig } from "@/lib/models";
import { MAX_PANEL_DIVISIONS, MAX_TRUSS_BAYS } from "@/lib/models/modeler-generators";

type WorkbenchParametricCardProps = {
  isPlane: boolean;
  title: string;
  subtitle: string;
  lengthLabel: string;
  heightLabel: string;
  divisionsXLabel: string;
  divisionsYLabel: string;
  thicknessLabel: string;
  modulusLabel: string;
  poissonRatioLabel: string;
  loadCaseLabel: string;
  baysLabel: string;
  areaLabel: string;
  generateLabel: string;
  panelParametric: ParametricPanelConfig;
  parametric: ParametricTrussConfig;
  onPanelParametricChange: (key: keyof ParametricPanelConfig, value: number) => void;
  onParametricChange: (key: keyof ParametricTrussConfig, value: number) => void;
  onGenerate: () => void;
};

export function WorkbenchParametricCard({
  isPlane,
  title,
  subtitle,
  lengthLabel,
  heightLabel,
  divisionsXLabel,
  divisionsYLabel,
  thicknessLabel,
  modulusLabel,
  poissonRatioLabel,
  loadCaseLabel,
  baysLabel,
  areaLabel,
  generateLabel,
  panelParametric,
  parametric,
  onPanelParametricChange,
  onParametricChange,
  onGenerate,
}: WorkbenchParametricCardProps) {
  const [error, setError] = useState("");
  const field = (label: string, value: number, change: (value: number) => void, min?: number, max?: number, step: number | "any" = "any") => (
    <label>
      <span>{label}</span>
      <input type="number" required min={min} max={max} step={step} value={Number.isFinite(value) ? value : ""}
        onChange={(event) => { setError(""); change(event.currentTarget.valueAsNumber); }} />
    </label>
  );
  const panel = (key: keyof ParametricPanelConfig) => (value: number) => onPanelParametricChange(key, value);
  const truss = (key: keyof ParametricTrussConfig) => (value: number) => onParametricChange(key, value);
  return (
    <section className="sidebar-card parametric-fields">
      <div className="card-head">
        <h2>{title}</h2>
        <span>{subtitle}</span>
      </div>
      <div className="form-grid compact">
        {isPlane ? (
          <>
            {field(lengthLabel, panelParametric.width, panel("width"), 0)}
            {field(heightLabel, panelParametric.height, panel("height"), 0)}
            {field(divisionsXLabel, panelParametric.divisionsX, panel("divisionsX"), 1, MAX_PANEL_DIVISIONS, 1)}
            {field(divisionsYLabel, panelParametric.divisionsY, panel("divisionsY"), 1, MAX_PANEL_DIVISIONS, 1)}
            {field(thicknessLabel, panelParametric.thickness, panel("thickness"), 0)}
            {field(modulusLabel, panelParametric.youngsModulusGpa, panel("youngsModulusGpa"), 0)}
            {field(poissonRatioLabel, panelParametric.poissonRatio, panel("poissonRatio"), -1, 0.5)}
            {field(loadCaseLabel, panelParametric.loadY, panel("loadY"))}
          </>
        ) : (
          <>
            {field(baysLabel, parametric.bays, truss("bays"), 2, MAX_TRUSS_BAYS, 1)}
            {field(lengthLabel, parametric.span, truss("span"), 0)}
            {field(heightLabel, parametric.height, truss("height"), 0)}
            {field(areaLabel, parametric.area, truss("area"), 0)}
            {field(modulusLabel, parametric.youngsModulusGpa, truss("youngsModulusGpa"), 0)}
            {field(loadCaseLabel, parametric.loadY, truss("loadY"))}
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="solve-button" onClick={() => {
        try { onGenerate(); setError(""); }
        catch (cause) {
          if (!(cause instanceof RangeError)) throw cause;
          setError(cause.message);
        }
      }} type="button">
        {generateLabel}
      </button>
    </section>
  );
}
