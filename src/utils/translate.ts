// Többnyelvű felület a Google Fordító ingyenes webes elemével.
// A VYBE eredeti nyelve magyar; a választott nyelvre a Google fordítja
// az egész oldalt (a dinamikusan betöltődő tartalmat is, amennyire tudja).
// A választás localStorage-ban és a googtrans cookie-ban marad meg,
// így oldalváltás és újratöltés után is érvényes. Kulcs nem kell hozzá.

export interface VybeLanguage {
  code: string; // Google Fordító nyelvkód
  hu: string; // név magyarul
  native: string; // név a saját nyelvén
  aliases?: string; // keresőszavak (pl. „indiai” a hindire)
}

export const LANGUAGES: VybeLanguage[] = [
  { code: "hu", hu: "Magyar", native: "Magyar" },
  { code: "en", hu: "Angol", native: "English", aliases: "amerika amerikai usa" },
  { code: "de", hu: "Német", native: "Deutsch", aliases: "nemet németország ausztria" },
  { code: "fr", hu: "Francia", native: "Français", aliases: "franciaorszag franciaország" },
  { code: "es", hu: "Spanyol", native: "Español", aliases: "mexiko mexikó latin" },
  { code: "it", hu: "Olasz", native: "Italiano", aliases: "olaszorszag olaszország" },
  { code: "pt", hu: "Portugál", native: "Português", aliases: "brazil brazília" },
  { code: "nl", hu: "Holland", native: "Nederlands", aliases: "hollandia" },
  { code: "pl", hu: "Lengyel", native: "Polski", aliases: "lengyelorszag lengyelország" },
  { code: "cs", hu: "Cseh", native: "Čeština", aliases: "csehorszag csehország" },
  { code: "sk", hu: "Szlovák", native: "Slovenčina", aliases: "szlovakia szlovákia" },
  { code: "ro", hu: "Román", native: "Română", aliases: "romania románia" },
  { code: "uk", hu: "Ukrán", native: "Українська", aliases: "ukrajna" },
  { code: "ru", hu: "Orosz", native: "Русский", aliases: "oroszorszag oroszország" },
  { code: "tr", hu: "Török", native: "Türkçe", aliases: "torok törökország" },
  { code: "ar", hu: "Arab", native: "العربية", aliases: "egyiptom szaud" },
  { code: "hi", hu: "Hindi (indiai)", native: "हिन्दी", aliases: "indiai india" },
  { code: "bn", hu: "Bengáli", native: "বাংলা", aliases: "indiai india banglades bengal" },
  { code: "ur", hu: "Urdu", native: "اردو", aliases: "indiai india pakisztan pakisztán" },
  { code: "id", hu: "Indonéz", native: "Bahasa Indonesia", aliases: "indonezia indonézia bali" },
  { code: "vi", hu: "Vietnámi", native: "Tiếng Việt", aliases: "vietnam" },
  { code: "th", hu: "Thai", native: "ไทย", aliases: "thaifold thaiföld" },
  { code: "ja", hu: "Japán", native: "日本語", aliases: "japan japán" },
  { code: "ko", hu: "Koreai", native: "한국어", aliases: "korea del-korea dél-korea" },
  { code: "zh-CN", hu: "Kínai (egyszerűsített)", native: "中文（简体）", aliases: "kina kínai" },
  { code: "zh-TW", hu: "Kínai (hagyományos)", native: "中文（繁體）", aliases: "tajvan taiwan" },
  { code: "sv", hu: "Svéd", native: "Svenska", aliases: "sved svédország" },
  { code: "no", hu: "Norvég", native: "Norsk", aliases: "norveg norvégia" },
  { code: "da", hu: "Dán", native: "Dansk", aliases: "dania dánia" },
  { code: "fi", hu: "Finn", native: "Suomi", aliases: "finnorszag finnország" },
  { code: "el", hu: "Görög", native: "Ελληνικά", aliases: "gorog görögország" },
  { code: "bg", hu: "Bolgár", native: "Български", aliases: "bolgaria bulgária" },
  { code: "hr", hu: "Horvát", native: "Hrvatski", aliases: "horvatorszag horvátország" },
  { code: "sr", hu: "Szerb", native: "Српски", aliases: "szerbia szerbia" },
  { code: "sl", hu: "Szlovén", native: "Slovenščina", aliases: "szlovenia szlovénia" },
  { code: "bs", hu: "Bosnyák", native: "Bosanski", aliases: "bosznia" },
  { code: "mk", hu: "Macedón", native: "Македонски", aliases: "eszak-macedonia észak-macedónia" },
  { code: "sq", hu: "Albán", native: "Shqip", aliases: "albania albánia koszovo koszovó" },
  { code: "lt", hu: "Litván", native: "Lietuvių", aliases: "litvania litvánia" },
  { code: "lv", hu: "Lett", native: "Latviešu", aliases: "lettorszag lettország" },
  { code: "et", hu: "Észt", native: "Eesti", aliases: "esztorszag észtország" },
  { code: "be", hu: "Belarusz", native: "Беларуская", aliases: "belarusz feherorosz fehérorosz" },
  { code: "he", hu: "Héber", native: "עברית", aliases: "izrael izraeli" },
  { code: "fa", hu: "Perzsa", native: "فارسی", aliases: "iran iráni" },
  { code: "ms", hu: "Maláj", native: "Bahasa Melayu", aliases: "malajzia malaj" },
  { code: "tl", hu: "Filipino", native: "Filipino", aliases: "fulop filippinó filipino" },
  { code: "sw", hu: "Szuahéli", native: "Kiswahili", aliases: "kenya tanzania" },
  { code: "am", hu: "Amhara", native: "አማርኛ", aliases: "etiopia etiópia" },
  { code: "ha", hu: "Hausza", native: "Hausa", aliases: "nigeria nigéria" },
  { code: "yo", hu: "Joruba", native: "Yorùbá", aliases: "nigeria nigéria" },
  { code: "ig", hu: "Igbo", native: "Igbo", aliases: "nigeria nigéria" },
  { code: "zu", hu: "Zulu", native: "isiZulu", aliases: "del-afrika dél-afrika" },
  { code: "af", hu: "Afrikaans", native: "Afrikaans", aliases: "del-afrika dél-afrika" },
  { code: "hy", hu: "Örmény", native: "Հայերեն", aliases: "ormeny örményország" },
  { code: "az", hu: "Azeri", native: "Azərbaycan", aliases: "azerbajdzsan azerbajdzsán" },
  { code: "ka", hu: "Grúz", native: "ქართული", aliases: "gruzia grúzia georgia" },
  { code: "kk", hu: "Kazah", native: "Қазақша", aliases: "kazahsztan kazahsztán" },
  { code: "ky", hu: "Kirgiz", native: "Кыргызча", aliases: "kirgizisztan kirgizisztán" },
  { code: "uz", hu: "Üzbég", native: "O‘zbek", aliases: "uzbegisztan üzbegisztán" },
  { code: "tg", hu: "Tádzsik", native: "Тоҷикӣ", aliases: "tadzsikisztan tádzsikisztán" },
  { code: "mn", hu: "Mongol", native: "Монгол", aliases: "mongolia mongólia" },
  { code: "ne", hu: "Nepáli", native: "नेपाली", aliases: "indiai india nepál" },
  { code: "ps", hu: "Pastu", native: "پښتو", aliases: "afganisztan afgán" },
  { code: "si", hu: "Szingaléz", native: "සිංහල", aliases: "indiai india sri lanka" },
  { code: "ta", hu: "Tamil", native: "தமிழ்", aliases: "indiai india" },
  { code: "te", hu: "Telugu", native: "తెలుగు", aliases: "indiai india" },
  { code: "ml", hu: "Malajálam", native: "മലയാളം", aliases: "indiai india" },
  { code: "kn", hu: "Kannada", native: "ಕನ್ನಡ", aliases: "indiai india" },
  { code: "mr", hu: "Maráthi", native: "मराठी", aliases: "indiai india" },
  { code: "gu", hu: "Gudzsaráti", native: "ગુજરાતી", aliases: "indiai india gujarati" },
  { code: "pa", hu: "Pandzsábi", native: "ਪੰਜਾਬੀ", aliases: "indiai india punjabi" },
  { code: "km", hu: "Khmer", native: "ខ្មែរ", aliases: "kambodzsa" },
  { code: "lo", hu: "Lao", native: "ລາວ", aliases: "laosz" },
  { code: "my", hu: "Burmai", native: "မြန်မာ", aliases: "mianmar burma" },
];

