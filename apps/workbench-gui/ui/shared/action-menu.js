const more = {
    en: "More actions", zh: "更多操作", "zh-tw": "更多操作", ja: "その他の操作", es: "Más acciones",
    ar: "إجراءات إضافية", bn: "আরও পদক্ষেপ", cs: "Další akce", da: "Flere handlinger",
    de: "Weitere Aktionen", el: "Περισσότερες ενέργειες", fa: "اقدام‌های بیشتر", fi: "Lisää toimintoja",
    fr: "Autres actions", he: "פעולות נוספות", hi: "और कार्रवाइयाँ", id: "Tindakan lainnya",
    it: "Altre azioni", ko: "추가 작업", ms: "Tindakan lain", nl: "Meer acties",
    no: "Flere handlinger", pl: "Więcej czynności", "pt-br": "Mais ações", ro: "Mai multe acțiuni",
    ru: "Другие действия", sv: "Fler åtgärder", sw: "Vitendo zaidi", ta: "மேலும் செயல்கள்",
    th: "การดำเนินการเพิ่มเติม", tr: "Diğer işlemler", uk: "Інші дії", ur: "مزید کارروائیاں", vi: "Thao tác khác",
};
function placeMenu(menu, origin, pointer) {
    const anchor = pointer ? new DOMRect(pointer.clientX, pointer.clientY) : origin.getBoundingClientRect();
    const gap = 4;
    const inset = 8;
    const below = window.innerHeight - anchor.bottom - gap - inset;
    const above = anchor.top - gap - inset;
    const upwards = below < menu.scrollHeight + 2 && above > below;
    menu.style.maxHeight = Math.max(0, upwards ? above : below) + "px";
    const rtl = getComputedStyle(origin).direction === "rtl";
    const alignLeft = pointer ? !rtl : rtl;
    const left = alignLeft ? anchor.left : anchor.right - menu.offsetWidth;
    menu.style.left = Math.max(inset, Math.min(left, window.innerWidth - menu.offsetWidth - inset)) + "px";
    menu.style.top = (upwards ? anchor.top - menu.offsetHeight - gap : anchor.bottom + gap) + "px";
}
// Keep the actual buttons in their original subtree: neither action delegation
// nor the automation selectors should need a second path for a floating menu.
export function bindActionMenu(details) {
    const toolbar = details.parentElement;
    const trigger = details.querySelector("summary");
    const menu = details.querySelector(":scope > div");
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let showing;
    let returnTo = trigger;
    const floating = typeof menu.showPopover === "function";
    if (floating)
        menu.setAttribute("popover", "manual");
    else
        details.dataset.inlineMenu = "";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-keyshortcuts", "Shift+F10");
    menu.setAttribute("role", "menu");
    const source = details.closest("[lang]") ?? document.documentElement;
    function translate() {
        const locale = source.lang.toLowerCase();
        const name = more[locale] ?? more[locale.split("-")[0]] ?? more.en;
        trigger.title = name;
        trigger.setAttribute("aria-label", name);
        menu.setAttribute("aria-label", name);
    }
    translate();
    const translations = new MutationObserver(translate);
    translations.observe(source, { attributes: true, attributeFilter: ["lang"] });
    function choices() {
        return Array.from(menu.querySelectorAll("button:enabled:not([hidden])"))
            .filter(button => button.getClientRects().length);
    }
    function close(restore = false) {
        showing?.abort();
        showing = undefined;
        if (floating && menu.matches(":popover-open"))
            menu.hidePopover();
        details.open = false;
        if (restore) {
            const target = returnTo.getClientRects().length && !returnTo.matches(":disabled") ? returnTo : trigger;
            target.focus({ preventScroll: true });
        }
    }
    function open(last = false, origin = trigger, pointer) {
        if (showing)
            return;
        if (!trigger.getClientRects().length)
            return close();
        returnTo = origin;
        details.open = true;
        showing = new AbortController();
        const options = { signal: showing.signal, capture: true };
        for (const button of Array.from(menu.querySelectorAll("button"))) {
            button.setAttribute("role", "menuitem");
            button.tabIndex = -1;
        }
        if (floating) {
            menu.showPopover();
            placeMenu(menu, origin, pointer);
        }
        const items = choices();
        (items.at(last ? -1 : 0) ?? trigger).focus({ preventScroll: true });
        menu.scrollTop = last ? menu.scrollHeight : 0;
        function outside(event) {
            if (event.target instanceof Node && !details.contains(event.target))
                close();
        }
        document.addEventListener("pointerdown", outside, options);
        document.addEventListener("focusin", outside, options);
        // A scroll that revealed the trigger can be delivered after the menu opened.
        // Only dismiss a floating menu when its anchor has actually moved.
        const openedAt = floating ? origin.getBoundingClientRect() : null;
        const dismiss = () => close(menu.contains(document.activeElement));
        document.addEventListener("scroll", event => {
            if (!openedAt || event.target === menu)
                return;
            const current = origin.getBoundingClientRect();
            if (current.left !== openedAt.left || current.top !== openedAt.top)
                dismiss();
        }, options);
        menu.addEventListener("kyuubiki:before-desktop-dialog", dismiss, options);
        window.addEventListener("resize", dismiss, options);
        // Scripted navigation can hide the parent without a pointer or focus event.
        const visibility = new ResizeObserver(() => {
            if (!trigger.getClientRects().length)
                close();
        });
        visibility.observe(trigger);
        options.signal.addEventListener("abort", () => visibility.disconnect());
    }
    function inToolbar(event) {
        return event.target instanceof Element && !menu.contains(event.target) &&
            !event.target.closest("input,textarea,select,[contenteditable=true]");
    }
    toolbar.addEventListener("contextmenu", event => {
        if (!inToolbar(event))
            return;
        event.preventDefault();
        const button = event.target.closest("button");
        open(false, button ?? trigger, event);
    }, { signal });
    toolbar.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.isComposing)
            return;
        if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && inToolbar(event)) {
            event.preventDefault();
            open(false, event.target instanceof HTMLButtonElement ? event.target : trigger);
            return;
        }
        if (!details.contains(event.target))
            return;
        if (event.repeat && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            return;
        }
        if (event.key === "Escape" && details.open) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
        else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (!details.open)
                return open(event.key === "ArrowUp" || event.key === "End");
            const items = choices();
            if (!items.length)
                return;
            const index = items.findIndex(item => item === document.activeElement);
            // Shift+Tab can leave focus on the summary, which isn't an item.
            const next = event.key === "Home" ? 0 : event.key === "End" || (index < 0 && event.key === "ArrowUp") ? items.length - 1
                : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
            items[next].focus();
        }
    }, { signal });
    // Register the dismissal handlers before a second command can take focus.
    // The native toggle event arrives in a later task, even for keyboard clicks.
    trigger.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0)
            return;
        event.preventDefault();
        if (details.open)
            close();
        else
            open();
    }, { signal });
    details.addEventListener("toggle", () => {
        if (details.open)
            open();
        else if (showing)
            close();
    }, { signal });
    menu.addEventListener("click", event => {
        if (event.target instanceof Element && event.target.closest("button"))
            close(true);
    }, { signal });
    return () => {
        lifetime.abort();
        translations.disconnect();
        close();
    };
}
export function mountShellActionMenus() {
    document.querySelectorAll("details[data-action-menu]").forEach(details => bindActionMenu(details));
}
