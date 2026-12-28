import { studyComposerCopy } from "./hub-study-composer-copy.js";
const element = (id) => document.getElementById(id);
export function bindStudyComposer(host) {
    const home = element("home-study");
    const request = element("home-study-request");
    const type = element("home-study-route");
    const settings = element("home-study-advanced");
    const hint = element("home-study-hint");
    const slot = element("home-study-action");
    const action = element("hub-mission-open");
    const anchor = element("model-control-open");
    const room = element("mission-room");
    const review = element("mission-request-review");
    const reviewed = element("mission-request-reviewed");
    const start = element("mission-start");
    const forms = host.forms;
    const copy = () => studyComposerCopy(host.language());
    let rejection = "";
    let goal = "";
    let resuming = false;
    const free = () => type.value === "harness";
    let needsChoice = false;
    let composing = false;
    let primaryLabel = action.textContent;
    type.add(new Option("Harness", "harness"));
    type.add(new Option("", ""));
    for (const route of forms.routes)
        type.add(new Option("", route));
    function propose() {
        const t = copy();
        const text = request.value.trim();
        const match = free() ? null : forms.suggest(text, type.value);
        const tooLong = text.length > 1000;
        const message = tooLong ? t.length : rejection ? t.blocked + " " + rejection :
            free() ? (text ? "Harness · Lese" : "") : match ? forms.label(match.mode, t) : needsChoice ? t.choose : "";
        if (hint.textContent !== message)
            hint.textContent = message;
        hint.toggleAttribute("data-warning", tooLong || !!rejection || needsChoice);
        request.setAttribute("aria-invalid", String(tooLong || !!rejection));
        action.textContent = !home.hidden && (text || type.value) ? t.review : primaryLabel;
        element("home-study-help").textContent = free() ? t.harnessHelp : t.help;
        return match;
    }
    // Keep one study command in the app. A pending receipt always takes priority.
    function position() {
        const visible = !host.live() && !home.parentElement?.closest(".hidden, [hidden]");
        home.hidden = !visible;
        if (visible && !slot.contains(action))
            slot.append(action);
        if (!visible && slot.contains(action))
            anchor.before(action);
        propose();
    }
    function canStart() {
        if (resuming)
            return Boolean(goal);
        return goal ? free() && request.value.trim() === goal : !forms.missing() && (!forms.draft?.check || reviewed.checked);
    }
    function reviewCopy() {
        const t = copy();
        const draft = forms.draft;
        review.hidden = (!draft && !goal) || host.live();
        room.toggleAttribute("data-request", !review.hidden);
        element("mission-request-check").hidden = review.hidden || !draft?.check;
        if (review.hidden)
            return;
        if (goal) {
            element("mission-hide").textContent = t.edit;
            element("mission-request-text").hidden = false;
            element("mission-request-text").textContent = goal;
            element("mission-request-note").textContent = "";
            start.disabled = host.busy() || !canStart();
            return;
        }
        if (!draft)
            return;
        element("mission-hide").textContent = t.edit;
        const original = element("mission-request-text");
        const preference = draft.priorGoal !== undefined;
        original.hidden = preference;
        original.textContent = preference ? "" : draft.text;
        element("mission-request-note").textContent = [
            forms.label(draft.mode, t), draft.check ? t.partial : "",
            preference ? t.note : draft.check ? "" : t.fixed, forms.guidance(),
        ].filter(Boolean).join(" · ");
        reviewed.disabled = forms.missing();
        element("mission-request-ack").textContent = t.ack;
        start.disabled = host.busy() || !canStart();
    }
    function refresh(label) {
        primaryLabel = label;
        const t = copy();
        element("home-study-label").textContent = t.title;
        element("home-study-settings").textContent = t.advanced;
        element("home-study-route-label").textContent = t.route;
        request.placeholder = free() ? t.prompt : t.example;
        type.options[1].text = t.auto;
        forms.routes.forEach((id, i) => { type.options[i + 2].text = forms.label(id, t); });
        position();
        reviewCopy();
    }
    function reset() {
        if (goal)
            host.free(false);
        resuming = false;
        goal = "";
        forms.reset();
        reviewed.checked = false;
        element("mission-request-text").textContent = "";
        reviewCopy();
    }
    function focus() {
        if (host.live())
            return host.open();
        if (home.hidden) {
            host.showStudyHome();
            position();
        }
        request.focus();
    }
    function preview() {
        if (composing || room.open)
            return;
        if (host.live() || home.hidden)
            return focus();
        if (host.busy())
            return;
        const text = request.value.trim();
        const match = propose();
        if (text.length > 1000 || (free() && !text))
            return focus();
        if (goal)
            reset();
        if (text && free()) {
            reset();
            goal = text;
            host.free(true);
            request.focus({ preventScroll: true });
        }
        else if (!text) {
            reset();
            const selected = forms.routes.find(id => id === type.value);
            if (selected)
                forms.select(selected);
        }
        else if (!match) {
            needsChoice = true;
            propose();
            settings.open = true;
            return type.focus();
        }
        else {
            rejection = forms.preview(text, match);
            if (rejection) {
                propose();
                request.focus();
                return;
            }
        }
        reviewed.checked = false;
        // Native dialog close restores the element focused before showModal,
        // including on Escape. Don't steal focus from a later click in "close".
        if (forms.draft)
            request.focus({ preventScroll: true });
        host.open();
        if (forms.draft)
            review.scrollIntoView({ block: "nearest" });
    }
    function invalidate() {
        if (!forms.draft?.check || host.live())
            return;
        reviewed.checked = false;
        reviewCopy();
    }
    const brief = element("mission-brief");
    for (const event of ["input", "change"]) {
        brief.addEventListener(event, e => {
            if (e.target !== reviewed)
                invalidate();
        });
    }
    room.addEventListener("close", () => {
        if (room.open || host.live() || !forms.draft)
            return;
        invalidate();
    });
    reviewed.addEventListener("change", reviewCopy);
    function edited() {
        needsChoice = false;
        rejection = "";
        if (!composing)
            propose();
    }
    request.addEventListener("compositionstart", () => { composing = true; });
    request.addEventListener("compositionend", () => { composing = false; edited(); });
    request.addEventListener("input", edited);
    request.addEventListener("keydown", event => {
        if (composing || event.isComposing || event.keyCode === 229 || event.repeat)
            return;
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            preview();
        }
    });
    type.addEventListener("change", () => {
        request.placeholder = free() ? copy().prompt : copy().example;
        edited();
    });
    action.addEventListener("click", preview);
    const navigation = new MutationObserver(position);
    for (const target of [element("projects-panel"), home.closest("[data-projects-pane]")]) {
        if (target)
            navigation.observe(target, { attributes: true, attributeFilter: ["class", "hidden"] });
    }
    function resume(label) {
        if (room.open || host.live() || host.busy())
            return;
        reset();
        resuming = true;
        goal = label;
        host.free(true);
        host.open();
    }
    return { refresh, canStart, reset, invalidate, focus, resume, get resuming() { return resuming; },
        get goal() { return goal; } };
}
