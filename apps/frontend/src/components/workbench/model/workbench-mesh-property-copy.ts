type Row = [hint: string, number: string, geometry: string, boundary: string];
const rows: Record<string, Row> = {
  en: ["Leave blank to keep current values.", "Invalid number", "This would collapse or invert an element.", "This would change a declared load or support."],
  zh: ["留空保留原值，范围表示选中对象的不同取值。", "数值无效", "这样会使单元退化或翻转。", "这样会改变已声明的边载荷或约束。"],
  "zh-tw": ["留空保留原值，範圍表示所選物件的不同值。", "數值無效", "這會讓單元退化或翻轉。", "這會改變已宣告的邊載荷或約束。"],
  ja: ["空欄の値は変更されません。", "無効な数値", "要素がつぶれるか反転します。", "指定した荷重または拘束が変わります。"],
  es: ["Deje en blanco para conservar los valores.", "Número no válido", "Un elemento colapsaría o se invertiría.", "Cambiaría una carga o restricción declarada."],
  fr: ["Laisser vide pour conserver les valeurs.", "Nombre incorrect", "Un élément serait écrasé ou inversé.", "Une charge ou une contrainte déclarée serait modifiée."],
  de: ["Leere Felder bleiben unverändert.", "Ungültige Zahl", "Ein Element würde kollabieren oder umkehren.", "Eine definierte Last oder Lagerung würde sich ändern."],
  it: ["Lascia vuoto per mantenere i valori.", "Numero non valido", "Un elemento collasserebbe o si invertirebbe.", "Cambierebbe un carico o un vincolo dichiarato."],
  "pt-br": ["Deixe em branco para manter os valores.", "Número inválido", "Um elemento colapsaria ou inverteria.", "Uma carga ou restrição declarada mudaria."],
  ru: ["Пустые поля сохраняют значения.", "Недопустимое число", "Элемент выродится или перевернётся.", "Изменится заданная нагрузка или опора."],
  uk: ["Порожні поля зберігають значення.", "Недопустиме число", "Елемент виродиться або перевернеться.", "Зміниться задане навантаження або опора."],
  ko: ["비워 두면 기존 값을 유지합니다.", "잘못된 숫자", "요소가 붕괴되거나 뒤집힙니다.", "지정한 하중 또는 구속이 변경됩니다."],
  ar: ["اترك الحقل فارغًا للاحتفاظ بالقيم.", "رقم غير صالح", "سينهار عنصر أو ينعكس اتجاهه.", "سيتغير حمل أو قيد محدد."],
  fa: ["برای حفظ مقادیر، خالی بگذارید.", "عدد نامعتبر", "یک المان فرو می‌ریزد یا وارونه می‌شود.", "بار یا قید تعریف‌شده تغییر می‌کند."],
  he: ["שדה ריק שומר על הערכים.", "מספר לא תקין", "אלמנט יקרוס או יתהפך.", "עומס או אילוץ מוגדר ישתנה."],
  hi: ["मान बनाए रखने के लिए खाली छोड़ें।", "अमान्य संख्या", "तत्व ढह जाएगा या उलट जाएगा।", "निर्धारित भार या बंधन बदल जाएगा।"],
  bn: ["মান রাখতে ফাঁকা রাখুন।", "অবৈধ সংখ্যা", "একটি উপাদান ভেঙে পড়বে বা উল্টে যাবে।", "নির্ধারিত লোড বা বাধা বদলে যাবে।"],
  ta: ["மதிப்புகளைத் தக்கவைக்க காலியாக விடவும்.", "தவறான எண்", "ஓர் உறுப்பு சிதையும் அல்லது தலைகீழாகும்.", "குறிப்பிட்ட சுமை அல்லது கட்டுப்பாடு மாறும்."],
  ur: ["قدریں برقرار رکھنے کے لیے خالی چھوڑیں۔", "غلط عدد", "عنصر منہدم یا الٹ جائے گا۔", "مقررہ بوجھ یا قید بدل جائے گی۔"],
  id: ["Kosongkan untuk mempertahankan nilai.", "Angka tidak valid", "Elemen akan runtuh atau terbalik.", "Beban atau tumpuan yang ditetapkan akan berubah."],
  ms: ["Biarkan kosong untuk mengekalkan nilai.", "Nombor tidak sah", "Elemen akan runtuh atau terbalik.", "Beban atau kekangan yang ditetapkan akan berubah."],
  vi: ["Để trống để giữ nguyên giá trị.", "Số không hợp lệ", "Phần tử sẽ suy biến hoặc đảo chiều.", "Tải hoặc ràng buộc đã khai báo sẽ thay đổi."],
  th: ["เว้นว่างเพื่อคงค่าเดิม", "ตัวเลขไม่ถูกต้อง", "องค์ประกอบจะยุบหรือกลับด้าน", "แรงหรือข้อจำกัดที่กำหนดจะเปลี่ยนไป"],
  tr: ["Değerleri korumak için boş bırakın.", "Geçersiz sayı", "Eleman çöker veya ters döner.", "Tanımlı yük veya kısıt değişir."],
  pl: ["Puste pola zachowują wartości.", "Błędna liczba", "Element ulegnie degeneracji lub odwróceniu.", "Zadane obciążenie lub podparcie ulegnie zmianie."],
  cs: ["Prázdná pole zachovají hodnoty.", "Neplatné číslo", "Prvek by se zhroutil nebo obrátil.", "Změnilo by se zadané zatížení nebo podepření."],
  ro: ["Lăsați gol pentru a păstra valorile.", "Număr nevalid", "Un element s-ar prăbuși sau inversa.", "O sarcină sau o constrângere definită s-ar modifica."],
  nl: ["Laat leeg om waarden te behouden.", "Ongeldig getal", "Een element zou instorten of omkeren.", "Een opgegeven belasting of oplegging zou veranderen."],
  sv: ["Tomma fält behåller värdena.", "Ogiltigt tal", "Ett element skulle kollapsa eller vändas.", "En angiven last eller ett stöd skulle ändras."],
  da: ["Tomme felter bevarer værdierne.", "Ugyldigt tal", "Et element ville kollapse eller vende.", "En angivet last eller understøtning ville ændres."],
  no: ["Tomme felt beholder verdiene.", "Ugyldig tall", "Et element ville kollapse eller snu.", "En angitt last eller støtte ville endres."],
  fi: ["Tyhjä kenttä säilyttää arvot.", "Virheellinen luku", "Elementti luhistuisi tai kääntyisi.", "Määritetty kuorma tai tuenta muuttuisi."],
  el: ["Αφήστε κενό για διατήρηση τιμών.", "Μη έγκυρος αριθμός", "Ένα στοιχείο θα καταρρεύσει ή θα αντιστραφεί.", "Θα αλλάξει δηλωμένο φορτίο ή στήριξη."],
  sw: ["Acha wazi ili kuhifadhi thamani.", "Nambari batili", "Kipengele kitaporomoka au kugeuka.", "Mzigo au kizuizi kilichowekwa kitabadilika."],
};

export function meshPropertyCopy(language: string) {
  const [hint, number, geometry, boundary] = rows[language.toLowerCase()] ?? rows.en;
  return { hint, number, geometry, boundary };
}