const STORAGE_KEY = "vybe-translate-lang";

function supported(code: string): boolean {
  return LANGUAGES.some((l) => l.code === code);
}

export function savedTranslateLang(): string | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && supported(saved)) return saved;
  } catch { /* privát mód */ }
  return null;
}

function setGoogTransCookie(code: string | null): void {
  const host = window.location.hostname;
  const domains = ["", `; domain=${host}`, `; domain=.${host}`];
  for (const domain of domains) {
    if (code && code !== "hu") {
      document.cookie = `googtrans=/hu/${code}; path=/; max-age=${60 * 60 * 24 * 365}${domain}`;
    } else {
      document.cookie = `googtrans=; path=/; max-age=0${domain}`;
    }
  }
}

/**
 * Nyelv alkalmazása és újratöltés.
 * Magyar: eredeti visszaállítása. Más nyelv: Google fordítás magyarból,
 * ezért a beépített HU/EN alapot magyarra állítjuk, hogy ne dupla
 * fordítás történjen (angol menüből fordítana tovább).
 */
export function applyTranslateLang(code: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, code);
    localStorage.setItem("vybe-lang", "hu");
  } catch { /* privát mód */ }
  setGoogTransCookie(code === "hu" ? null : code);
  window.location.reload();
}

/** A HU/EN gyorsgombok hívják: a Google fordítást kikapcsoljuk. */
export function clearTranslateForBuiltin(lang: "hu" | "en"): void {
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* privát mód */ }
  setGoogTransCookie(null);
}

