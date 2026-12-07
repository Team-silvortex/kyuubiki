import { HUB_WORKLOAD_LIBRARY_LIMIT } from "./hub-app-config.js";
export const HUB_WORKLOAD_RECOVERY_KEY = "kyuubiki.hub.workloadRecovery.v1";
function bookmark(entry) {
    return JSON.stringify([entry.projectId, entry.bundlePath, entry.sourceKind]);
}
export function createWorkloadRecovery(storage = () => window.localStorage) {
    const marks = new Map();
    let unique = new Set();
    try {
        const rows = JSON.parse(storage().getItem(HUB_WORKLOAD_RECOVERY_KEY) || "[]");
        if (Array.isArray(rows)) {
            for (const row of rows.slice(0, HUB_WORKLOAD_LIBRARY_LIMIT)) {
                if (!Array.isArray(row) || row.length !== 4)
                    continue;
                const [id, path, source, stage] = row;
                if ([id, path, source].every(field => typeof field === "string" && field.length > 0)
                    && (stage === "needed" || stage === "visited")) {
                    marks.set(JSON.stringify([id, path, source]), stage);
                }
            }
        }
    }
    catch { /* Unavailable preferences must not block the project library. */ }
    function key(entry) {
        const local = bookmark(entry);
        // Ambiguous local attachments stay distinguishable in this window only.
        // Never copy a catalog's potentially signed download URL into preferences.
        return unique.has(local) ? local : JSON.stringify([local, entry.downloadUrl]);
    }
    function save() {
        const rows = [];
        for (const [mark, stage] of marks) {
            if (unique.has(mark))
                rows.push([...JSON.parse(mark), stage]);
        }
        try {
            if (rows.length)
                storage().setItem(HUB_WORKLOAD_RECOVERY_KEY, JSON.stringify(rows.slice(0, HUB_WORKLOAD_LIBRARY_LIMIT)));
            else
                storage().removeItem(HUB_WORKLOAD_RECOVERY_KEY);
        }
        catch { /* Retain the in-window recovery if storage is full or disabled. */ }
    }
    return {
        reconcile(entries) {
            const keys = entries.filter(e => e.projectId && e.bundlePath).map(bookmark);
            const seen = new Set();
            unique = new Set(keys);
            for (const k of keys) {
                if (seen.has(k))
                    unique.delete(k);
                seen.add(k);
            }
            const live = new Set(entries.map(key));
            let changed = false;
            for (const mark of marks.keys())
                if (!live.has(mark)) {
                    marks.delete(mark);
                    changed = true;
                }
            if (changed)
                save();
        },
        get: (entry) => marks.get(key(entry)),
        set(entry, stage) { marks.set(key(entry), stage); save(); },
        delete(entry) { if (marks.delete(key(entry)))
            save(); },
    };
}
