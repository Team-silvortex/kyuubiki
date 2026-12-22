const guidance: Record<string, [string, string]> = {
  en: ["This is a report. Select the model JSON instead.", "Export nominal model"],
  zh: ["这是报告，请改选模型 JSON 文件。", "导出名义模型"],
  "zh-tw": ["這是報告，請改選模型 JSON 檔。", "匯出標稱模型"],
  ja: ["これはレポートです。モデルの JSON ファイルを選択してください。", "公称モデルを書き出す"],
  ko: ["보고서입니다. 모델 JSON 파일을 선택하세요.", "공칭 모델 내보내기"],
  es: ["Este es un informe. Selecciona el archivo JSON del modelo.", "Exportar modelo nominal"],
  fr: ["Ceci est un rapport. Sélectionnez le fichier JSON du modèle.", "Exporter le modèle nominal"],
  de: ["Das ist ein Bericht. Wählen Sie die JSON-Datei des Modells aus.", "Nennmodell exportieren"],
  ru: ["Это отчёт. Выберите JSON-файл модели.", "Экспорт номинальной модели"],
  ar: ["هذا تقرير. اختر ملف JSON الخاص بالنموذج.", "تصدير النموذج الاسمي"],
  bn: ["এটি একটি প্রতিবেদন। মডেলের JSON ফাইলটি বেছে নিন।", "নামমাত্র মডেল রপ্তানি"],
  cs: ["Toto je zpráva. Vyberte soubor JSON s modelem.", "Exportovat jmenovitý model"],
  da: ["Dette er en rapport. Vælg modellens JSON-fil i stedet.", "Eksportér nominel model"],
  el: ["Αυτή είναι αναφορά. Επιλέξτε το αρχείο JSON του μοντέλου.", "Εξαγωγή ονομαστικού μοντέλου"],
  fa: ["این یک گزارش است. فایل JSON مدل را انتخاب کنید.", "صدور مدل اسمی"],
  fi: ["Tämä on raportti. Valitse mallin JSON-tiedosto.", "Vie nimellismalli"],
  he: ["זהו דוח. יש לבחור את קובץ ה־JSON של המודל.", "ייצוא מודל נומינלי"],
  hi: ["यह एक रिपोर्ट है। इसके बजाय मॉडल की JSON फ़ाइल चुनें।", "नाममात्र मॉडल निर्यात करें"],
  id: ["Ini laporan. Pilih berkas JSON model.", "Ekspor model nominal"],
  it: ["Questo è un rapporto. Seleziona il file JSON del modello.", "Esporta modello nominale"],
  ms: ["Ini ialah laporan. Pilih fail JSON model.", "Eksport model nominal"],
  nl: ["Dit is een rapport. Kies het JSON-bestand van het model.", "Nominaal model exporteren"],
  no: ["Dette er en rapport. Velg JSON-filen for modellen.", "Eksporter nominell modell"],
  pl: ["To jest raport. Wybierz plik JSON modelu.", "Eksportuj model nominalny"],
  "pt-br": ["Este é um relatório. Selecione o arquivo JSON do modelo.", "Exportar modelo nominal"],
  ro: ["Acesta este un raport. Alegeți fișierul JSON al modelului.", "Exportă modelul nominal"],
  sv: ["Det här är en rapport. Välj modellens JSON-fil i stället.", "Exportera nominell modell"],
  sw: ["Hii ni ripoti. Chagua faili la JSON la modeli.", "Hamisha modeli ya thamani za kawaida"],
  ta: ["இது ஓர் அறிக்கை. மாதிரியின் JSON கோப்பைத் தேர்ந்தெடுக்கவும்.", "பெயரளவு மாதிரியை ஏற்றுமதி செய்"],
  th: ["นี่คือรายงาน โปรดเลือกไฟล์ JSON ของแบบจำลอง", "ส่งออกแบบจำลองค่าพิกัด"],
  tr: ["Bu bir rapor. Modelin JSON dosyasını seçin.", "Nominal modeli dışa aktar"],
  uk: ["Це звіт. Виберіть JSON-файл моделі.", "Експорт номінальної моделі"],
  ur: ["یہ ایک رپورٹ ہے۔ ماڈل کی JSON فائل منتخب کریں۔", "اسمی ماڈل برآمد کریں"],
  vi: ["Đây là báo cáo. Hãy chọn tệp JSON của mô hình.", "Xuất mô hình danh định"],
};

export function modelImportCopy(language: string) {
  const code = language.toLowerCase();
  const [hint, action] = Object.hasOwn(guidance, code) ? guidance[code] : guidance.en;
  return { hint, action };
}

export function reportImportHint(language: string, hasNominalModel: boolean) {
  const { hint, action } = modelImportCopy(language);
  return hasNominalModel ? hint + " Hub → " + action : hint;
}