declare global {
  interface Window {
    google?: {
      translate?: {
        TranslateElement: new (
          options: Record<string, unknown>,
          elementId: string,
        ) => unknown;
      };
    };
    googleTranslateElementInit?: () => void;
  }
}

let elementLoaded = false;

function loadGoogleElement(): void {
  if (elementLoaded) return;
  elementLoaded = true;
  window.googleTranslateElementInit = () => {
    const TranslateElement = window.google?.translate?.TranslateElement;
    if (!TranslateElement) return;
    new TranslateElement(
      {
        pageLanguage: "hu",
        includedLanguages: LANGUAGES.map((l) => l.code).join(","),
        autoDisplay: false,
      },
      "google_translate_element",
    );
  };
  const script = document.createElement("script");
  script.src = "https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit";
  script.async = true;
  document.head.appendChild(script);
}

/**
 * Minden oldalon fut (Layout):
 * - ha van mentett fordítási nyelv (nem magyar), betölti a Google elemet,
 *   a googtrans cookie alapján az oldal lefordítva jelenik meg;
 * - első látogatáskor, ha a telefon nyelve nem magyar és támogatott,
 *   automatikusan arra állítja (egyszeri újratöltéssel).
 */
export function initTranslate(): void {
  const saved = savedTranslateLang();
  if (saved) {
    if (saved !== "hu") {
      // Cookie pótlása, ha időközben törlődött (pl. másik böngésző).
      if (!document.cookie.includes("googtrans=")) setGoogTransCookie(saved);
      loadGoogleElement();
    }
    return;
  }
  // Első látogatás: telefon nyelve alapján.
  const device = (navigator.language || "hu").trim();
  const base = device.split("-")[0].toLowerCase();
  let code: string | null = null;
  if (base === "zh") code = /tw|hk|mo/i.test(device) ? "zh-TW" : "zh-CN";
  else if (supported(base)) code = base;
  if (!code || code === "hu") {
    try { localStorage.setItem(STORAGE_KEY, "hu"); } catch { /* privát mód */ }
    return;
  }
  applyTranslateLang(code);
}

/** 🌍 Nyelv gomb + lenyíló lista (Header és belépő oldal). */
export function initLanguagePicker(): void {
  const root = document.getElementById("vybe-lang-picker");
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  const button = root.querySelector<HTMLButtonElement>("[data-lang-picker-btn]");
  const panel = root.querySelector<HTMLElement>("[data-lang-picker-panel]");
  const list = root.querySelector<HTMLElement>("[data-lang-picker-list]");
  const search = root.querySelector<HTMLInputElement>("[data-lang-picker-search]");
  if (!button || !panel || !list) return;

  const current = savedTranslateLang() ?? "hu";
  const currentLang = LANGUAGES.find((l) => l.code === current);
  const label = button.querySelector("[data-lang-picker-label]");
  if (label && currentLang) label.textContent = `🌍 ${currentLang.native}`;

  const norm = (t: string): string =>
    t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const render = (filter = ""): void => {
    const q = norm(filter.trim());
    list.innerHTML = "";
    for (const lang of LANGUAGES) {
      const hay = norm(`${lang.hu} ${lang.native} ${lang.aliases ?? ""}`);
      if (q && !hay.includes(q)) continue;
      const item = document.createElement("button");
      item.type = "button";
      item.className =
        "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left font-bold text-purple-100 hover:bg-purple-800/70" +
        (lang.code === current ? " bg-fuchsia-600/80 text-white" : "");
      const left = document.createElement("span");
      left.textContent = lang.native;
      const right = document.createElement("span");
      right.className = "text-xs font-normal text-purple-300/80";
      right.textContent = lang.hu;
      item.append(left, right);
      item.addEventListener("click", () => applyTranslateLang(lang.code));
      list.appendChild(item);
    }
    if (!list.children.length) {
      const empty = document.createElement("p");
      empty.className = "px-3 py-2 text-sm text-purple-300";
      empty.textContent = "Nincs ilyen nyelv.";
      list.appendChild(empty);
    }
  };
  render();

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    panel.classList.toggle("hidden");
    if (!panel.classList.contains("hidden")) search?.focus();
  });
  panel.addEventListener("click", (event) => event.stopPropagation());
  document.addEventListener("click", () => panel.classList.add("hidden"));
  search?.addEventListener("input", () => render(search.value));
}
