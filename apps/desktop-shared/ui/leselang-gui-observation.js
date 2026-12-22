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
