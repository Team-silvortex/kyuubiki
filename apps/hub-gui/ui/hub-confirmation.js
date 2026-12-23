import { bundleCreationCopy } from "./hub-bundle-creation-copy.js";
// Tauri's dialog plugin replaces window.confirm with a Promise on desktop.
// Missing capabilities and dismissed dialogs must never mean "yes".
export async function explicitApproval(ask, message) {
    try {
        return (await ask(message)) === true;
    }
    catch {
        return false;
    }
}
let pending = false;
export async function confirmHub(message) {
    if (pending)
        return false;
    pending = true;
    let dialog;
    const life = new AbortController();
    const disabled = [];
    let previous;
    try {
        if (!("__TAURI_INTERNALS__" in window)) {
            return await explicitApproval(value => window.confirm(value), message);
        }
        dialog = document.createElement("dialog");
        dialog.id = "hub-confirmation";
        const label = document.createElement("p");
        label.id = "hub-confirmation-message";
        label.textContent = message;
        dialog.setAttribute("aria-labelledby", label.id);
        const buttons = document.createElement("div");
        const cancel = document.createElement("button");
        const accept = document.createElement("button");
        cancel.type = accept.type = "button";
        cancel.id = "hub-confirm-cancel";
        accept.id = "hub-confirm-accept";
        cancel.autofocus = true;
        cancel.textContent = bundleCreationCopy(document.documentElement.lang).cancel;
        accept.textContent = "OK";
        buttons.append(cancel, accept);
        dialog.append(label, buttons);
        // WKWebView can expose an empty accessibility tree for stacked showModal
        // prompts. Use the existing modal boundary and disable its other controls.
        const owner = document.querySelector("dialog:modal");
        if (owner) {
            previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
            for (const child of Array.from(owner.children)) {
                if (child instanceof HTMLElement && !child.inert) {
                    disabled.push(child);
                    child.inert = true;
                }
            }
            dialog.setAttribute("role", "alertdialog");
            dialog.setAttribute("aria-modal", "true");
        }
        (owner ?? document.body).append(dialog);
        const modal = dialog;
        const answer = new Promise(resolve => {
            cancel.onclick = () => resolve(false);
            accept.onclick = () => resolve(true);
            modal.onclose = modal.oncancel = () => resolve(false);
            window.addEventListener("pagehide", () => resolve(false), { signal: life.signal });
            owner?.addEventListener("close", () => resolve(false), { signal: life.signal });
            owner?.addEventListener("cancel", event => {
                event.preventDefault();
                resolve(false);
            }, { signal: life.signal });
        });
        if (owner) {
            dialog.show();
            cancel.focus();
        }
        else
            dialog.showModal();
        return await answer;
    }
    catch {
        return false;
    }
    finally {
        life.abort();
        pending = false;
        if (dialog?.open)
            dialog.close();
        dialog?.remove();
        for (const child of disabled)
            child.inert = false;
        if (previous?.isConnected)
            previous.focus({ preventScroll: true });
    }
}
