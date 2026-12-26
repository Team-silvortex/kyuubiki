import { useState } from "react";
import type { WorkflowParameterRange as Range } from "@/lib/api/workflow-types";
import { parseParameterNumber, validRange } from "./model";

export type RangeText = { unit: string; min: string; max: string };

export function rangeText(range?: Range): RangeText {
  return { unit: range?.unit ?? "", min: String(range?.min ?? ""), max: String(range?.max ?? "") };
}

export function parseRange(text: RangeText): Range | undefined {
  const unit = text.unit.trim(), min = text.min.trim(), max = text.max.trim();
  if (!unit && !min && !max) return;
  return {
    ...(unit && { unit }),
    ...(min && { min: parseParameterNumber(min) }),
    ...(max && { max: parseParameterNumber(max) }),
  };
}

function interval(text: RangeText) {
  if (!text.min && !text.max) return "";
  return [text.min || "−∞", text.max || "+∞"].join(" … ");
}

export function RangeFields({ name, value, unitLabel, text, inherited, onChange }: {
  name: string; value: number; unitLabel: string; text: RangeText;
  inherited: boolean; onChange: (text: RangeText) => void;
}) {
  const numeric = parseRange(text);
  const invalid = !validRange(numeric, value);
  const summary = [text.unit, interval(text)].filter(Boolean).join(" · ");
  if (inherited) return summary ? <small dir="ltr">{summary}</small> : null;
  return <details className="sg-range">
    <summary>{unitLabel} · <bdi dir="ltr">{summary || "−∞ … +∞"}</bdi></summary>
    <div dir="ltr">
      {(["unit", "min", "max"] as const).map(key => {
        const label = key === "unit" ? unitLabel : key === "min" ? "x ≥" : "x ≤";
        const invalidField = invalid && !validRange(parseRange({ ...rangeText(), [key]: text[key] }), value);
        return <label key={key}>
          <span dir="auto">{label}</span>
          <input type="text" data-range={key} maxLength={32} aria-label={name + " · " + label}
            aria-invalid={invalidField} value={text[key]} autoComplete="off"
            placeholder={key === "unit" ? "mm, N…" : key === "min" ? "−∞" : "+∞"}
            onChange={e => onChange({ ...text, [key]: e.target.value })} />
        </label>;
      })}
    </div>
    <small dir="ltr">x = {value} {text.unit}</small>
  </details>;
}

export function NumberControl({ inputRef, name, value, numeric, onChange, onValidity }: {
  inputRef?: (element: HTMLInputElement | null) => void;
  name: string; value: number; numeric?: Range; onChange: (value: number) => void;
  onValidity?: (valid: boolean) => void;
}) {
  const [rejected, setRejected] = useState(false);
  const limits = interval(rangeText(numeric));
  return <span className="sg-number">
    <input ref={inputRef} type="number" dir="ltr" required step="any" defaultValue={value} aria-label={name}
      min={numeric?.min} max={numeric?.max} aria-invalid={rejected}
      onInput={({ currentTarget: input }) => {
        if (!onValidity) { setRejected(false); return; }
        const next = parseParameterNumber(input.value);
        const valid = input.validity.valid && Number.isFinite(next) && validRange(numeric, next);
        setRejected(!valid);
        onValidity(valid);
      }}
      onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={({ currentTarget: input }) => {
        const next = parseParameterNumber(input.value);
        if (!input.validity.valid || !Number.isFinite(next) || !validRange(numeric, next)) {
          if (!onValidity) input.value = String(value);
          setRejected(true);
          onValidity?.(false);
        } else if (next !== value) onChange(next);
      }} />
    {(limits || rejected) && <small dir="ltr" role={rejected ? "alert" : undefined}>
      {rejected && (onValidity ? "!" : "↶ " + value) + (limits ? " · " : "")}{limits}
    </small>}
  </span>;
}
