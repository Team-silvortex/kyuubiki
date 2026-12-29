// Shared shell chrome: project data, service controls and credentials do not belong here.
import { detectDesktopPlatform, settingsShortcut } from "./platform.js";
const labels = {
    en: ["Settings", "Close", "Show event bar", "Normal", "Warning", "Error", "Page guide"],
    zh: ["设置", "关闭", "显示事件栏", "正常", "警告", "错误", "页面指南"],
    "zh-tw": ["設定", "關閉", "顯示事件列", "正常", "警告", "錯誤", "頁面指南"],
    ja: ["設定", "閉じる", "イベントバーを表示", "正常", "警告", "エラー", "ページガイド"],
    es: ["Configuración", "Cerrar", "Mostrar la barra de eventos", "Normal", "Advertencia", "Error", "Guía de la página"],
    ar: ["الإعدادات", "إغلاق", "إظهار شريط الأحداث", "عادي", "تحذير", "خطأ", "دليل الصفحة"],
    bn: ["সেটিংস", "বন্ধ করুন", "ইভেন্ট বার দেখান", "স্বাভাবিক", "সতর্কতা", "ত্রুটি", "পৃষ্ঠার নির্দেশিকা"],
    cs: ["Nastavení", "Zavřít", "Zobrazit lištu událostí", "V pořádku", "Varování", "Chyba", "Průvodce stránkou"],
    da: ["Indstillinger", "Luk", "Vis hændelseslinje", "Normal", "Advarsel", "Fejl", "Sidevejledning"],
    de: ["Einstellungen", "Schließen", "Ereignisleiste anzeigen", "Normal", "Warnung", "Fehler", "Seitenhilfe"],
    el: ["Ρυθμίσεις", "Κλείσιμο", "Εμφάνιση γραμμής συμβάντων", "Κανονικό", "Προειδοποίηση", "Σφάλμα", "Οδηγός σελίδας"],
    fa: ["تنظیمات", "بستن", "نمایش نوار رویدادها", "عادی", "هشدار", "خطا", "راهنمای صفحه"],
    fi: ["Asetukset", "Sulje", "Näytä tapahtumapalkki", "Normaali", "Varoitus", "Virhe", "Sivun ohje"],
    fr: ["Paramètres", "Fermer", "Afficher la barre des événements", "Normal", "Avertissement", "Erreur", "Guide de la page"],
    he: ["הגדרות", "סגירה", "הצגת סרגל האירועים", "תקין", "אזהרה", "שגיאה", "מדריך לדף"],
    hi: ["सेटिंग्स", "बंद करें", "इवेंट बार दिखाएँ", "सामान्य", "चेतावनी", "त्रुटि", "पृष्ठ मार्गदर्शिका"],
    id: ["Pengaturan", "Tutup", "Tampilkan bilah peristiwa", "Normal", "Peringatan", "Kesalahan", "Panduan halaman"],
    it: ["Impostazioni", "Chiudi", "Mostra la barra degli eventi", "Normale", "Avviso", "Errore", "Guida alla pagina"],
    ko: ["설정", "닫기", "이벤트 표시줄 표시", "정상", "경고", "오류", "페이지 안내"],
    ms: ["Tetapan", "Tutup", "Tunjukkan bar peristiwa", "Normal", "Amaran", "Ralat", "Panduan halaman"],
    nl: ["Instellingen", "Sluiten", "Gebeurtenisbalk tonen", "Normaal", "Waarschuwing", "Fout", "Paginagids"],
    no: ["Innstillinger", "Lukk", "Vis hendelseslinje", "Normal", "Advarsel", "Feil", "Sideveiledning"],
    pl: ["Ustawienia", "Zamknij", "Pokaż pasek zdarzeń", "Normalny", "Ostrzeżenie", "Błąd", "Przewodnik po stronie"],
    "pt-br": ["Configurações", "Fechar", "Mostrar barra de eventos", "Normal", "Aviso", "Erro", "Guia da página"],
    ro: ["Setări", "Închide", "Afișează bara de evenimente", "Normal", "Avertisment", "Eroare", "Ghidul paginii"],
    ru: ["Настройки", "Закрыть", "Показывать панель событий", "Норма", "Предупреждение", "Ошибка", "Справка по странице"],
    sv: ["Inställningar", "Stäng", "Visa händelsefältet", "Normal", "Varning", "Fel", "Sidguide"],
    sw: ["Mipangilio", "Funga", "Onyesha upau wa matukio", "Kawaida", "Onyo", "Hitilafu", "Mwongozo wa ukurasa"],
    ta: ["அமைப்புகள்", "மூடு", "நிகழ்வுப் பட்டியைக் காட்டு", "இயல்பு", "எச்சரிக்கை", "பிழை", "பக்க வழிகாட்டி"],
    th: ["การตั้งค่า", "ปิด", "แสดงแถบเหตุการณ์", "ปกติ", "คำเตือน", "ข้อผิดพลาด", "คู่มือหน้า"],
    tr: ["Ayarlar", "Kapat", "Olay çubuğunu göster", "Normal", "Uyarı", "Hata", "Sayfa kılavuzu"],
    uk: ["Налаштування", "Закрити", "Показувати панель подій", "Норма", "Попередження", "Помилка", "Довідка сторінки"],
    ur: ["ترتیبات", "بند کریں", "واقعات کی پٹی دکھائیں", "معمول", "انتباہ", "خرابی", "صفحے کی رہنمائی"],
    vi: ["Cài đặt", "Đóng", "Hiện thanh sự kiện", "Bình thường", "Cảnh báo", "Lỗi", "Hướng dẫn trang"],
};
const shared = {
    en: "All apps", zh: "所有应用", "zh-tw": "所有應用程式", ja: "すべてのアプリ", es: "Todas las aplicaciones",
    ar: "كل التطبيقات", bn: "সব অ্যাপ", cs: "Všechny aplikace", da: "Alle apps", de: "Alle Anwendungen",
    el: "Όλες οι εφαρμογές", fa: "همه برنامه‌ها", fi: "Kaikki sovellukset", fr: "Toutes les applications",
    he: "כל היישומים", hi: "सभी ऐप्लिकेशन", id: "Semua aplikasi", it: "Tutte le applicazioni", ko: "모든 앱",
    ms: "Semua aplikasi", nl: "Alle apps", no: "Alle apper", pl: "Wszystkie aplikacje", "pt-br": "Todos os aplicativos",
    ro: "Toate aplicațiile", ru: "Все приложения", sv: "Alla appar", sw: "Programu zote", ta: "எல்லா பயன்பாடுகளும்",
    th: "ทุกแอป", tr: "Tüm uygulamalar", uk: "Усі програми", ur: "تمام ایپس", vi: "Tất cả ứng dụng",
};
function mount(field) {
    const dialog = document.createElement("dialog");
    dialog.id = "desktop-settings";
    dialog.setAttribute("aria-labelledby", "desktop-settings-title");
    const title = document.createElement("h2");
    title.id = "desktop-settings-title";
    const header = document.createElement("header");
    const shortcut = document.createElement("kbd");
    shortcut.textContent = detectDesktopPlatform() === "macos" ? "⌘ ," : "Ctrl + ,";
    header.append(title);
    // Keep the original node so a late host version read also updates Settings.
    const version = document.querySelector("[data-desktop-version]");
    if (version) {
        header.append(version);
        version.hidden = false;
    }
    header.append(shortcut);
    const close = document.createElement("button");
    close.type = "button";
    const open = document.createElement("button");
    open.type = "button";
    open.id = "desktop-settings-open";
    field.before(open);
    const general = document.createElement("fieldset");
    const scope = document.createElement("legend");
    general.append(scope, field);
    const local = document.createElement("fieldset");
    const app = document.createElement("legend");
    app.textContent = field.dataset.desktopLanguageField ?? "";
    local.append(app);
    document.querySelectorAll("[data-desktop-settings-field]").forEach(row => {
        local.append(row);
        row.hidden = false;
    });
    const links = Array.from(document.querySelectorAll("button[data-desktop-settings-link]"), target => {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "desktop-settings-link";
        link.addEventListener("click", () => {
            if (target.disabled)
                return;
            dialog.close();
            target.focus();
            target.click();
        });
        local.append(link);
        return () => {
            link.textContent = (target.querySelector("span:last-child") ?? target).textContent;
            link.disabled = target.disabled;
        };
    });
    dialog.append(header, general, local, close);
    document.body.append(dialog);
    local.hidden = local.childElementCount === 1;
    let refreshFields;
    function show() {
        if (dialog.open || document.querySelector("dialog[open], [aria-modal=true]:not([hidden])"))
            return;
        translate();
        document.activeElement?.dispatchEvent(new Event("kyuubiki:before-desktop-dialog", { bubbles: true }));
        dialog.showModal();
        refreshFields?.();
    }
    const triggers = [open, ...Array.from(document.querySelectorAll("[data-desktop-settings-open]"))];
    for (const button of triggers) {
        button.hidden = false;
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-controls", dialog.id);
        button.setAttribute("aria-keyshortcuts", "Meta+, Control+,");
        button.addEventListener("click", show);
    }
    window.addEventListener("keydown", event => {
        if (!settingsShortcut(event))
            return;
        event.preventDefault();
        show();
    });
    close.addEventListener("click", () => dialog.close());
    function translate() {
        const lang = document.documentElement.lang.toLowerCase();
        const [name, dismiss, events, normal, warning, error, guide] = labels[lang] ?? labels[lang.split("-")[0]] ?? labels.en;
        title.textContent = name;
        scope.textContent = shared[lang] ?? shared[lang.split("-")[0]] ?? shared.en;
        for (const button of triggers) {
            button.textContent = name;
            button.title = name + " (" + shortcut.textContent + ")";
        }
        for (const refresh of links)
            refresh();
        close.textContent = dismiss;
        const words = { events, normal, warning, error, guide };
        document.querySelectorAll("[data-shell-caption]").forEach(el => {
            const word = words[el.dataset.shellCaption];
            if (word)
                el.textContent = word;
        });
    }
    translate();
    new MutationObserver(translate).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    return {
        show,
        bindFields(setup) {
            refreshFields = setup(local, show);
            if (dialog.open)
                refreshFields();
        },
    };
}
const language = document.querySelector("[data-desktop-language-field]");
export const desktopSettings = language && mount(language);
