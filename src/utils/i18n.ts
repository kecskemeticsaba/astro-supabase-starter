// Egyszerű HU/EN nyelvváltó a fő navigációhoz és a fiókbeállításokhoz.
// A választás a böngészőben marad (localStorage), alapból a telefon nyelve dönt:
// magyar telefonon magyar, minden máson angol — így a külföldi tesztelők
// azonnal értik a menüt, a magyar tagoknak semmi nem változik.
import { clearTranslateForBuiltin, savedTranslateLang } from "./translate";

export type Lang = "hu" | "en";

const STRINGS: Record<string, Record<Lang, string>> = {
  tagline: { hu: "— Közösségi Platform —", en: "— Community Platform —" },
  videos: { hu: "🎬 Videók", en: "🎬 Videos" },
  videosPlain: { hu: "Videók", en: "Videos" },
  feed: { hu: "Hírfolyam", en: "Feed" },
  search: { hu: "🔍 Keresés", en: "🔍 Search" },
  groups: { hu: "Csoportok", en: "Groups" },
  championship: { hu: "🏆 Bajnokság", en: "🏆 Championship" },
  messages: { hu: "✉️ Üzenetek", en: "✉️ Messages" },
  notifications: { hu: "🔔 Értesítések", en: "🔔 Notifications" },
  signIn: { hu: "Belépés", en: "Sign in" },
  community: { hu: "Közösség", en: "Community" },
  music: { hu: "Zene", en: "Music" },
  live: { hu: "Élő adás", en: "Live" },
  trends: { hu: "Trendek", en: "Trends" },
  games: { hu: "Játékok", en: "Games" },
  tokens: { hu: "Tokenek", en: "Tokens" },
  myProfile: { hu: "Profilom", en: "Profile" },
  navSearch: { hu: "Keresés", en: "Search" },
  navAlerts: { hu: "Értesítés", en: "Alerts" },
  editProfile: { hu: "Profil szerkesztése", en: "Edit profile" },
  accountSettings: { hu: "Fiókbeállítások", en: "Account settings" },
  email: { hu: "E-mail-cím", en: "Email address" },
  newPassword: { hu: "Új jelszó", en: "New password" },
  changePassword: { hu: "Jelszó módosítása", en: "Change password" },
  notifSettings: { hu: "Értesítések", en: "Notifications" },
  enableNotifs: { hu: "Értesítések engedélyezése", en: "Enable notifications" },
  deleteAccount: { hu: "Fiók törlése", en: "Delete account" },
  signInBtn: { hu: "Bejelentkezés", en: "Sign in" },
  signUpBtn: { hu: "Regisztráció", en: "Sign up" },
  emailOrUser: { hu: "E-mail-cím vagy felhasználónév", en: "Email address or username" },
  password: { hu: "Jelszó", en: "Password" },
  rememberMe: { hu: "Emlékezz rám", en: "Remember me" },
  forgotPassword: { hu: "Elfelejtett jelszó?", en: "Forgot password?" },
  orWord: { hu: "VAGY", en: "OR" },
  googleSignIn: { hu: "Belépés Google-fiókkal", en: "Sign in with Google" },
  noAccount: { hu: "Még nincs fiókod?", en: "Don't have an account yet?" },
  haveAccount: { hu: "Már van fiókod?", en: "Already have an account?" },
  registerNow: { hu: "Regisztrálj most!", en: "Register now!" },
  signInNow: { hu: "Jelentkezz be!", en: "Sign in!" },
};

export function currentLang(): Lang {
  try {
    const saved = localStorage.getItem("vybe-lang");
    if (saved === "hu" || saved === "en") return saved;
  } catch { /* privát mód */ }
  return (navigator.language || "hu").toLowerCase().startsWith("hu") ? "hu" : "en";
}

export function t(key: string): string {
  return STRINGS[key]?.[currentLang()] ?? key;
}

function applyLang(lang: Lang): void {
  document.documentElement.lang = lang;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((node) => {
    const key = node.dataset.i18n;
    if (key && STRINGS[key]) {
      // Az értesítés-jelvényt (badge) ne írjuk felül: csak az első szövegrészt cseréljük.
      const badge = node.querySelector(".notif-badge");
      if (badge) {
        const first = node.firstChild;
        if (first && first.nodeType === Node.TEXT_NODE) first.textContent = STRINGS[key][lang];
      } else {
        node.textContent = STRINGS[key][lang];
      }
    }
  });
  document.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((node) => {
    const key = node.dataset.i18nPlaceholder;
    if (key && STRINGS[key]) node.placeholder = STRINGS[key][lang];
  });
  document.querySelectorAll<HTMLButtonElement>("[data-lang-btn]").forEach((btn) => {
    const active = btn.dataset.langBtn === lang;
    btn.classList.toggle("bg-fuchsia-600", active);
    btn.classList.toggle("text-white", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

export function initLanguage(): void {
  applyLang(currentLang());
  document.querySelectorAll<HTMLButtonElement>("[data-lang-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lang = btn.dataset.langBtn === "en" ? "en" : "hu";
      try { localStorage.setItem("vybe-lang", lang); } catch { /* privát mód */ }
      // Ha Google fordítás volt aktív, a gyorsgomb kikapcsolja, és
      // újratöltéssel áll vissza az eredeti / beépített angol felület.
      const translated = savedTranslateLang();
      clearTranslateForBuiltin(lang);
      if (translated && translated !== "hu") {
        window.location.reload();
        return;
      }
      applyLang(lang);
      // A dinamikusan rajzolt fejléc-gombok (Szerkesztés/Kilépés) is frissüljenek.
      window.dispatchEvent(new CustomEvent("vybe-lang-change", { detail: lang }));
    });
  });
}
