"use strict";
const key = "kyuubiki.hub.showEventBar.v1";
function bindEventPreference(bar, toggle, assistant, shortcut) {
    function show(visible) {
        toggle.checked = visible;
        (visible ? bar : shortcut).append(assistant);
        shortcut.hidden = visible;
        bar.hidden = !visible;
    }
    try {
        show(localStorage.getItem(key) !== "false");
    }
    catch {
        show(true);
    }
    toggle.addEventListener("change", () => {
        show(toggle.checked);
        try {
            localStorage.setItem(key, String(toggle.checked));
        }
        catch { /* Keep the choice for this session. */ }
    });
    window.addEventListener("storage", e => {
        if (e.key === key || e.key === null)
            show(e.newValue !== "false");
    });
}
const bar = document.getElementById("hub-event-bar");
const toggle = document.querySelector("#hub-show-event-bar");
const assistant = document.getElementById("hub-assistant-fab");
const shortcut = document.getElementById("hub-assistant-shortcut");
if (bar && toggle && assistant && shortcut)
    bindEventPreference(bar, toggle, assistant, shortcut);
