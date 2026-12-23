export function observation(title, value) {
    // The registered Rust host accepts text_field or button, not a DOM label.
    return { read: () => ({ role: "text_field", title, value: value(), enabled: true, editable: false, clicks: 0 }) };
}
// A trusted embedder registers this control with @leselang/bridge. Do not give
// the language runtime a WebView, DOM root, Tauri invoke or general JS evaluator.
export function createLeselangPageObservation(host) {
    return observation(host.surface, () => {
        const snapshot = host.state();
        const page = host.surface === "workbench" ? snapshot.sidebarSection : snapshot.page;
        if (typeof page !== "string")
            throw new Error("GUI page unavailable");
        return page;
    });
}
export function navigation(title, current, allowed, navigate) {
    let clicks = 0;
    return {
        read() {
            const value = current.read().value;
            return { role: "button", title, value, enabled: allowed(value, clicks), editable: false, clicks };
        },
        click(context) {
            context.commit(() => {
                if (!allowed(current.read().value, clicks))
                    throw new Error("GUI navigation not available from this location");
                navigate();
                clicks++;
            });
        },
    };
}
// Bind once for the lifetime of a shell. A keyboard takeover need not change
// the current URL, and an action or dialog can temporarily hide the target.
export function bindShellVisits(revision, busy) {
    let generation = 0;
    const revoke = () => { generation++; };
    for (const type of ["pointerdown", "keydown", "beforeinput", "pagehide"])
        window.addEventListener(type, revoke, { capture: true });
    document.addEventListener("visibilitychange", revoke);
    return () => {
        const start = generation;
        return () => start !== generation || document.hidden || busy() ||
            document.querySelector("dialog[open]") ? undefined : revision();
    };
}
// The same destination reached later by a person is not this visit's receipt.
// A different page can still be read to explain an interrupted transition.
export function fixedTransition(source, visit, title, target, from, move) {
    let expected = visit();
    const initial = source.read().value;
    let used = false;
    function current() {
        if (expected === undefined || !Number.isSafeInteger(expected) || visit() !== expected) {
            expected = undefined;
            return false;
        }
        return true;
    }
    const location = {
        read() {
            const page = source.read();
            return !current() && page.value === target ? { ...page, value: "expired" } : page;
        },
    };
    const button = navigation(title, location, page => !used && current() && page === initial && from(page), () => {
        used = true;
        const before = expected;
        expected = undefined;
        move();
        const after = visit();
        if (before === undefined || after === undefined || !Number.isSafeInteger(after) ||
            after <= before || source.read().value !== target)
            throw Error("GUI navigation did not settle");
        expected = after;
    });
    return { location, button };
}
