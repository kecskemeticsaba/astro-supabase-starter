# Android alkalmazás — Play Áruház

Ez a leírás egyszerű nyelven mondja el, hogyan lesz a közösségi
oldalból letölthető Android-alkalmazás a Play Áruházban.

## Mi van már készen?

- **Capacitor-burkoló:** az oldalból Android-alkalmazás készült.
  Az app azonosítója: `com.kecskemeticsaba.community`
  (ezt SOHA ne változtasd meg, ha egyszer már feltöltötted!).
  Az app neve a telefonon: **Közösségi oldal**.
- **Ikon és indulóképernyő:** sötét, zöld ✳ ZDON ikon
  (`assets/icon.png`, `assets/splash.png`), minden méretben
  legenerálva az `android/app/src/main/res/` mappába.
- **Mobilbarát oldal:** a telefon notch-a / gesztus-sávja nem
  takarja ki a tartalmat, alul mobilmenü van (Hírfolyam /
  Csoportok / Profilom / Belépés), a beviteli mezők nem
  nagyítanak bele íráskor.
- **Hasznos parancsok:**
  - `npm run build` — a weboldal lefordítása (Netlify-re is ez kell)
  - `npm run build:android` — weboldal + Android-szinkronizálás
  - `npx cap sync android` — a legutóbbi webes változat bemásolása az appba
  - `npx cap open android` — megnyitás Android Studióban

## Fontos: hogyan működik az app?

A közösségi oldal szerveroldali (az adatok a Supabase-ből jönnek),
ezért a telefonos app **az élő weboldalt tölti be**. Ez a szokásos
megoldás az ilyen appoknál.

1. Először telepítsd a weboldalt Netlify-re (lásd a README-t),
   és állítsd be a Supabase-t.
2. Utána add meg az élő oldal címét, és úgy szinkronizálj:
   `CAPACITOR_SERVER_URL=https://TE-OLDALAD.netlify.app npm run build:android`
3. Enélkül az app csak a helyi fájlokat nyitja meg — az csak a
   ZDON főoldalt tartalmazza, a hírfolyam / profil / csoport
   oldalak akkor nem működnek benne.

## Mi kell még a Play Áruházhoz? (lépésről lépésre)

### 1. Android Studio egy számítógépen
Ezen a gépen nincs Java és Android SDK, ezért itt nem lehetett
AAB-fájlt (a Play Áruház csomagját) készíteni. Kell egy számítógép,
amin van **Android Studio** (ingyenes, a Google-től). Ott:
nyisd meg az `android` mappát, és futtasd a
`Build > Generate Signed App Bundle / APK` parancsot.

### 2. Aláírókulcs (keystore) — NAGYON FONTOS
Az első feltöltéskor Android Studio csinál egy aláírókulcsot
(`.jks` fájl + jelszavak). **Ezt a fájlt és a jelszavakat őrizd
meg biztonságos helyen, és soha ne töltsd fel GitHubra!**
Ha elveszik, ugyanazzal az app-azonosítóval soha többé nem tudod
frissíteni az appot. A Google Play App Signing bekapcsolása
ajánlott: akkor a Google őrzi a végleges kulcsot.

### 3. Play Console-fiók
- Menj a [Google Play Console](https://play.google.com/console) oldalra.
- Egyszeri **25 dollár** regisztrációs díj van.
- A Google személyazonosságot kér (személyi igazolvány / cégadatok),
  ez pár napig is tarthat.
- Hozz létre egy új alkalmazást: neve **Közösségi oldal**,
  nyelve magyar, típusa: alkalmazás, ingyenes.

### 4. Áruházi adatlap (store listing)
Ezeket kell megadni a Play Console-ban:
- **Ikon:** kész van (`assets/icon.png`, 512×512-es is ebből készül).
- **Képernyőképek:** legalább 2 db telefonos képernyőkép
  (hírfolyam, csoportok). Készítsd őket egy valódi telefonon.
- **Rövid leírás** (max. 80 karakter) és **hosszú leírás**:
  miről szól a közösség, mit lehet benne csinálni.
- **Kategória:** pl. Közösségi.
- **Adatvédelmi szabályzat (privacy policy):** kötelező, mert az
  app e-mail-címmel regisztrál és adatokat tárol (Supabase).
  Kell egy nyilvános weboldal, ahol ez olvasható — pl. a
  Netlify-oldaladon egy `/privacy` oldal.
- **Tartalombesorolás:** ki kell tölteni a kérdőívet
  (erőszak, szerencsejáték stb. — nálunk várhatóan 12+ / mindenki).
- **Adatbiztonsági űrlap:** meg kell mondani, milyen adatokat
  gyűjt az app (e-mail, felhasználónév, bejegyzések, képek/videók)
  és mire használja.

### 5. Feltöltés és ellenőrzés
1. Az Android Studióban készült **AAB-fájlt** töltsd fel először
   **Belső tesztelés** (internal testing) ágra — ezt csak te látod.
2. Telepítsd a saját telefonodra a tesztlinkről, és próbáld ki:
   belépés, bejegyzés, lájk, követés, csoport.
3. Ha jó, mehet **zárt tesztelésbe**, majd **élesbe** (production).
4. A Google átnézi az appot: az első ellenőrzés általában
   **pár nap**. Ha valamit kifogásol (pl. hiányzó adatvédelmi
   szabályzat), e-mailben megírja, mit kell javítani.
5. Minden új verziónál növeld a `versionCode`-ot
   (`android/app/build.gradle`, most: 1) és a `versionName`-et
   (most: `1.0`).

## Amit NEM csináltam meg

- **Nem töltöttem fel semmit a Play Áruházba.**
- **Nem hoztam létre Play Console-fiókot.**
- **Nem készítettem éles aláírókulcsot** (keystore) — azt neked
  kell elkészíteni Android Studióban az első feltöltéskor.
- **Nem készült AAB-fájl** ezen a gépen, mert nincs rajta
  Java / Android SDK.
- A Muse-ban készült bemutató (a „Közösségi oldal bemutató”)
  külön dolog: az csak egy kipróbálható minta, nem az Android-app.

## Gyors ellenőrzőlista indulás előtt

- [ ] A weboldal él Netlify-n, a Supabase be van állítva
- [ ] `CAPACITOR_SERVER_URL=... npm run build:android` lefutott
- [ ] Android Studio megvan egy számítógépen
- [ ] Aláírókulcs elkészítve és biztonságba téve
- [ ] Play Console-fiók kész (25 dollár befizetve)
- [ ] Adatvédelmi szabályzat oldala él
- [ ] Képernyőképek + leírások készen
- [ ] Belső tesztelés kipróbálva a saját telefonodon
