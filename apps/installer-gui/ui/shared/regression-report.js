export function regressionReportSummary(report) {
    const lanes = Array.isArray(report?.lanes) ? report.lanes : null;
    const count = (declared, status) => {
        if (declared !== undefined && Number.isSafeInteger(declared) && declared >= 0)
            return declared;
        if (!lanes?.length || !lanes.every(lane => lane?.gate_status))
            return null;
        return lanes.filter(lane => lane.gate_status === status).length;
    };
    const reasons = [];
    for (const lane of lanes ?? []) {
        const notes = Array.isArray(lane?.gate_reasons) ? lane.gate_reasons : lane?.reasons;
        if (!Array.isArray(notes))
            continue;
        for (const note of notes) {
            if (typeof note !== "string" || !note.trim())
                continue;
            const label = lane.title || lane.id;
            reasons.push(label ? `${label}: ${note.trim()}` : note.trim());
        }
    }
    const status = report ? report.overall_gate_status || "unknown" : "unavailable";
    return {
        status,
        kind: status === "pass" ? "health" : status === "fail" ? "danger" : "activity",
        warnings: count(report?.warning_lane_count, "warn"),
        failures: count(report?.failing_lane_count, "fail"),
        total: lanes?.length ?? null,
        catalog: typeof report?.catalog_path === "string" ? report.catalog_path.trim() : "",
        reasons,
    };
}
const translations = {
    en: ["Regression checks", "Warnings", "Failures",
        "Regression checks raised a warning. Review the report before deployment.",
        "Regression checks failed. Review the report before deployment."],
    zh: ["回归检查", "警告", "失败",
        "回归检查有警告，部署前请查看报告。",
        "回归检查未通过，部署前请查看报告。"],
    "zh-TW": ["回歸檢查", "警告", "失敗",
        "回歸檢查有警告，部署前請查看報告。",
        "回歸檢查未通過，部署前請查看報告。"],
    ja: ["回帰チェック", "警告", "失敗",
        "回帰チェックで警告が出ています。導入前にレポートを確認してください。",
        "回帰チェックに失敗しました。導入前にレポートを確認してください。"],
    es: ["Pruebas de regresión", "Advertencias", "Fallos",
        "Advertencia en las pruebas de regresión. Revisa el informe antes de desplegar.",
        "Las pruebas de regresión fallaron. Revisa el informe antes de desplegar."],
    ar: ["اختبارات الانحدار", "تحذيرات", "إخفاقات",
        "تحذير في اختبارات الانحدار. راجع التقرير قبل النشر.",
        "فشلت اختبارات الانحدار. راجع التقرير قبل النشر."],
    bn: ["রিগ্রেশন পরীক্ষা", "সতর্কতা", "ব্যর্থতা",
        "রিগ্রেশন পরীক্ষায় সতর্কতা এসেছে। স্থাপনের আগে প্রতিবেদন দেখুন।",
        "রিগ্রেশন পরীক্ষা ব্যর্থ হয়েছে। স্থাপনের আগে প্রতিবেদন দেখুন।"],
    cs: ["Regresní testy", "Varování", "Selhání",
        "Regresní testy hlásí varování. Před nasazením zkontrolujte zprávu.",
        "Regresní testy selhaly. Před nasazením zkontrolujte zprávu."],
    da: ["Regressionstest", "Advarsler", "Fejl",
        "Advarsel fra regressionstest. Gennemgå rapporten før udrulning.",
        "Regressionstest mislykkedes. Gennemgå rapporten før udrulning."],
    de: ["Regressionstests", "Warnungen", "Fehler",
        "Warnung bei den Regressionstests. Vor der Bereitstellung den Bericht prüfen.",
        "Regressionstests fehlgeschlagen. Vor der Bereitstellung den Bericht prüfen."],
    el: ["Έλεγχοι παλινδρόμησης", "Προειδοποιήσεις", "Αποτυχίες",
        "Προειδοποίηση στους ελέγχους παλινδρόμησης. Δείτε την αναφορά πριν από την ανάπτυξη.",
        "Οι έλεγχοι παλινδρόμησης απέτυχαν. Δείτε την αναφορά πριν από την ανάπτυξη."],
    fa: ["آزمون‌های رگرسیون", "هشدارها", "خطاها",
        "هشدار در آزمون‌های رگرسیون. پیش از استقرار گزارش را بررسی کنید.",
        "آزمون‌های رگرسیون ناموفق بودند. پیش از استقرار گزارش را بررسی کنید."],
    fi: ["Regressiotestit", "Varoitukset", "Virheet",
        "Regressiotesteissä on varoitus. Tarkista raportti ennen käyttöönottoa.",
        "Regressiotestit epäonnistuivat. Tarkista raportti ennen käyttöönottoa."],
    fr: ["Tests de régression", "Avertissements", "Échecs",
        "Avertissement lors des tests de régression. Consultez le rapport avant le déploiement.",
        "Échec des tests de régression. Consultez le rapport avant le déploiement."],
    he: ["בדיקות רגרסיה", "אזהרות", "כישלונות",
        "אזהרה בבדיקות הרגרסיה. יש לעיין בדוח לפני הפריסה.",
        "בדיקות הרגרסיה נכשלו. יש לעיין בדוח לפני הפריסה."],
    hi: ["रिग्रेशन जाँच", "चेतावनियाँ", "विफलताएँ",
        "रिग्रेशन जाँच में चेतावनी मिली। परिनियोजन से पहले रिपोर्ट देखें।",
        "रिग्रेशन जाँच विफल रही। परिनियोजन से पहले रिपोर्ट देखें।"],
    id: ["Uji regresi", "Peringatan", "Kegagalan",
        "Ada peringatan dalam uji regresi. Tinjau laporan sebelum penerapan.",
        "Uji regresi gagal. Tinjau laporan sebelum penerapan."],
    it: ["Test di regressione", "Avvisi", "Errori",
        "Avviso nei test di regressione. Consulta il rapporto prima della distribuzione.",
        "Test di regressione non superati. Consulta il rapporto prima della distribuzione."],
    ko: ["회귀 검사", "경고", "실패",
        "회귀 검사에서 경고가 발생했습니다. 배포 전에 보고서를 확인하세요.",
        "회귀 검사에 실패했습니다. 배포 전에 보고서를 확인하세요."],
    ms: ["Ujian regresi", "Amaran", "Kegagalan",
        "Amaran dalam ujian regresi. Semak laporan sebelum pelaksanaan.",
        "Ujian regresi gagal. Semak laporan sebelum pelaksanaan."],
    nl: ["Regressietests", "Waarschuwingen", "Fouten",
        "Waarschuwing bij regressietests. Bekijk het rapport vóór de implementatie.",
        "Regressietests mislukt. Bekijk het rapport vóór de implementatie."],
    no: ["Regresjonstester", "Advarsler", "Feil",
        "Advarsel i regresjonstestene. Les rapporten før utrulling.",
        "Regresjonstestene mislyktes. Les rapporten før utrulling."],
    pl: ["Testy regresji", "Ostrzeżenia", "Błędy",
        "Ostrzeżenie w testach regresji. Przed wdrożeniem sprawdź raport.",
        "Testy regresji nie powiodły się. Przed wdrożeniem sprawdź raport."],
    "pt-BR": ["Testes de regressão", "Avisos", "Falhas",
        "Aviso nos testes de regressão. Confira o relatório antes da implantação.",
        "Falha nos testes de regressão. Confira o relatório antes da implantação."],
    ro: ["Teste de regresie", "Avertismente", "Eșecuri",
        "Avertisment la testele de regresie. Verificați raportul înainte de implementare.",
        "Testele de regresie au eșuat. Verificați raportul înainte de implementare."],
    ru: ["Регрессионная проверка", "Предупреждения", "Ошибки",
        "Предупреждение при регрессионной проверке. Изучите отчёт перед развёртыванием.",
        "Регрессионная проверка не пройдена. Изучите отчёт перед развёртыванием."],
    sv: ["Regressionstester", "Varningar", "Fel",
        "Varning i regressionstesterna. Granska rapporten före driftsättning.",
        "Regressionstesterna misslyckades. Granska rapporten före driftsättning."],
    sw: ["Majaribio ya urejeshi", "Maonyo", "Hitilafu",
        "Onyo katika majaribio ya urejeshi. Kagua ripoti kabla ya kusambaza.",
        "Majaribio ya urejeshi yameshindwa. Kagua ripoti kabla ya kusambaza."],
    ta: ["பின்னடைவு சோதனைகள்", "எச்சரிக்கைகள்", "தோல்விகள்",
        "பின்னடைவு சோதனையில் எச்சரிக்கை உள்ளது. நிறுவும் முன் அறிக்கையைப் பார்க்கவும்.",
        "பின்னடைவு சோதனை தோல்வியடைந்தது. நிறுவும் முன் அறிக்கையைப் பார்க்கவும்."],
    th: ["การทดสอบการถดถอย", "คำเตือน", "ล้มเหลว",
        "การทดสอบการถดถอยมีคำเตือน โปรดตรวจสอบรายงานก่อนนำไปใช้งาน",
        "การทดสอบการถดถอยไม่ผ่าน โปรดตรวจสอบรายงานก่อนนำไปใช้งาน"],
    tr: ["Regresyon testleri", "Uyarılar", "Hatalar",
        "Regresyon testlerinde uyarı var. Dağıtımdan önce raporu inceleyin.",
        "Regresyon testleri başarısız oldu. Dağıtımdan önce raporu inceleyin."],
    uk: ["Регресійна перевірка", "Попередження", "Помилки",
        "Попередження під час регресійної перевірки. Перегляньте звіт перед розгортанням.",
        "Регресійну перевірку не пройдено. Перегляньте звіт перед розгортанням."],
    ur: ["ریگریشن ٹیسٹ", "تنبیہات", "ناکامیاں",
        "ریگریشن ٹیسٹ میں تنبیہ ملی۔ تعیناتی سے پہلے رپورٹ دیکھیں۔",
        "ریگریشن ٹیسٹ ناکام ہوئے۔ تعیناتی سے پہلے رپورٹ دیکھیں۔"],
    vi: ["Kiểm thử hồi quy", "Cảnh báo", "Lỗi",
        "Có cảnh báo khi kiểm thử hồi quy. Xem báo cáo trước khi triển khai.",
        "Kiểm thử hồi quy không đạt. Xem báo cáo trước khi triển khai."],
};
export function regressionReportCopy(language) {
    const [title, warnings, failures, warning, failure] = translations[language] ?? translations.en;
    return { title, warnings, failures, warning, failure };
}
