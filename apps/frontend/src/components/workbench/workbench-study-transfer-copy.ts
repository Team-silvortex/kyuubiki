// Keep the exchange vocabulary separate from "import workflow": these
// controls never run an imported document or submit an SDK job.
type Text = [string, string, string, string, string, string];
const labels: Record<string, Text> = {
  en: ["Export draft", "Check SDK receipt", "Show result", "Cancel", "Run the SDK on the same service, then choose its JSON output.", "Not verified. Check the draft, job and service before retrying."],
  zh: ["导出草稿", "核对 SDK 回执", "显示结果", "取消", "用同一服务运行 SDK，再选取它输出的 JSON。", "未能核对。请检查当前草稿、原任务和服务，勿重复提交。"],
  "zh-tw": ["匯出草稿", "核對 SDK 回執", "顯示結果", "取消", "使用同一服務執行 SDK，再選取輸出的 JSON。", "無法核對。請檢查草稿、原任務和服務，勿重複提交。"],
  ja: ["下書きを出力", "SDK の応答を照合", "結果を表示", "キャンセル", "同じサービスで SDK を実行し、出力された JSON を選択します。", "未確認です。下書き、元のジョブ、サービスを確認してください。"],
  es: ["Exportar borrador", "Verificar recibo del SDK", "Ver resultado", "Cancelar", "Ejecuta el SDK en el mismo servicio y elige su salida JSON.", "Sin verificar. Revisa el borrador, la tarea y el servicio."],
  ar: ["تصدير المسودة", "التحقق من إيصال SDK", "عرض النتيجة", "إلغاء", "شغّل SDK على الخدمة نفسها ثم اختر ملف JSON الناتج.", "لم يتم التحقق. راجع المسودة والمهمة والخدمة."],
  bn: ["খসড়া রপ্তানি", "SDK রসিদ যাচাই", "ফলাফল দেখুন", "বাতিল", "একই পরিষেবায় SDK চালিয়ে আউটপুট JSON বেছে নিন।", "যাচাই হয়নি। খসড়া, কাজ ও পরিষেবা পরীক্ষা করুন।"],
  cs: ["Exportovat návrh", "Ověřit potvrzení SDK", "Zobrazit výsledek", "Zrušit", "Spusťte SDK na stejné službě a vyberte výstup JSON.", "Neověřeno. Zkontrolujte návrh, úlohu a službu."],
  da: ["Eksportér kladde", "Kontrollér SDK-kvittering", "Vis resultat", "Annuller", "Kør SDK på samme tjeneste, og vælg JSON-outputtet.", "Ikke bekræftet. Kontrollér kladde, job og tjeneste."],
  de: ["Entwurf exportieren", "SDK-Beleg prüfen", "Ergebnis anzeigen", "Abbrechen", "SDK mit demselben Dienst ausführen und die JSON-Ausgabe auswählen.", "Nicht bestätigt. Entwurf, Auftrag und Dienst prüfen."],
  el: ["Εξαγωγή προσχεδίου", "Έλεγχος απόδειξης SDK", "Προβολή αποτελέσματος", "Ακύρωση", "Εκτελέστε το SDK στην ίδια υπηρεσία και επιλέξτε την έξοδο JSON.", "Δεν επαληθεύτηκε. Ελέγξτε προσχέδιο, εργασία και υπηρεσία."],
  fa: ["صدور پیش‌نویس", "بررسی رسید SDK", "نمایش نتیجه", "لغو", "SDK را روی همان سرویس اجرا و خروجی JSON را انتخاب کنید.", "تأیید نشد. پیش‌نویس، کار و سرویس را بررسی کنید."],
  fi: ["Vie luonnos", "Tarkista SDK-kuitti", "Näytä tulos", "Peruuta", "Suorita SDK samassa palvelussa ja valitse JSON-tulos.", "Ei vahvistettu. Tarkista luonnos, työ ja palvelu."],
  fr: ["Exporter le brouillon", "Vérifier le reçu du SDK", "Afficher le résultat", "Annuler", "Exécutez le SDK sur le même service puis sélectionnez sa sortie JSON.", "Non vérifié. Contrôlez le brouillon, la tâche et le service."],
  he: ["ייצוא טיוטה", "אימות אישור SDK", "הצגת תוצאה", "ביטול", "יש להפעיל את ה־SDK באותו שירות ולבחור את פלט ה־JSON.", "האימות נכשל. יש לבדוק את הטיוטה, המשימה והשירות."],
  hi: ["ड्राफ़्ट निर्यात करें", "SDK रसीद जाँचें", "परिणाम दिखाएँ", "रद्द करें", "उसी सेवा पर SDK चलाएँ और उसकी JSON फ़ाइल चुनें।", "सत्यापन नहीं हुआ। ड्राफ़्ट, कार्य और सेवा जाँचें।"],
  id: ["Ekspor draf", "Periksa bukti SDK", "Lihat hasil", "Batal", "Jalankan SDK di layanan yang sama, lalu pilih keluaran JSON.", "Belum terverifikasi. Periksa draf, tugas, dan layanan."],
  it: ["Esporta bozza", "Verifica ricevuta SDK", "Mostra risultato", "Annulla", "Esegui l’SDK sullo stesso servizio e scegli il JSON prodotto.", "Non verificato. Controlla bozza, attività e servizio."],
  ko: ["초안 내보내기", "SDK 응답 확인", "결과 보기", "취소", "같은 서비스에서 SDK를 실행하고 출력된 JSON을 선택하세요.", "확인되지 않았습니다. 초안, 작업, 서비스를 확인하세요."],
  ms: ["Eksport draf", "Semak resit SDK", "Lihat hasil", "Batal", "Jalankan SDK pada perkhidmatan yang sama dan pilih output JSON.", "Belum disahkan. Semak draf, tugas dan perkhidmatan."],
  nl: ["Concept exporteren", "SDK-bewijs controleren", "Resultaat tonen", "Annuleren", "Voer de SDK uit met dezelfde dienst en kies de JSON-uitvoer.", "Niet bevestigd. Controleer concept, taak en dienst."],
  no: ["Eksporter utkast", "Sjekk SDK-kvittering", "Vis resultat", "Avbryt", "Kjør SDK på samme tjeneste og velg JSON-utdataene.", "Ikke bekreftet. Sjekk utkast, jobb og tjeneste."],
  pl: ["Eksportuj szkic", "Sprawdź potwierdzenie SDK", "Pokaż wynik", "Anuluj", "Uruchom SDK w tej samej usłudze i wybierz wyjściowy plik JSON.", "Nie potwierdzono. Sprawdź szkic, zadanie i usługę."],
  "pt-br": ["Exportar rascunho", "Verificar recibo do SDK", "Mostrar resultado", "Cancelar", "Execute o SDK no mesmo serviço e selecione a saída JSON.", "Não verificado. Confira o rascunho, a tarefa e o serviço."],
  ro: ["Exportă schița", "Verifică confirmarea SDK", "Arată rezultatul", "Anulează", "Rulează SDK pe același serviciu și selectează fișierul JSON rezultat.", "Neverificat. Verifică schița, sarcina și serviciul."],
  ru: ["Экспорт черновика", "Проверить квитанцию SDK", "Показать результат", "Отмена", "Запустите SDK в той же службе и выберите выходной файл JSON.", "Не подтверждено. Проверьте черновик, задание и службу."],
  sv: ["Exportera utkast", "Kontrollera SDK-kvitto", "Visa resultat", "Avbryt", "Kör SDK mot samma tjänst och välj JSON-utdata.", "Ej verifierat. Kontrollera utkast, jobb och tjänst."],
  sw: ["Hamisha rasimu", "Thibitisha risiti ya SDK", "Onyesha matokeo", "Ghairi", "Endesha SDK kwenye huduma ileile kisha uchague faili ya JSON iliyotolewa.", "Haijathibitishwa. Kagua rasimu, kazi na huduma."],
  ta: ["வரைவை ஏற்றுமதி செய்", "SDK ரசீதைச் சரிபார்", "முடிவைக் காட்டு", "ரத்துசெய்", "அதே சேவையில் SDK ஐ இயக்கி வெளியீட்டு JSON கோப்பைத் தேர்ந்தெடுக்கவும்.", "சரிபார்க்கப்படவில்லை. வரைவு, பணி, சேவையைச் சரிபார்க்கவும்."],
  th: ["ส่งออกร่าง", "ตรวจสอบใบรับ SDK", "แสดงผล", "ยกเลิก", "เรียก SDK ด้วยบริการเดิม แล้วเลือกผลลัพธ์ JSON", "ยืนยันไม่ได้ โปรดตรวจสอบร่าง งาน และบริการ"],
  tr: ["Taslağı dışa aktar", "SDK makbuzunu doğrula", "Sonucu göster", "İptal", "SDK’yı aynı hizmette çalıştırın ve JSON çıktısını seçin.", "Doğrulanmadı. Taslağı, işi ve hizmeti kontrol edin."],
  uk: ["Експорт чернетки", "Перевірити квитанцію SDK", "Показати результат", "Скасувати", "Запустіть SDK у тому самому сервісі й виберіть вихідний файл JSON.", "Не підтверджено. Перевірте чернетку, завдання та сервіс."],
  ur: ["مسودہ برآمد کریں", "SDK رسید جانچیں", "نتیجہ دکھائیں", "منسوخ", "اسی سروس پر SDK چلائیں اور حاصل شدہ JSON فائل منتخب کریں۔", "تصدیق نہیں ہوئی۔ مسودہ، کام اور سروس جانچیں۔"],
  vi: ["Xuất bản nháp", "Kiểm tra biên nhận SDK", "Xem kết quả", "Hủy", "Chạy SDK trên cùng dịch vụ rồi chọn tệp JSON đầu ra.", "Chưa xác minh. Kiểm tra bản nháp, tác vụ và dịch vụ."],
};

export function studyTransferCopy(language: string) {
  const key = language.trim().toLowerCase().replace(/_/g, "-");
  const base = key.split("-")[0];
  const [download, check, show, cancel, hint, failed] =
    Object.hasOwn(labels, key) ? labels[key] : Object.hasOwn(labels, base) ? labels[base] : labels.en;
  return { download, check, show, cancel, hint, failed };
}
