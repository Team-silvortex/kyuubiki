// Search is local to recent paths, not the managed workload catalog.
const recentProjects = {
  en: ["Search by name or path", "No matching projects.", "Create or open a project to get started.", "Could not confirm the local history update.",
    "Creation could not be confirmed. Check the destination before trying again.",
    "History changed. No edits were saved. Review the list and try again."],
  zh: ["搜索项目名或路径", "没有匹配的项目。", "新建项目或打开已有项目，开始工作。", "未能确认本机的操作历史是否已更新。",
    "未能确认项目是否已创建。请先检查目标文件，再决定是否重试。",
    "历史记录已变化，本次未修改。请核对列表后重试。"],
  "zh-TW": ["搜尋專案名稱或路徑", "找不到符合的專案。", "建立專案或開啟現有專案以開始工作。", "無法確認本機操作記錄是否已更新。",
    "無法確認專案是否已建立。重試前請先檢查目標檔案。",
    "記錄已變更，這次未修改。請核對清單後重試。"],
  ja: ["名前またはパスで検索", "一致するプロジェクトはありません。", "プロジェクトを作成するか、既存のプロジェクトを開いてください。", "ローカルの操作履歴が更新されたか確認できませんでした。",
    "作成を確認できませんでした。再試行の前に保存先を確認してください。",
    "履歴が変わったため、変更は保存されませんでした。一覧を確認して再試行してください。"],
  es: ["Buscar por nombre o ruta", "No hay proyectos que coincidan.", "Crea o abre un proyecto para empezar.", "No se pudo confirmar la actualización del historial local.",
    "No se pudo confirmar la creación. Comprueba el destino antes de volver a intentarlo.",
    "El historial ha cambiado. No se guardaron los cambios. Revisa la lista e inténtalo de nuevo."],
  ar: ["البحث بالاسم أو المسار", "لا توجد مشاريع مطابقة.", "أنشئ مشروعًا أو افتح مشروعًا للبدء.", "تعذّر تأكيد تحديث السجل المحلي.",
    "تعذّر تأكيد إنشاء الملف. تحقّق من الوجهة قبل إعادة المحاولة.",
    "تغيّر السجل. لم تُحفظ التعديلات. راجع القائمة وحاول مجددًا."],
  bn: ["নাম বা পাথ দিয়ে খুঁজুন", "কোনো প্রকল্প মেলেনি।", "শুরু করতে একটি প্রকল্প তৈরি করুন বা খুলুন।", "স্থানীয় ইতিহাস হালনাগাদ হয়েছে কি না নিশ্চিত করা যায়নি।",
    "ফাইল তৈরি হয়েছে কি না নিশ্চিত করা যায়নি। আবার চেষ্টা করার আগে গন্তব্য দেখুন।",
    "ইতিহাস বদলেছে। সম্পাদনা সংরক্ষিত হয়নি। তালিকা দেখে আবার চেষ্টা করুন।"],
  cs: ["Hledat podle názvu nebo cesty", "Žádné odpovídající projekty.", "Začněte vytvořením nebo otevřením projektu.", "Aktualizaci místní historie se nepodařilo potvrdit.",
    "Vytvoření se nepodařilo potvrdit. Před dalším pokusem zkontrolujte cílový soubor.",
    "Historie se změnila. Úpravy se neuložily. Zkontrolujte seznam a zkuste to znovu."],
  da: ["Søg efter navn eller sti", "Ingen matchende projekter.", "Opret eller åbn et projekt for at komme i gang.", "Opdateringen af den lokale historik kunne ikke bekræftes.",
    "Oprettelsen kunne ikke bekræftes. Kontrollér destinationen, før du prøver igen.",
    "Historikken er ændret. Ingen ændringer blev gemt. Tjek listen, og prøv igen."],
  de: ["Name oder Pfad suchen", "Keine passenden Projekte.", "Erstelle oder öffne ein Projekt, um zu beginnen.", "Die Aktualisierung des lokalen Verlaufs konnte nicht bestätigt werden.",
    "Die Erstellung konnte nicht bestätigt werden. Prüfen Sie vor einem erneuten Versuch die Zieldatei.",
    "Der Verlauf hat sich geändert. Nichts wurde gespeichert. Prüfe die Liste und versuche es erneut."],
  el: ["Αναζήτηση με όνομα ή διαδρομή", "Δεν βρέθηκαν αντίστοιχα έργα.", "Δημιουργήστε ή ανοίξτε ένα έργο για να ξεκινήσετε.", "Δεν ήταν δυνατή η επιβεβαίωση της ενημέρωσης του τοπικού ιστορικού.",
    "Η δημιουργία δεν επιβεβαιώθηκε. Ελέγξτε τον προορισμό πριν δοκιμάσετε ξανά.",
    "Το ιστορικό άλλαξε. Οι αλλαγές δεν αποθηκεύτηκαν. Ελέγξτε τη λίστα και δοκιμάστε ξανά."],
  fa: ["جستجو بر اساس نام یا مسیر", "پروژه‌ای مطابق جستجو یافت نشد.", "برای شروع، پروژه‌ای بسازید یا باز کنید.", "به‌روزرسانی تاریخچهٔ محلی تأیید نشد.",
    "ایجاد فایل تأیید نشد. پیش از تلاش دوباره، مقصد را بررسی کنید.",
    "تاریخچه تغییر کرده است. ویرایش‌ها ذخیره نشدند. فهرست را بررسی کنید و دوباره تلاش کنید."],
  fi: ["Hae nimellä tai polulla", "Ei vastaavia projekteja.", "Aloita luomalla tai avaamalla projekti.", "Paikallisen historian päivitystä ei voitu vahvistaa.",
    "Luontia ei voitu vahvistaa. Tarkista kohde ennen uutta yritystä.",
    "Historia on muuttunut. Muokkauksia ei tallennettu. Tarkista luettelo ja yritä uudelleen."],
  fr: ["Rechercher par nom ou chemin", "Aucun projet correspondant.", "Créez ou ouvrez un projet pour commencer.", "Impossible de confirmer la mise à jour de l’historique local.",
    "Impossible de confirmer la création. Vérifiez la destination avant de réessayer.",
    "L’historique a changé. Aucune modification enregistrée. Vérifiez la liste et réessayez."],
  he: ["חיפוש לפי שם או נתיב", "לא נמצאו פרויקטים תואמים.", "כדי להתחיל, יש ליצור או לפתוח פרויקט.", "לא ניתן לאשר שההיסטוריה המקומית עודכנה.",
    "לא ניתן לאשר שהקובץ נוצר. יש לבדוק את היעד לפני ניסיון נוסף.",
    "ההיסטוריה השתנתה. העריכות לא נשמרו. בדקו את הרשימה ונסו שוב."],
  hi: ["नाम या पथ से खोजें", "कोई मेल खाता प्रोजेक्ट नहीं मिला।", "शुरू करने के लिए प्रोजेक्ट बनाएँ या खोलें।", "स्थानीय इतिहास अपडेट होने की पुष्टि नहीं हो सकी।",
    "फ़ाइल बनने की पुष्टि नहीं हो सकी। दोबारा कोशिश करने से पहले गंतव्य जाँचें।",
    "इतिहास बदल गया है। बदलाव सहेजे नहीं गए। सूची देखकर फिर कोशिश करें।"],
  id: ["Cari nama atau jalur", "Tidak ada proyek yang cocok.", "Buat atau buka proyek untuk memulai.", "Pembaruan riwayat lokal tidak dapat dikonfirmasi.",
    "Pembuatan berkas tidak dapat dikonfirmasi. Periksa tujuan sebelum mencoba lagi.",
    "Riwayat berubah. Perubahan tidak disimpan. Periksa daftar dan coba lagi."],
  it: ["Cerca per nome o percorso", "Nessun progetto corrispondente.", "Crea o apri un progetto per iniziare.", "Impossibile confermare l’aggiornamento della cronologia locale.",
    "Impossibile confermare la creazione. Controlla la destinazione prima di riprovare.",
    "La cronologia è cambiata. Modifiche non salvate. Controlla l’elenco e riprova."],
  ko: ["이름 또는 경로로 검색", "일치하는 프로젝트가 없습니다.", "프로젝트를 만들거나 열어 시작하세요.", "로컬 기록이 업데이트되었는지 확인할 수 없습니다.",
    "생성 여부를 확인할 수 없습니다. 다시 시도하기 전에 대상 파일을 확인하세요.",
    "기록이 바뀌어 수정 사항을 저장하지 않았습니다. 목록을 확인하고 다시 시도하세요."],
  ms: ["Cari mengikut nama atau laluan", "Tiada projek yang sepadan.", "Cipta atau buka projek untuk bermula.", "Kemas kini sejarah setempat tidak dapat disahkan.",
    "Penciptaan fail tidak dapat disahkan. Semak destinasi sebelum mencuba lagi.",
    "Sejarah telah berubah. Suntingan tidak disimpan. Semak senarai dan cuba lagi."],
  nl: ["Zoek op naam of pad", "Geen overeenkomende projecten.", "Maak of open een project om te beginnen.", "De update van de lokale geschiedenis kon niet worden bevestigd.",
    "Het aanmaken kon niet worden bevestigd. Controleer de bestemming voordat je het opnieuw probeert.",
    "De geschiedenis is gewijzigd. Er is niets opgeslagen. Controleer de lijst en probeer het opnieuw."],
  no: ["Søk etter navn eller sti", "Ingen samsvarende prosjekter.", "Opprett eller åpne et prosjekt for å komme i gang.", "Kunne ikke bekrefte oppdateringen av den lokale loggen.",
    "Opprettelsen kunne ikke bekreftes. Kontroller målet før du prøver igjen.",
    "Loggen er endret. Ingen endringer ble lagret. Kontroller listen og prøv igjen."],
  pl: ["Szukaj według nazwy lub ścieżki", "Brak pasujących projektów.", "Utwórz lub otwórz projekt, aby rozpocząć.", "Nie udało się potwierdzić aktualizacji historii lokalnej.",
    "Nie udało się potwierdzić utworzenia pliku. Przed ponowną próbą sprawdź miejsce docelowe.",
    "Historia się zmieniła. Nie zapisano zmian. Sprawdź listę i spróbuj ponownie."],
  "pt-BR": ["Buscar por nome ou caminho", "Nenhum projeto encontrado.", "Crie ou abra um projeto para começar.", "Não foi possível confirmar a atualização do histórico local.",
    "Não foi possível confirmar a criação. Confira o destino antes de tentar novamente.",
    "O histórico mudou. Nenhuma alteração foi salva. Confira a lista e tente de novo."],
  ro: ["Caută după nume sau cale", "Niciun proiect nu corespunde.", "Creează sau deschide un proiect pentru a începe.", "Actualizarea istoricului local nu a putut fi confirmată.",
    "Crearea nu a putut fi confirmată. Verifică destinația înainte să încerci din nou.",
    "Istoricul s-a schimbat. Modificările nu au fost salvate. Verifică lista și încearcă din nou."],
  ru: ["Поиск по имени или пути", "Подходящих проектов нет.", "Создайте или откройте проект, чтобы начать.", "Не удалось подтвердить обновление локальной истории.",
    "Не удалось подтвердить создание файла. Перед повторной попыткой проверьте папку назначения.",
    "История изменилась. Правки не сохранены. Проверьте список и повторите попытку."],
  sv: ["Sök efter namn eller sökväg", "Inga matchande projekt.", "Skapa eller öppna ett projekt för att börja.", "Det gick inte att bekräfta uppdateringen av den lokala historiken.",
    "Det gick inte att bekräfta att filen skapats. Kontrollera målet innan du försöker igen.",
    "Historiken har ändrats. Inga ändringar sparades. Kontrollera listan och försök igen."],
  sw: ["Tafuta kwa jina au njia", "Hakuna miradi inayolingana.", "Unda au fungua mradi ili uanze.", "Imeshindikana kuthibitisha ikiwa historia ya ndani imesasishwa.",
    "Haikuwezekana kuthibitisha uundaji wa faili. Angalia mahali pa kuhifadhi kabla ya kujaribu tena.",
    "Historia imebadilika. Mabadiliko hayakuhifadhiwa. Kagua orodha ujaribu tena."],
  ta: ["பெயர் அல்லது பாதை மூலம் தேடு", "பொருந்தும் திட்டங்கள் இல்லை.", "தொடங்க ஒரு திட்டத்தை உருவாக்கவும் அல்லது திறக்கவும்.", "உள்ளூர் வரலாறு புதுப்பிக்கப்பட்டதா என்பதை உறுதிப்படுத்த முடியவில்லை.",
    "கோப்பு உருவாக்கப்பட்டதை உறுதிப்படுத்த முடியவில்லை. மீண்டும் முயலும் முன் இலக்கைச் சரிபார்க்கவும்.",
    "வரலாறு மாறியுள்ளது. திருத்தங்கள் சேமிக்கப்படவில்லை. பட்டியலைச் சரிபார்த்து மீண்டும் முயலவும்."],
  th: ["ค้นหาตามชื่อหรือเส้นทาง", "ไม่พบโครงการที่ตรงกัน", "สร้างหรือเปิดโครงการเพื่อเริ่มต้น", "ไม่สามารถยืนยันได้ว่าประวัติในเครื่องอัปเดตแล้ว",
    "ไม่สามารถยืนยันการสร้างไฟล์ได้ โปรดตรวจสอบปลายทางก่อนลองอีกครั้ง",
    "ประวัติเปลี่ยนไป จึงไม่ได้บันทึกการแก้ไข โปรดตรวจสอบรายการแล้วลองอีกครั้ง"],
  tr: ["Ada veya yola göre ara", "Eşleşen proje yok.", "Başlamak için bir proje oluşturun veya açın.", "Yerel geçmişin güncellendiği doğrulanamadı.",
    "Oluşturma işlemi doğrulanamadı. Yeniden denemeden önce hedefi kontrol edin.",
    "Geçmiş değişti. Düzenlemeler kaydedilmedi. Listeyi kontrol edip tekrar deneyin."],
  uk: ["Пошук за назвою або шляхом", "Відповідних проєктів немає.", "Створіть або відкрийте проєкт, щоб почати.", "Не вдалося підтвердити оновлення локальної історії.",
    "Не вдалося підтвердити створення файлу. Перед повторною спробою перевірте місце призначення.",
    "Історія змінилася. Зміни не збережено. Перевірте список і спробуйте ще раз."],
  ur: ["نام یا راستے سے تلاش کریں", "کوئی مماثل پروجیکٹ نہیں ملا۔", "شروع کرنے کے لیے پروجیکٹ بنائیں یا کھولیں۔", "مقامی سرگزشت کی تازہ کاری کی تصدیق نہیں ہو سکی۔",
    "فائل بننے کی تصدیق نہیں ہو سکی۔ دوبارہ کوشش سے پہلے منزل چیک کریں۔",
    "سرگزشت بدل گئی ہے۔ تبدیلیاں محفوظ نہیں ہوئیں۔ فہرست دیکھ کر دوبارہ کوشش کریں۔"],
  vi: ["Tìm theo tên hoặc đường dẫn", "Không có dự án phù hợp.", "Tạo hoặc mở dự án để bắt đầu.", "Không thể xác nhận việc cập nhật lịch sử cục bộ.",
    "Không thể xác nhận việc tạo tệp. Hãy kiểm tra vị trí đích trước khi thử lại.",
    "Lịch sử đã thay đổi. Chưa lưu chỉnh sửa. Hãy kiểm tra danh sách và thử lại."],
};

