// Search is local to recent paths, not the managed workload catalog.
const recentProjects = {
  en: ["Search by name or path", "No matching projects.", "Create or open a project to get started."],
  zh: ["搜索项目名或路径", "没有匹配的项目。", "新建项目或打开已有项目，开始工作。"],
  "zh-TW": ["搜尋專案名稱或路徑", "找不到符合的專案。", "建立專案或開啟現有專案以開始工作。"],
  ja: ["名前またはパスで検索", "一致するプロジェクトはありません。", "プロジェクトを作成するか、既存のプロジェクトを開いてください。"],
  es: ["Buscar por nombre o ruta", "No hay proyectos que coincidan.", "Crea o abre un proyecto para empezar."],
  ar: ["البحث بالاسم أو المسار", "لا توجد مشاريع مطابقة.", "أنشئ مشروعًا أو افتح مشروعًا للبدء."],
  bn: ["নাম বা পাথ দিয়ে খুঁজুন", "কোনো প্রকল্প মেলেনি।", "শুরু করতে একটি প্রকল্প তৈরি করুন বা খুলুন।"],
  cs: ["Hledat podle názvu nebo cesty", "Žádné odpovídající projekty.", "Začněte vytvořením nebo otevřením projektu."],
  da: ["Søg efter navn eller sti", "Ingen matchende projekter.", "Opret eller åbn et projekt for at komme i gang."],
  de: ["Name oder Pfad suchen", "Keine passenden Projekte.", "Erstelle oder öffne ein Projekt, um zu beginnen."],
  el: ["Αναζήτηση με όνομα ή διαδρομή", "Δεν βρέθηκαν αντίστοιχα έργα.", "Δημιουργήστε ή ανοίξτε ένα έργο για να ξεκινήσετε."],
  fa: ["جستجو بر اساس نام یا مسیر", "پروژه‌ای مطابق جستجو یافت نشد.", "برای شروع، پروژه‌ای بسازید یا باز کنید."],
  fi: ["Hae nimellä tai polulla", "Ei vastaavia projekteja.", "Aloita luomalla tai avaamalla projekti."],
  fr: ["Rechercher par nom ou chemin", "Aucun projet correspondant.", "Créez ou ouvrez un projet pour commencer."],
  he: ["חיפוש לפי שם או נתיב", "לא נמצאו פרויקטים תואמים.", "כדי להתחיל, יש ליצור או לפתוח פרויקט."],
  hi: ["नाम या पथ से खोजें", "कोई मेल खाता प्रोजेक्ट नहीं मिला।", "शुरू करने के लिए प्रोजेक्ट बनाएँ या खोलें।"],
  id: ["Cari nama atau jalur", "Tidak ada proyek yang cocok.", "Buat atau buka proyek untuk memulai."],
  it: ["Cerca per nome o percorso", "Nessun progetto corrispondente.", "Crea o apri un progetto per iniziare."],
  ko: ["이름 또는 경로로 검색", "일치하는 프로젝트가 없습니다.", "프로젝트를 만들거나 열어 시작하세요."],
  ms: ["Cari mengikut nama atau laluan", "Tiada projek yang sepadan.", "Cipta atau buka projek untuk bermula."],
  nl: ["Zoek op naam of pad", "Geen overeenkomende projecten.", "Maak of open een project om te beginnen."],
  no: ["Søk etter navn eller sti", "Ingen samsvarende prosjekter.", "Opprett eller åpne et prosjekt for å komme i gang."],
  pl: ["Szukaj według nazwy lub ścieżki", "Brak pasujących projektów.", "Utwórz lub otwórz projekt, aby rozpocząć."],
  "pt-BR": ["Buscar por nome ou caminho", "Nenhum projeto encontrado.", "Crie ou abra um projeto para começar."],
  ro: ["Caută după nume sau cale", "Niciun proiect nu corespunde.", "Creează sau deschide un proiect pentru a începe."],
  ru: ["Поиск по имени или пути", "Подходящих проектов нет.", "Создайте или откройте проект, чтобы начать."],
  sv: ["Sök efter namn eller sökväg", "Inga matchande projekt.", "Skapa eller öppna ett projekt för att börja."],
  sw: ["Tafuta kwa jina au njia", "Hakuna miradi inayolingana.", "Unda au fungua mradi ili uanze."],
  ta: ["பெயர் அல்லது பாதை மூலம் தேடு", "பொருந்தும் திட்டங்கள் இல்லை.", "தொடங்க ஒரு திட்டத்தை உருவாக்கவும் அல்லது திறக்கவும்."],
  th: ["ค้นหาตามชื่อหรือเส้นทาง", "ไม่พบโครงการที่ตรงกัน", "สร้างหรือเปิดโครงการเพื่อเริ่มต้น"],
  tr: ["Ada veya yola göre ara", "Eşleşen proje yok.", "Başlamak için bir proje oluşturun veya açın."],
  uk: ["Пошук за назвою або шляхом", "Відповідних проєктів немає.", "Створіть або відкрийте проєкт, щоб почати."],
  ur: ["نام یا راستے سے تلاش کریں", "کوئی مماثل پروجیکٹ نہیں ملا۔", "شروع کرنے کے لیے پروجیکٹ بنائیں یا کھولیں۔"],
  vi: ["Tìm theo tên hoặc đường dẫn", "Không có dự án phù hợp.", "Tạo hoặc mở dự án để bắt đầu."],
};

export function recentProjectCopy(language) {
  const [search, noMatch, empty] = recentProjects[language] ?? recentProjects.en;
  return { search, noMatch, empty };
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
