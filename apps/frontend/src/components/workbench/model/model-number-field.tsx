"use client";

import { useState } from "react";

type Props = {
  field?: string;
  step: number | "any";
  value: number | undefined;
  onValue: (value: number) => void;
};

export function ModelNumberField({ field, step, value, onValue }: Props) {
  // A number input exposes "-" and "1e-" as "". Don't send a zero to the solver.
  const [partial, setPartial] = useState(false);
  return <input data-model-field={field} type="number" step={step} value={partial ? "" : value ?? ""}
    onBlur={() => setPartial(false)}
    onChange={({ currentTarget }) => {
      const next = currentTarget.valueAsNumber;
      setPartial(!Number.isFinite(next));
      if (Number.isFinite(next) && next !== value) onValue(next);
    }} />;
}
