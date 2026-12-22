import { useEffect, useRef, useState } from "react";
import { readGoverningJob } from "@/lib/workbench/beam-mission-solver";
import type { BeamMissionRecord } from "@/lib/workbench/beam-mission-run";
import type { MissionLabels } from "./copy";
import css from "./view.module.css";

type Readback = Awaited<ReturnType<typeof readGoverningJob>>;

export function JobReadback({ record, sample, t }: {
  record: BeamMissionRecord; sample: unknown; t: MissionLabels;
}) {
  const [result, setResult] = useState<"idle" | "reading" | "failed" | Readback>(record.savedJob ?? "idle");
  const pending = useRef<AbortController | null>(null);
  const receipt = useRef<HTMLDivElement>(null);
  const reveal = useRef(false);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!reveal.current || result === "reading") return;
    reveal.current = false;
    receipt.current?.scrollIntoView({ block: "nearest" });
  }, [result]);

  async function verify() {
    if (pending.current) return;
    const controller = new AbortController();
    reveal.current = true;
    pending.current = controller;
    setResult("reading");
    try {
      const reply = await readGoverningJob(record, sample, controller.signal);
      if (!controller.signal.aborted) setResult(reply);
    } catch {
      if (!controller.signal.aborted) setResult("failed");
    } finally {
      pending.current = null;
    }
  }

  return <section className={css.readback}>
    <button type="button" data-mission-verify="" disabled={result === "reading"} onClick={verify}>{t.verifyJob}</button>
    <div ref={receipt} role="status" data-mission-readback={typeof result === "string" ? result : "verified"}>
      {typeof result === "string" ? result === "failed" ? t.readFailed : result === "reading" ? t.reading : t.readOnly :
        <>
          <strong>{t.verified}</strong> · <code>{result.jobId}</code>
          <p>{t.adverseInput}: {result.widthMm} × {result.thicknessMm} mm · {result.forceN} N
            {" · "}E = {result.modulusGPa} GPa · I = {result.inertiaMm4.toFixed(6)} mm⁴</p>
          <p>U<sub>y</sub> = {result.tipMm.toFixed(6)} mm · {t.stress}: {result.stressMPa.toFixed(3)} MPa</p>
        </>}
    </div>
  </section>;
}
