import { getWorkbenchCompactPanelCopy } from "../workbench-compact-panel-copy";

const labels: Record<string, [string, string, string, string]> = {
  en: ["Frame selection", "Fit all", "Clear selection", "Select range"],
  zh: ["定位选中对象", "显示全部", "清除选择", "连续选择"],
  "zh-tw": ["定位選取物件", "顯示全部", "清除選取", "連續選取"],
  ja: ["選択を表示", "全体表示", "選択解除", "範囲選択"],
  es: ["Encuadrar selección", "Ver todo", "Borrar selección", "Seleccionar intervalo"],
  fr: ["Cadrer la sélection", "Tout afficher", "Désélectionner", "Sélectionner une plage"],
  de: ["Auswahl zentrieren", "Alles einpassen", "Auswahl aufheben", "Bereich auswählen"],
  it: ["Inquadra selezione", "Mostra tutto", "Deseleziona", "Seleziona intervallo"],
  "pt-br": ["Enquadrar seleção", "Mostrar tudo", "Limpar seleção", "Selecionar intervalo"],
  ko: ["선택 영역 보기", "전체 보기", "선택 해제", "범위 선택"],
  ru: ["Показать выделенное", "Показать всё", "Снять выделение", "Выделить диапазон"],
  ar: ["إظهار التحديد", "عرض الكل", "إلغاء التحديد", "تحديد نطاق"],
  bn: ["নির্বাচন দেখান", "সব দেখান", "নির্বাচন মুছুন", "পরিসর নির্বাচন"],
  cs: ["Zaměřit výběr", "Zobrazit vše", "Zrušit výběr", "Vybrat rozsah"],
  da: ["Vis markering", "Vis alt", "Fjern markering", "Vælg område"],
  el: ["Εστίαση στην επιλογή", "Προβολή όλων", "Αποεπιλογή", "Επιλογή εύρους"],
  fa: ["تمرکز روی انتخاب", "نمایش همه", "لغو انتخاب", "انتخاب بازه"],
  fi: ["Kohdista valintaan", "Näytä kaikki", "Poista valinta", "Valitse alue"],
  he: ["מיקוד בבחירה", "הצגת הכול", "ביטול בחירה", "בחירת טווח"],
  hi: ["चयन दिखाएँ", "सभी दिखाएँ", "चयन हटाएँ", "सीमा चुनें"],
  id: ["Fokus pada pilihan", "Tampilkan semua", "Hapus pilihan", "Pilih rentang"],
  ms: ["Fokus pilihan", "Papar semua", "Kosongkan pilihan", "Pilih julat"],
  nl: ["Selectie in beeld", "Alles tonen", "Selectie wissen", "Bereik selecteren"],
  no: ["Vis utvalg", "Vis alt", "Fjern utvalg", "Velg område"],
  pl: ["Pokaż zaznaczenie", "Pokaż wszystko", "Odznacz", "Zaznacz zakres"],
  ro: ["Încadrează selecția", "Arată tot", "Deselectează", "Selectează intervalul"],
  sv: ["Visa markering", "Visa allt", "Avmarkera", "Välj intervall"],
  sw: ["Lenga chaguo", "Onyesha yote", "Ondoa uteuzi", "Chagua fungu"],
  ta: ["தேர்வைக் காட்டு", "அனைத்தும் காட்டு", "தேர்வை நீக்கு", "வரம்பைத் தேர்ந்தெடு"],
  th: ["โฟกัสที่เลือก", "แสดงทั้งหมด", "ล้างการเลือก", "เลือกช่วง"],
  tr: ["Seçime odaklan", "Tümünü göster", "Seçimi temizle", "Aralık seç"],
  uk: ["Показати виділене", "Показати все", "Зняти виділення", "Виділити діапазон"],
  ur: ["انتخاب دکھائیں", "سب دکھائیں", "انتخاب ہٹائیں", "حد منتخب کریں"],
  vi: ["Căn vùng chọn", "Hiện tất cả", "Bỏ chọn", "Chọn dải"],
};

export function hierarchyCopy(language: string) {
  const key = language.toLowerCase();
  const [frame, fit, clear, range] = Object.hasOwn(labels, key) ? labels[key] : labels.en;
  return { ...getWorkbenchCompactPanelCopy(language), frame, fit, clear, range };
}
