import type { CapacitorConfig } from '@capacitor/cli';

// Android-alkalmazás (Capacitor) beállításai.
// appId: az alkalmazás egyedi azonosítója a Play Áruházban —
// ezt SOHA ne változtasd meg, ha egyszer már feltöltötted az appot!
// appName: a telefonon megjelenő név.
// webDir: a beépített weboldal mappája (az Astro build kimenete).
//
// HOGYAN MŰKÖDIK AZ APP?
// A közösségi oldal szerveroldali (Netlify/SSR), ezért a telefonos
// app alapból az ÉLŐ weboldalt tölti be. Ehhez telepítsd először a
// weboldalt Netlify-re, majd add meg az URL-jét:
//   CAPACITOR_SERVER_URL=https://TE-OLDALAD.netlify.app npm run build:android
// Ha nincs megadva, az app a helyi dist/ mappát nyitja meg —
// az csak a ZDON főoldalt tartalmazza, a hírfolyam / profil /
// csoport oldalak akkor nem működnek benne. Részletek: ANDROID-PLAY.md
const serverUrl = process.env.CAPACITOR_SERVER_URL;

const config: CapacitorConfig = {
  appId: 'com.kecskemeticsaba.community',
  appName: 'Közösségi oldal',
  webDir: 'dist',
  ...(serverUrl
    ? {
        server: {
          url: serverUrl,
          cleartext: false,
        },
      }
    : {}),
  android: {
    allowMixedContent: false,
  },
};

export default config;