export function recentProjectCopy(language) {
  const [search, noMatch, empty, historyWarning, createUnconfirmed, historyChanged] = recentProjects[language] ?? recentProjects.en;
  return { search, noMatch, empty, historyWarning, createUnconfirmed, historyChanged };
}

export function renderHubHomeCopy(params) {
  const { elements, copy, setText } = params;
  ensureMainlineEntry();

  if (elements.projectsTabStart) {
    elements.projectsTabStart.textContent = copy.home.tabs.start;
  }
  if (elements.projectsTabLibrary) {
    elements.projectsTabLibrary.textContent = copy.home.tabs.library;
  }
  if (elements.projectsTabBundles) {
    elements.projectsTabBundles.textContent = copy.home.tabs.bundles;
  }
  if (elements.projectsTabGuides) {
    elements.projectsTabGuides.textContent = copy.home.tabs.guides;
  }
  setText(elements.homeStep1Label, copy.home.steps.step1Label);
  setText(elements.homeStep1Title, copy.home.steps.step1Title);
  setText(elements.homeStep1Copy, copy.home.steps.step1Copy);
  setText(elements.homeStep2Label, copy.home.steps.step2Label);
  setText(elements.homeStep2Title, copy.home.steps.step2Title);
  setText(elements.homeStep2Copy, copy.home.steps.step2Copy);
  setText(elements.homeStep3Label, copy.home.steps.step3Label);
  setText(elements.homeStep3Title, copy.home.steps.step3Title);
  setText(elements.homeStep3Copy, copy.home.steps.step3Copy);
  setText(elements.homePathLabel, copy.home.path.label);
  setText(elements.homePathTitle, copy.home.path.title);
  setText(elements.homePathCopy, copy.home.path.copy);
  setText(elements.homeFlow1Title, copy.home.flow.title1);
  setText(elements.homeFlow1Copy, copy.home.flow.copy1);
  setText(elements.homeFlow2Title, copy.home.flow.title2);
  setText(elements.homeFlow2Copy, copy.home.flow.copy2);
  setText(elements.homeFlow3Title, copy.home.flow.title3);
  setText(elements.homeFlow3Copy, copy.home.flow.copy3);
  setText(elements.homeQuickLabel, copy.home.quick.label);
  setText(elements.homeQuickTitle, copy.home.quick.title);
  setText(elements.homeQuickCopy, copy.home.quick.copy);
  setText(elements.homeClusterLibraryTitle, copy.home.quick.libraryTitle);
  setText(elements.homeClusterLibraryCopy, copy.home.quick.libraryCopy);
  setText(elements.homeClusterBundlesTitle, copy.home.quick.bundlesTitle);
  setText(elements.homeClusterBundlesCopy, copy.home.quick.bundlesCopy);
  setText(elements.homeClusterGuidesTitle, copy.home.quick.guidesTitle);
  setText(elements.homeClusterGuidesCopy, copy.home.quick.guidesCopy);
  setText(elements.homeClusterInstallerTitle, copy.home.quick.installerTitle);
  setText(elements.homeClusterInstallerCopy, copy.home.quick.installerCopy);
  setText(elements.homeClusterRuntimesTitle, copy.home.quick.runtimesTitle);
  setText(elements.homeClusterRuntimesCopy, copy.home.quick.runtimesCopy);
  setText(elements.homeActionStart, copy.home.actions.start);
  setText(elements.homeActionSync, copy.home.actions.sync);
  setText(elements.homeActionOpen, copy.home.actions.open);
  renderMainlineEntry(copy, setText);
}

