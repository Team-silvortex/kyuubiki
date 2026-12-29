import type { WorkbenchSaveNotice } from "@/lib/workbench/documents";

function notices(saved: string, cancelled: string, requested: string) {
  return { saved, cancelled, "download-requested": requested };
}

const translations: Record<string, Record<WorkbenchSaveNotice, string>> = {
  en: notices("File saved.", "Save cancelled.", "Download requested. Check your downloads before handing off the file."),
  zh: notices("文件已保存。", "已取消保存。", "已请求下载。交接前请在下载列表中确认文件已保存。"),
  "zh-tw": notices("檔案已儲存。", "已取消儲存。", "已要求下載。交接前請在下載清單確認檔案已儲存。"),
  ja: notices("ファイルを保存しました。", "保存をキャンセルしました。", "ダウンロードを要求しました。引き継ぐ前にダウンロード一覧で保存を確認してください。"),
  es: notices("Archivo guardado.", "Se canceló el guardado.", "Descarga solicitada. Comprueba tus descargas antes de entregar el archivo."),
  ar: notices("تم حفظ الملف.", "أُلغي الحفظ.", "طُلب تنزيل الملف. تحقق من قائمة التنزيلات قبل تسليمه."),
  bn: notices("ফাইল সংরক্ষিত হয়েছে।", "সংরক্ষণ বাতিল হয়েছে।", "ডাউনলোডের অনুরোধ করা হয়েছে। ফাইল হস্তান্তরের আগে ডাউনলোড তালিকা পরীক্ষা করুন।"),
  cs: notices("Soubor byl uložen.", "Ukládání bylo zrušeno.", "Požadavek na stažení byl odeslán. Před předáním soubor zkontrolujte ve stažených souborech."),
  da: notices("Filen er gemt.", "Lagring annulleret.", "Der er anmodet om download. Tjek dine overførsler, før du giver filen videre."),
  de: notices("Datei gespeichert.", "Speichern abgebrochen.", "Download angefordert. Prüfen Sie vor der Übergabe, ob die Datei heruntergeladen wurde."),
  el: notices("Το αρχείο αποθηκεύτηκε.", "Η αποθήκευση ακυρώθηκε.", "Ζητήθηκε λήψη. Ελέγξτε τις λήψεις σας πριν παραδώσετε το αρχείο."),
  fa: notices("فایل ذخیره شد.", "ذخیره لغو شد.", "درخواست دانلود ارسال شد. پیش از تحویل فایل، فهرست دانلودها را بررسی کنید."),
  fi: notices("Tiedosto tallennettu.", "Tallennus peruttu.", "Latausta pyydettiin. Tarkista lataukset ennen tiedoston luovuttamista."),
  fr: notices("Fichier enregistré.", "Enregistrement annulé.", "Téléchargement demandé. Vérifiez vos téléchargements avant de transmettre le fichier."),
  he: notices("הקובץ נשמר.", "השמירה בוטלה.", "נשלחה בקשה להורדה. לפני מסירת הקובץ יש לבדוק את רשימת ההורדות."),
  hi: notices("फ़ाइल सहेजी गई।", "सहेजना रद्द किया गया।", "डाउनलोड का अनुरोध किया गया। फ़ाइल सौंपने से पहले डाउनलोड सूची जाँचें।"),
  id: notices("Berkas disimpan.", "Penyimpanan dibatalkan.", "Unduhan diminta. Periksa daftar unduhan sebelum menyerahkan berkas."),
  it: notices("File salvato.", "Salvataggio annullato.", "Download richiesto. Controlla i download prima di consegnare il file."),
  ko: notices("파일을 저장했습니다.", "저장을 취소했습니다.", "다운로드를 요청했습니다. 파일을 전달하기 전에 다운로드 목록을 확인하세요."),
  ms: notices("Fail disimpan.", "Penyimpanan dibatalkan.", "Muat turun telah diminta. Semak senarai muat turun sebelum menyerahkan fail."),
  nl: notices("Bestand opgeslagen.", "Opslaan geannuleerd.", "Download aangevraagd. Controleer uw downloads voordat u het bestand overdraagt."),
  no: notices("Filen er lagret.", "Lagringen ble avbrutt.", "Nedlasting er forespurt. Sjekk nedlastingene før du gir filen videre."),
  pl: notices("Plik zapisany.", "Anulowano zapis.", "Wysłano żądanie pobrania. Przed przekazaniem pliku sprawdź listę pobranych plików."),
  "pt-br": notices("Arquivo salvo.", "Salvamento cancelado.", "Download solicitado. Confira os downloads antes de entregar o arquivo."),
  ro: notices("Fișier salvat.", "Salvarea a fost anulată.", "Descărcare solicitată. Verificați lista de descărcări înainte de a preda fișierul."),
  ru: notices("Файл сохранён.", "Сохранение отменено.", "Запрошено скачивание. Перед передачей файла проверьте список загрузок."),
  sv: notices("Filen har sparats.", "Sparandet avbröts.", "Nedladdning har begärts. Kontrollera dina hämtade filer innan du lämnar över filen."),
  sw: notices("Faili limehifadhiwa.", "Uhifadhi umeghairiwa.", "Upakuaji umeombwa. Angalia orodha ya vipakuliwa kabla ya kukabidhi faili."),
  ta: notices("கோப்பு சேமிக்கப்பட்டது.", "சேமிப்பு ரத்துசெய்யப்பட்டது.", "பதிவிறக்கம் கோரப்பட்டது. கோப்பை ஒப்படைக்கும் முன் பதிவிறக்கப் பட்டியலைச் சரிபார்க்கவும்."),
  th: notices("บันทึกไฟล์แล้ว", "ยกเลิกการบันทึกแล้ว", "ส่งคำขอดาวน์โหลดแล้ว โปรดตรวจสอบรายการดาวน์โหลดก่อนส่งมอบไฟล์"),
  tr: notices("Dosya kaydedildi.", "Kaydetme iptal edildi.", "İndirme isteği gönderildi. Dosyayı devretmeden önce indirilenleri kontrol edin."),
  uk: notices("Файл збережено.", "Збереження скасовано.", "Надіслано запит на завантаження. Перед передачею файлу перевірте список завантажень."),
  ur: notices("فائل محفوظ ہو گئی۔", "محفوظ کرنا منسوخ کر دیا گیا۔", "ڈاؤن لوڈ کی درخواست بھیج دی گئی ہے۔ فائل دینے سے پہلے ڈاؤن لوڈ کی فہرست دیکھیں۔"),
  vi: notices("Đã lưu tệp.", "Đã hủy lưu.", "Đã yêu cầu tải xuống. Hãy kiểm tra danh sách tải xuống trước khi bàn giao tệp."),
};

export function documentSaveCopy(language: string) {
  const key = language.trim().toLowerCase().replace(/_/g, "-");
  const base = key.split("-")[0];
  if (Object.hasOwn(translations, key)) return translations[key];
  return Object.hasOwn(translations, base) ? translations[base] : translations.en;
}
