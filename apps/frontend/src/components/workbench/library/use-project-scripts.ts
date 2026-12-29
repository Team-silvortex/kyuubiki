"use client";

import { useEffect, useRef, useState } from "react";
import {
  attachedScripts, LESE_FILE_BYTES, LESE_MAX_FILES, LeseAssetError, newLeseGuid, removeLeseAsset, saveLeseAsset, validLeseName,
  type LeseAsset, type ProjectLese,
} from "@/lib/projects/project-lese";
import { ScriptSessionError, type ProjectScriptSession, type ScriptSnapshot } from "@/lib/workbench/project-script-service";
import type { projectScriptCopy } from "./project-script-copy";

type Draft = { file: LeseAsset; targets: (string | null)[] };
type Notice = keyof ReturnType<typeof projectScriptCopy>;
type Pending = { kind: "confirmDiscard" | "confirmDelete"; run: () => void };

function editing(assets: ProjectLese, file: LeseAsset): Draft {
  return { file, targets: assets.bindings.filter(link => link.script_guid === file.guid).map(link => link.model_id) };
}

function errorLabel(error: unknown, reading = false): Notice {
  if (error instanceof LeseAssetError) {
    switch (error.issue) {
      case "name": return "nameHint";
      case "size": case "sensitive": case "target": case "duplicate": return error.issue;
      default: return "invalid";
    }
  }
  if (error instanceof ScriptSessionError && error.issue === "authority") return "stale";
  if ((error as { statusCode?: number })?.statusCode === 409) return "conflict";
  if ((error as { statusCode?: number })?.statusCode === 422) return "target";
  return reading ? "read" : "unavailable";
}

export function useProjectScripts(session: ProjectScriptSession, modelIds: string[], selected: string | null, modelOnly: boolean) {
  const [target] = useState(() => selected && modelIds.includes(selected) ? selected : null);
  const [filtered, setFiltered] = useState(modelOnly && target !== null);
  const [snapshot, setSnapshot] = useState<ScriptSnapshot>();
  const [readGeneration, setReadGeneration] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<Notice>();
  const [pending, setPending] = useState<Pending>();
  const [reload, setReload] = useState<{ filtered: boolean; guid?: string | null }>({ filtered });
  const request = useRef(false);
  const assets = snapshot?.lese;
  const original = assets?.scripts.find(file => file.guid === draft?.file.guid);
  const savedTargets = assets && original ? new Set(editing(assets, original).targets) : undefined;
  const dirty = !!draft && (!original || !savedTargets || original.name !== draft.file.name ||
    original.source !== draft.file.source || savedTargets.size !== draft.targets.length ||
    draft.targets.some(id => !savedTargets.has(id)));
  const blocked = message === "stale" || message === "conflict" || message === "unavailable";
  const files = assets ? (filtered ? attachedScripts(assets, target) : assets.scripts) : [];

  useEffect(() => {
    let active = true;
    session.read().then(result => {
      if (!active) return;
      setSnapshot(result);
      // A successful reread starts a fresh native undo history. An in-place save does not.
      setReadGeneration(previous => previous + 1);
      const { lese } = result;
      // Only the first open may choose a default. A reload follows identity, never a name or row.
      const visible = reload.filtered ? attachedScripts(lese, target) : lese.scripts;
      const file = reload.guid === undefined
        ? attachedScripts(lese, modelOnly ? target : null)[0] ?? visible[0]
        : visible.find(entry => entry.guid === reload.guid);
      setDraft(file && editing(lese, file));
      setMessage(undefined);
    }, error => {
      if (active) setMessage(current => current === "conflict" || current === "unavailable" ? current : errorLabel(error, true));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [session, reload, target, modelOnly]);

  useEffect(() => {
    if (!dirty) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);

  function update(next: Draft) {
    setDraft(next);
    if (!blocked) setMessage(undefined);
  }

  function switchTo(run: () => void) {
    if (busy || pending) return;
    if (dirty) setPending({ kind: "confirmDiscard", run });
    else run();
  }

  function changeFilter() {
    if (!assets || target === null) return;
    const next = filtered ? assets.scripts : attachedScripts(assets, target);
    if (draft && next.some(file => file.guid === draft.file.guid)) {
      setFiltered(!filtered);
      return;
    }
    switchTo(() => {
      setFiltered(!filtered);
      setDraft(undefined);
      if (!blocked) setMessage(undefined);
    });
  }

  function create(file?: File) {
    if (!assets || blocked || request.current) return;
    if (assets.scripts.length >= LESE_MAX_FILES) { setMessage("size"); return; }
    if (file && file.size > LESE_FILE_BYTES) { setMessage("size"); return; }
    if (file && !validLeseName(file.name)) { setMessage("nameHint"); return; }
    switchTo(() => {
      const taken = new Set(assets.scripts.map(item => item.name.toLowerCase()));
      let n = 1;
      while (taken.has("script" + n + ".lese")) n++;
      const name = file?.name ?? "Script" + n + ".lese";
      const open = (source: string) => {
        // A model left selected behind the Projects tab is not the requested attachment.
        update({ file: { guid: newLeseGuid(), name, source }, targets: [modelOnly || filtered ? target : null] });
        if (taken.has(name.toLowerCase())) setMessage("duplicate");
      };
      if (!file) { open(""); return; }
      setBusy(true);
      file.arrayBuffer().then(bytes => {
        const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
        if (!source.trim() || source.includes("\0")) throw new LeseAssetError("source");
        open(source);
      }).catch(() => setMessage("invalid")).finally(() => setBusy(false));
    });
  }

  async function commit(deleting: boolean) {
    if (!snapshot || !draft || blocked || busy || request.current || (!deleting && !dirty)) return;
    request.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const next = deleting ? removeLeseAsset(snapshot.lese, draft.file.guid)
        : saveLeseAsset(snapshot.lese, draft.file, draft.targets, modelIds);
      const saved = await session.save(snapshot.revision, next);
      setSnapshot(saved);
      const visible = filtered ? attachedScripts(saved.lese, target) : saved.lese.scripts;
      const active = visible.find(f => f.guid === draft.file.guid);
      setDraft(active && editing(saved.lese, active));
      setMessage("saved");
    } catch (error) {
      setMessage(errorLabel(error));
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  return {
    snapshot, readGeneration, draft, original, dirty, busy, pending, message, update, create, switchTo,
    target, filtered, files, changeFilter, blocked,
    canSave: !!draft && !busy && dirty && !pending && !blocked,
    save: () => { if (!pending && !blocked) void commit(false); },
    select: (file: LeseAsset) => switchTo(() => { if (assets) update(editing(assets, file)); }),
    reload: () => switchTo(() => { setBusy(true); setReload({ filtered, guid: draft?.file.guid ?? null }); }),
    remove: () => {
      if (original) setPending({ kind: "confirmDelete", run: () => void commit(true) });
      else switchTo(() => { setDraft(undefined); setMessage(undefined); });
    },
    confirm: () => { setPending(undefined); pending?.run(); },
    cancel: () => setPending(undefined),
  };
}
