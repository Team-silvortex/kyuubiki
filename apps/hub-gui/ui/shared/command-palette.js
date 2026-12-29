import { detectDesktopPlatform } from "./platform.js";
export function mountShellPalette(host, pages, showSettings, panels = []) {
    const trigger = document.querySelector("[data-command-trigger]");
    if (!trigger)
        return;
    trigger.hidden = false;
    const enabled = (button) => button.isConnected && !button.matches(":disabled");
    const text = (button) => (button.querySelector("span:last-child") ?? button).textContent?.trim() ?? "";
    return mountCommandPalette(trigger, () => {
        const commands = pages.map(({ page, button, tab, aliases }) => {
            const parent = pages.find(item => item.page === page && !item.tab);
            return {
                available: () => enabled(button) && (!parent || enabled(parent.button)),
                label: text(button),
                group: tab && parent ? text(parent.button) : document.title.split(" · ")[0],
                keywords: [page, tab, aliases].join(" "),
                open: () => tab ? host.invoke("nav/openTab", { page, tab }) : host.invoke("nav/open", { page }),
                afterClose: () => {
                    // Some destinations hide their entire navigation bar after the transition.
                    const target = [button, parent?.button].find(node => node?.getClientRects().length && enabled(node));
                    if (target)
                        return target.focus();
                    const id = button.getAttribute("aria-controls");
                    const pane = id && document.getElementById(id);
                    if (pane && pane.getClientRects().length)
                        pane.focus();
                },
            };
        });
        for (const { button, keywords, show } of panels) {
            commands.push({ label: text(button), group: "Kyuubiki", keywords, available: () => enabled(button), afterClose: show });
        }
        const settings = document.querySelector("#desktop-settings-open");
        if (settings && showSettings)
            commands.push({
                label: text(settings), group: "Kyuubiki", keywords: "settings preferences language",
                available: () => enabled(settings),
                afterClose: showSettings,
            });
        return commands;
    });
}
const words = {
    en: ["Go to…", "No matching pages", "Could not open this page"],
    zh: ["转到…", "没有匹配的页面", "无法打开此页面"],
    "zh-tw": ["前往…", "找不到相符的頁面", "無法開啟此頁面"],
    ja: ["移動先を検索…", "一致するページがありません", "ページを開けません"],
    es: ["Ir a…", "No hay páginas coincidentes", "No se pudo abrir la página"],
    ar: ["انتقل إلى…", "لا توجد صفحات مطابقة", "تعذر فتح الصفحة"],
    bn: ["যান…", "কোনো পৃষ্ঠা মেলেনি", "পৃষ্ঠা খোলা যায়নি"],
    cs: ["Přejít na…", "Žádné odpovídající stránky", "Stránku nelze otevřít"],
    da: ["Gå til…", "Ingen matchende sider", "Kunne ikke åbne siden"],
    de: ["Gehe zu…", "Keine passenden Seiten", "Seite konnte nicht geöffnet werden"],
    el: ["Μετάβαση σε…", "Δεν βρέθηκαν σελίδες", "Αδυναμία ανοίγματος της σελίδας"],
    fa: ["رفتن به…", "صفحه‌ای یافت نشد", "صفحه باز نشد"],
    fi: ["Siirry…", "Ei vastaavia sivuja", "Sivua ei voitu avata"],
    fr: ["Aller à…", "Aucune page correspondante", "Impossible d’ouvrir cette page"],
    he: ["מעבר אל…", "אין דפים תואמים", "לא ניתן לפתוח את הדף"],
    hi: ["यहाँ जाएँ…", "कोई पेज नहीं मिला", "पेज नहीं खुल सका"],
    id: ["Buka…", "Tidak ada halaman yang cocok", "Halaman tidak dapat dibuka"],
    it: ["Vai a…", "Nessuna pagina corrispondente", "Impossibile aprire la pagina"],
    ko: ["이동…", "일치하는 페이지 없음", "페이지를 열 수 없습니다"],
    ms: ["Pergi ke…", "Tiada halaman sepadan", "Halaman tidak dapat dibuka"],
    nl: ["Ga naar…", "Geen overeenkomende pagina’s", "Kan de pagina niet openen"],
    no: ["Gå til…", "Ingen treff", "Kunne ikke åpne siden"],
    pl: ["Przejdź do…", "Brak pasujących stron", "Nie można otworzyć strony"],
    "pt-br": ["Ir para…", "Nenhuma página encontrada", "Não foi possível abrir a página"],
    ro: ["Mergi la…", "Nicio pagină găsită", "Pagina nu a putut fi deschisă"],
    ru: ["Перейти к…", "Нет подходящих страниц", "Не удалось открыть страницу"],
    sv: ["Gå till…", "Inga matchande sidor", "Det gick inte att öppna sidan"],
    sw: ["Nenda kwa…", "Hakuna kurasa zinazolingana", "Imeshindwa kufungua ukurasa"],
    ta: ["செல்க…", "பொருந்தும் பக்கங்கள் இல்லை", "பக்கத்தைத் திறக்க முடியவில்லை"],
    th: ["ไปที่…", "ไม่พบหน้าที่ตรงกัน", "เปิดหน้านี้ไม่ได้"],
    tr: ["Git…", "Eşleşen sayfa yok", "Sayfa açılamadı"],
    uk: ["Перейти до…", "Немає відповідних сторінок", "Не вдалося відкрити сторінку"],
    ur: ["جائیں…", "کوئی صفحہ نہیں ملا", "صفحہ نہیں کھل سکا"],
    vi: ["Đi tới…", "Không có trang phù hợp", "Không thể mở trang"],
};
function normalize(text) {
    return text.normalize("NFKC").toLowerCase().replace(/[\s/._:>-]+/gu, " ").trim();
}
// Search only ranks known destinations. The query is never an action or a payload.
export function matchDestinations(entries, query) {
    const key = normalize(query);
    if (!key)
        return query.trim() ? [] : entries;
    const terms = key.split(" ");
    return entries.map(entry => {
        const name = normalize(entry.label);
        const aliases = normalize(entry.keywords);
        const all = name + " " + normalize(entry.group) + " " + aliases;
        const rank = name === key ? 0 : name.startsWith(key) ? 1 : aliases.split(" ").includes(key) ? 2 :
            name.includes(key) ? 3 : terms.every(token => all.includes(token)) ? 4 : -1;
        return { entry, rank };
    }).filter(row => row.rank >= 0).sort((a, b) => a.rank - b.rank).map(row => row.entry);
}
export function mountCommandPalette(trigger, collect, language = () => document.documentElement.lang) {
    const dialog = document.createElement("dialog");
    dialog.id = "command-palette";
    const header = document.createElement("div");
    const input = document.createElement("input");
    const list = document.createElement("div");
    list.id = "command-destinations";
    list.role = "listbox";
    input.role = "combobox";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 120;
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-autocomplete", "list");
    const escape = document.createElement("button");
    escape.type = "button";
    escape.textContent = "Esc";
    escape.onclick = () => dialog.close();
    const status = document.createElement("p");
    status.role = "status";
    header.append(input, escape);
    dialog.append(header, list, status);
    document.body.append(dialog);
    let catalog = [];
    let matches = [];
    let active = 0;
    let pending = null;
    let disposed = false;
    const copy = () => {
        const lang = language().toLowerCase();
        return words[lang] ?? words[lang.split("-")[0]] ?? words.en;
    };
    function translate() {
        const [label] = copy();
        const shortcut = detectDesktopPlatform() === "macos" ? "⌘ ⇧ P" : "Ctrl + Shift + P";
        trigger.title = label + " (" + shortcut + ")";
        input.placeholder = label;
        for (const element of [dialog, trigger, input, list])
            element.setAttribute("aria-label", label);
    }
    function revealActive() {
        if (dialog.open)
            list.children[active]?.scrollIntoView({ block: "nearest" });
    }
    function select(next) {
        if (!matches.length)
            return;
        list.children[active]?.setAttribute("aria-selected", "false");
        active = (next + matches.length) % matches.length;
        const row = list.children[active];
        row.setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", row.id);
        revealActive();
    }
    async function choose(item) {
        if (!item || pending || !dialog.open || disposed)
            return;
        if (item.available?.() === false) {
            status.textContent = copy()[2];
            return;
        }
        const request = Symbol();
        pending = request;
        input.readOnly = true;
        status.textContent = "";
        try {
            await item.open?.();
            if (disposed || pending !== request || !dialog.open)
                return;
            dialog.close();
            item.afterClose?.();
        }
        catch {
            if (!disposed && pending === request && dialog.open)
                status.textContent = copy()[2];
        }
        finally {
            if (pending === request) {
                pending = null;
                input.readOnly = false;
            }
        }
    }
    function render() {
        matches = matchDestinations(catalog.filter(item => item.available?.() !== false), input.value);
        input.removeAttribute("aria-activedescendant");
        status.textContent = matches.length ? "" : copy()[1];
        list.replaceChildren(...matches.map((item, index) => {
            const row = document.createElement("div");
            row.id = "command-option-" + index;
            row.role = "option";
            row.setAttribute("aria-selected", "false");
            const label = document.createElement("span");
            label.textContent = item.label;
            const group = document.createElement("small");
            group.textContent = item.group;
            row.append(label, group);
            row.onmousedown = event => event.preventDefault();
            row.onclick = () => void choose(item);
            return row;
        }));
        select(0);
    }
    function show() {
        if (disposed || document.querySelector("dialog[open], [aria-modal=true]:not([hidden])"))
            return;
        // Dismissing the picker retires its UI, not the host's navigation request.
        pending = null;
        input.readOnly = false;
        translate();
        catalog = collect();
        input.value = "";
        // Let the active menu restore its launcher before showModal remembers
        // a menu item that will be hidden as soon as focus leaves the menu.
        document.activeElement?.dispatchEvent(new Event("kyuubiki:before-desktop-dialog", { bubbles: true }));
        dialog.showModal();
        render();
        input.focus();
    }
    function keyboard(event) {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
            return;
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey &&
            (event.code === "KeyP" || event.key.toLowerCase() === "p")) {
            event.preventDefault();
            if (!event.repeat)
                show();
            return;
        }
        if (!dialog.open || event.target !== input)
            return;
        if (pending)
            return;
        switch (event.key) {
            case "ArrowDown":
                select(active + 1);
                break;
            case "ArrowUp":
                select(active - 1);
                break;
            case "Enter":
                if (!event.repeat)
                    void choose(matches[active]);
                break;
            default: return;
        }
        event.preventDefault();
    }
    input.oninput = render;
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-controls", dialog.id);
    trigger.setAttribute("aria-keyshortcuts", "Meta+Shift+P Control+Shift+P");
    trigger.addEventListener("click", show);
    translate();
    const watcher = new MutationObserver(translate);
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    // Focus stays in the input, so the browser won't reveal the chosen row on resize.
    const listSize = new ResizeObserver(revealActive);
    listSize.observe(list);
    window.addEventListener("keydown", keyboard, true);
    return () => {
        disposed = true;
        watcher.disconnect();
        listSize.disconnect();
        window.removeEventListener("keydown", keyboard, true);
        trigger.removeEventListener("click", show);
        dialog.remove();
    };
}
