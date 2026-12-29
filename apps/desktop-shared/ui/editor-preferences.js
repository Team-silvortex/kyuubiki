// The editor owns display preferences. Never forward its settings object or native commands.
import { settingsShortcut } from "./platform.js";
const protocol = "kyuubiki:editor-preferences/v1";
const shellOrigins = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);
const themes = ["linen", "marine", "graphite"];
export function connectEditorPreferences(host, view, setTheme, setHints) {
    if (host.parent === host || new URLSearchParams(host.location.search).get("desktopLayout") !== "1")
        return;
    const receive = (event) => {
        if (event.source !== host.parent || !shellOrigins.has(event.origin) || event.data?.type !== protocol)
            return;
        const { action, value } = event.data;
        if (action === "read") {
            const { theme, hints, themeLabel, hintsLabel, hintsHelp, themes: names } = view;
            host.parent.postMessage({
                type: protocol, action: "display", theme, hints, themeLabel, hintsLabel, hintsHelp,
                themes: { linen: names.linen, marine: names.marine, graphite: names.graphite },
            }, event.origin);
        }
        else if (action === "theme" && themes.includes(value)) {
            setTheme(value);
        }
        else if (action === "hints" && typeof value === "boolean") {
            setHints(value);
        }
    };
    const key = (event) => {
        if (!settingsShortcut(event) || host.document.querySelector("dialog[open], [aria-modal=true]:not([hidden])"))
            return;
        event.preventDefault();
        host.parent.postMessage({ type: protocol, action: "open" }, "*");
    };
    host.addEventListener("message", receive);
    host.addEventListener("keydown", key);
    // No values are sent until a native parent requests them, including after language changes.
    host.parent.postMessage({ type: protocol, action: "ready" }, "*");
    return () => {
        host.removeEventListener("message", receive);
        host.removeEventListener("keydown", key);
    };
}
export function mountEditorPreferences(frame, section, open, origin = "http://127.0.0.1:3000") {
    const dialog = section.closest("dialog");
    const send = (action, value) => {
        if (dialog.open && frame.src && new URL(frame.src).origin === origin) {
            frame.contentWindow?.postMessage({ type: protocol, action, value }, origin);
        }
    };
    const theme = document.createElement("select");
    theme.id = "editor-theme";
    for (const id of themes)
        theme.add(new Option(id, id));
    const hints = document.createElement("input");
    hints.type = "checkbox";
    hints.id = "editor-shortcut-hints";
    const themeLabel = document.createElement("span");
    const hintsLabel = document.createElement("span");
    const help = document.createElement("small");
    help.id = "editor-shortcut-help";
    hints.setAttribute("aria-describedby", help.id);
    const editor = document.createElement("div");
    const sharedSection = !section.hidden;
    for (const [caption, control] of [[themeLabel, theme], [hintsLabel, hints]]) {
        const label = document.createElement("label");
        label.append(caption, control);
        editor.append(label);
    }
    editor.append(help);
    section.append(editor);
    editor.hidden = true;
    theme.onchange = () => send("theme", theme.value);
    hints.onchange = () => send("hints", hints.checked);
    let resume = null;
    function refresh() {
        const active = document.activeElement;
        if (dialog.open && (active === theme || active === hints)) {
            // Preserve the keyboard route while the old editor fields are unavailable.
            resume = active === theme ? theme : hints;
            dialog.focus({ preventScroll: true });
        }
        editor.hidden = true;
        section.hidden = !sharedSection;
        send("read");
    }
    frame.addEventListener("load", refresh);
    window.addEventListener("message", event => {
        if (event.source !== frame.contentWindow || event.origin !== origin || event.data?.type !== protocol)
            return;
        const data = event.data;
        if (data.action === "open")
            return open();
        if (data.action === "ready")
            return send("read");
        if (!dialog.open || data.action !== "display" || !themes.includes(data.theme) || typeof data.hints !== "boolean")
            return;
        if (![data.themeLabel, data.hintsLabel, data.hintsHelp, ...themes.map(id => data.themes?.[id])]
            .every(text => typeof text === "string" && text.length <= 512))
            return;
        themeLabel.textContent = data.themeLabel;
        hintsLabel.textContent = data.hintsLabel;
        help.textContent = data.hintsHelp;
        for (const option of Array.from(theme.options))
            option.text = data.themes[option.value];
        theme.value = data.theme;
        hints.checked = data.hints;
        section.hidden = false;
        editor.hidden = false;
        if (document.activeElement === dialog)
            resume?.focus();
        resume = null;
    });
    return () => {
        resume = null;
        refresh();
    };
}