function ensureMainlineEntry() {
  const hubHead = document.querySelector(".hub-head");
  if (!hubHead || document.getElementById("home-mainline-entry")) {
    return;
  }

  const mainline = document.createElement("details");
  mainline.className = "hub-card desktop-shell-surface-card hub-mainline-entry";
  mainline.id = "home-mainline-entry";
  mainline.innerHTML = `
    <summary id="home-mainline-title">Follow the next best step</summary>
    <p class="desktop-shell-note" id="home-mainline-copy">Use this as the primary route through Hub.</p>
    <div class="hub-mainline-track" aria-label="Mainline workflow">
      ${[1, 2, 3, 4].map((step) => `
        <button class="hub-mainline-step" data-mainline-step="${step}" id="home-mainline-step${step}" type="button">
          <span class="hub-mainline-step__index" id="home-mainline-step${step}-index">${step}</span>
          <strong id="home-mainline-step${step}-title"></strong>
          <span class="desktop-shell-note" id="home-mainline-step${step}-copy"></span>
        </button>
      `).join("")}
    </div>
  `;
  hubHead.append(mainline);
}

function renderMainlineEntry(copy, setText) {
  const mainline = copy.home.mainline;
  if (!mainline) {
    return;
  }

  setText("home-mainline-title", mainline.title);
  setText("home-mainline-copy", mainline.copy);
  document.querySelector(".hub-mainline-track")?.setAttribute("aria-label", mainline.label);
  mainline.steps.forEach((step, index) => {
    const id = index + 1;
    setText(`home-mainline-step${id}-index`, step.index);
    setText(`home-mainline-step${id}-title`, step.title);
    setText(`home-mainline-step${id}-copy`, step.copy);
    document.querySelector(`[data-mainline-step="${id}"]`)?.setAttribute("data-mainline-action", step.action);
  });
}
