// These messages are already localized. Do not classify user-supplied IDs as native errors.
export class HubLocalizedError extends Error {
}
export class HubCancelledAction extends HubLocalizedError {
}
export function rawErrorMessage(error) {
    return error instanceof Error ? error.message : String(error || "");
}
export function formatHubOperatorError(error, options = {}) {
    const raw = rawErrorMessage(error).trim();
    if (error instanceof HubLocalizedError && raw)
        return raw;
    const actionLabel = String(options?.actionLabel || "This action").trim();
    const service = String(options?.service || "").trim();
    const context = String(options?.context || "").trim();
    if (/request timed out:/i.test(raw)) {
        return `${actionLabel} timed out. Check runtime health and agent availability, then try again.`;
    }
    if (context === "log-read") {
        return `Couldn't read the ${service || "selected"} log right now. Check whether the runtime is running, then refresh the log again.`;
    }
    if (context === "desktop-status") {
        return "Couldn't refresh desktop packaging status right now. Check the local runtime tools and try again.";
    }
    if (/operation not permitted|permission denied|access denied|denied|eperm/i.test(raw)) {
        return `${actionLabel} needs additional local access. Check desktop permissions and try again.`;
    }
    if (/invalid analysis_domains|invalid analysis_families|invalid thermal_intents|missing label/i.test(raw)) {
        return `The workload catalog format is not valid for ${actionLabel.toLowerCase()}. Check the catalog entry and try again.`;
    }
    if (!raw) {
        return `${actionLabel} didn't complete. Try again after checking runtime state and inputs.`;
    }
    return `${actionLabel} didn't complete: ${raw}`;
}
