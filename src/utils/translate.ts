// Többnyelvű felület a Google Fordító ingyenes webes elemével.
// A VYBE eredeti nyelve magyar; a választott nyelvre a Google fordítja
// az egész oldalt (a dinamikusan betöltődő tartalmat is, amennyire tudja).
// A választás localStorage-ban és a googtrans cookie-ban marad meg,
// így oldalváltás és újratöltés után is érvényes. Kulcs nem kell hozzá.

export interface VybeLanguage {
  code: string; // Google Fordító nyelvkód
  hu: string; // név magyarul
  native: string; // név a saját nyelvén
}

export const LANGUAGES: VybeLanguage[] = [
  { code: "hu", hu: "Magyar", native: "Magyar" },
  { code: "en", hu: "Angol", native: "English" },
  { code: "de", hu: "Német", native: "Deutsch" },
  { code: "fr", hu: "Francia", native: "Français" },
  { code: "es", hu: "Spanyol", native: "Español" },
  { code: "it", hu: "Olasz", native: "Italiano" },
  { code: "pt", hu: "Portugál", native: "Português" },
  { code: "nl", hu: "Holland", native: "Nederlands" },
  { code: "pl", hu: "Lengyel", native: "Polski" },
  { code: "cs", hu: "Cseh", native: "Čeština" },
  { code: "sk", hu: "Szlovák", native: "Slovenčina" },
  { code: "ro", hu: "Román", native: "Română" },
  { code: "uk", hu: "Ukrán", native: "Українська" },
  { code: "ru", hu: "Orosz", native: "Русский" },
  { code: "tr", hu: "Török", native: "Türkçe" },
  { code: "ar", hu: "Arab", native: "العربية" },
  { code: "hi", hu: "Hindi", native: "हिन्दी" },
  { code: "bn", hu: "Bengáli", native: "বাংলা" },
  { code: "ur", hu: "Urdu", native: "اردو" },
  { code: "id", hu: "Indonéz", native: "Bahasa Indonesia" },
  { code: "vi", hu: "Vietnámi", native: "Tiếng Việt" },
  { code: "th", hu: "Thai", native: "ไทย" },
  { code: "ja", hu: "Japán", native: "日本語" },
  { code: "ko", hu: "Koreai", native: "한국어" },
  { code: "zh-CN", hu: "Kínai (egyszerűsített)", native: "中文（简体）" },
  { code: "zh-TW", hu: "Kínai (hagyományos)", native: "中文（繁體）" },
  { code: "sv", hu: "Svéd", native: "Svenska" },
  { code: "no", hu: "Norvég", native: "Norsk" },
  { code: "da", hu: "Dán", native: "Dansk" },
  { code: "fi", hu: "Finn", native: "Suomi" },
  { code: "el", hu: "Görög", native: "Ελληνικά" },
  { code: "bg", hu: "Bolgár", native: "Български" },
  { code: "hr", hu: "Horvát", native: "Hrvatski" },
  { code: "sr", hu: "Szerb", native: "Српски" },
  { code: "sl", hu: "Szlovén", native: "Slovenščina" },
  { code: "bs", hu: "Bosnyák", native: "Bosanski" },
  { code: "mk", hu: "Macedón", native: "Македонски" },
  { code: "sq", hu: "Albán", native: "Shqip" },
  { code: "lt", hu: "Litván", native: "Lietuvių" },
  { code: "lv", hu: "Lett", native: "Latviešu" },
  { code: "et", hu: "Észt", native: "Eesti" },
  { code: "be", hu: "Belarusz", native: "Беларуская" },
  { code: "he", hu: "Héber", native: "עברית" },
  { code: "fa", hu: "Perzsa", native: "فارسی" },
  { code: "ms", hu: "Maláj", native: "Bahasa Melayu" },
  { code: "tl", hu: "Filipino", native: "Filipino" },
  { code: "sw", hu: "Szuahéli", native: "Kiswahili" },
  { code: "am", hu: "Amhara", native: "አማርኛ" },
  { code: "ha", hu: "Hausza", native: "Hausa" },
  { code: "yo", hu: "Joruba", native: "Yorùbá" },
  { code: "ig", hu: "Igbo", native: "Igbo" },
  { code: "zu", hu: "Zulu", native: "isiZulu" },
  { code: "af", hu: "Afrikaans", native: "Afrikaans" },
  { code: "hy", hu: "Örmény", native: "Հայերեն" },
  { code: "az", hu: "Azeri", native: "Azərbaycan" },
  { code: "ka", hu: "Grúz", native: "ქართული" },
  { code: "kk", hu: "Kazah", native: "Қазақша" },
  { code: "ky", hu: "Kirgiz", native: "Кыргызча" },
  { code: "uz", hu: "Üzbég", native: "O‘zbek" },
  { code: "tg", hu: "Tádzsik", native: "Тоҷикӣ" },
  { code: "mn", hu: "Mongol", native: "Монгол" },
  { code: "ne", hu: "Nepáli", native: "नेपाली" },
  { code: "ps", hu: "Pastu", native: "پښتو" },
  { code: "si", hu: "Szingaléz", native: "සිංහල" },
  { code: "ta", hu: "Tamil", native: "தமிழ்" },
  { code: "te", hu: "Telugu", native: "తెలుగు" },
  { code: "ml", hu: "Malajálam", native: "മലയാളം" },
  { code: "kn", hu: "Kannada", native: "ಕನ್ನಡ" },
  { code: "mr", hu: "Maráthi", native: "मराठी" },
  { code: "gu", hu: "Gudzsaráti", native: "ગુજરાતી" },
  { code: "pa", hu: "Pandzsábi", native: "ਪੰਜਾਬੀ" },
  { code: "km", hu: "Khmer", native: "ខ្មែរ" },
  { code: "lo", hu: "Lao", native: "ລາວ" },
  { code: "my", hu: "Burmai", native: "မြန်မာ" },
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

  const render = (filter = ""): void => {
    const q = filter.trim().toLowerCase();
    list.innerHTML = "";
    for (const lang of LANGUAGES) {
      if (q && !lang.hu.toLowerCase().includes(q) && !lang.native.toLowerCase().includes(q)) continue;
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
