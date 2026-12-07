"use strict";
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
function mount(field) {
    const dialog = document.createElement("dialog");
    dialog.id = "desktop-settings";
    dialog.setAttribute("aria-labelledby", "desktop-settings-title");
    const title = document.createElement("h2");
    title.id = "desktop-settings-title";
    const close = document.createElement("button");
    close.type = "button";
    const open = document.createElement("button");
    open.type = "button";
    open.id = "desktop-settings-open";
    open.setAttribute("aria-haspopup", "dialog");
    open.setAttribute("aria-controls", dialog.id);
    field.before(open);
    dialog.append(title, field);
    document.querySelectorAll("[data-desktop-settings-field]").forEach(row => {
        dialog.append(row);
        row.hidden = false;
    });
    dialog.append(close);
    document.body.append(dialog);
    open.addEventListener("click", () => dialog.showModal());
    close.addEventListener("click", () => dialog.close());
    function translate() {
        const lang = document.documentElement.lang.toLowerCase();
        const [name, dismiss, events, normal, warning, error, guide] = labels[lang] ?? labels[lang.split("-")[0]] ?? labels.en;
        open.textContent = title.textContent = name;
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
}
const language = document.querySelector("[data-desktop-language-field]");
if (language)
    mount(language);
