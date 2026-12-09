# Astro Supabase Starter

![Astro Supabase Starter Preview](astro-supabase-starter-preview.png)

**View demo:** [https://astro-supabase-starter.netlify.app/](https://astro-supabase-starter.netlify.app/)

The Astro Supabase starter demonstrates how to integrate **Supabase** into an Astro project deployed on Netlify.

## Deploying to Netlify

If you click "Deploy to Netlify" button, it will create a new repo for you that looks exactly like this one, and sets that repo up immediately for deployment on Netlify.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/netlify-templates/astro-supabase-starter&fullConfiguration=true)

## Astro Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## Developing Locally

| Prerequisites                                                                |
| :--------------------------------------------------------------------------- |
| [Node.js](https://nodejs.org/) v18.14+                                       |
| (optional) [nvm](https://github.com/nvm-sh/nvm) for Node version management  |
| [Netlify account](https://netlify.com/)                                      |
| [Netlify CLI](https://docs.netlify.com/cli/get-started/).                    |
| [Supabase account](https://supabase.com/)                                    |

### Set up the database

To use this template, you’ll need to set up and seed a new Supabase database.

1. Create a new Supabase project.
2. Run the SQL commands found in the `supabase/migrations` directory in the Supabase UI.
3. To seed the database with data, you can import the contents of the `supabase/seed.csv` file in the Supabase UI.

ℹ️ _Note: This template was created to be used with the Supabase extension for Netlify. If you don’t wish to use the Netlify Supabase extension, you will need to set the `SUPABASE_DATABASE_URL` and `SUPABASE_ANON_KEY` environment variables in the `.env` file._

### Install and run locally

1. Clone this repository, then run `npm install` in its root directory.

2. For the starter to have full functionality locally, please ensure you have an up-to-date version of Netlify CLI. Run:

```
npm install netlify-cli@latest -g
```

3. Link your local repository to the deployed Netlify site. This will ensure you're using the same runtime version for both local development and your deployed site.

```
netlify link
```

4. Then, run the Astro.js development server via Netlify CLI:

```
netlify dev --target-port 4321
```

If your browser doesn't navigate to the site automatically, visit [localhost:8888](http://localhost:8888).

## Support

If you get stuck along the way, get help in our [support forums](https://answers.netlify.com/).

---

## ZDON Közösség — magyar útmutató

Ez a repó már nem csak egy Astro + Supabase starter: egy közösségi oldal van benne.
A ZDON Coin oldala továbbra is a főoldalon (`/`, `src/pages/index.astro`) érhető el, nem változott.

### Mit tud az oldal?

- **Profilok** — regisztráció e-mail-címmel (`/auth`), profiloldal: `/profile/felhasznalonev`,
  profil szerkesztése: `/profile/edit` (felhasználónév, megjelenített név, bemutatkozás, profilkép URL).
- **Hírfolyam** — `/feed`: a legfrissebb bejegyzések, bejegyzés írása bejelentkezve,
  kedvelés (egy felhasználó egy bejegyzést csak egyszer kedvelhet), „Követettek” szűrő.
- **Követés** — a profiloldalon Követés / Követed gomb, követő és követett szám.
- **Csoportok** — `/groups`: csoportok listája és létrehozása, csoportoldal: `/groups/csoport-neve`,
  csatlakozás / kilépés, a csoportnak saját bejegyzései vannak.

### Beállítás (Supabase)

1. Hozz létre egy Supabase projektet (https://supabase.com), és kapcsold be az **Email** bejelentkezést
   (Authentication → Providers → Email).
2. Futtasd le a `supabase/migrations/` mappában lévő SQL fájlokat sorrendben a Supabase SQL Editorban
   (vagy `supabase db push` paranccsal, ha a Supabase CLI-t használod). Ez létrehozza a
   `profiles`, `posts`, `post_likes`, `follows`, `groups` és `group_members` táblákat,
   a Row Level Security szabályokkal együtt: nyilvánosan olvasható minden, írni csak a saját
   sorait tudja a bejelentkezett felhasználó.
3. Másold le a `.env-example` fájlt `.env` néven, és töltsd ki:
   `PUBLIC_SUPABASE_URL` és `PUBLIC_SUPABASE_ANON_KEY` (Project Settings → API).
   Ugyanezek `SUPABASE_URL` / `SUPABASE_ANON_KEY` néven is megadhatók.
   Ha nincs beállítva, az oldal nem omlik össze: a hírfolyam és a csoportok üresen jelennek meg,
   és egy sárga figyelmeztetés jelzi, hogy a Supabase hiányzik.

### Futtatás helyben

```bash
npm install
npm run dev
```

Nyisd meg: http://localhost:4321/feed — regisztrálj az `/auth` oldalon, szerkeszd a profilodat,
írj bejegyzést, kövess be egy másik felhasználót, hozz létre egy csoportot, és írj bele.

### Tesztelés röviden

- **Hírfolyam:** `/feed` — írj bejegyzést, frissítsd az oldalt, látnod kell legfelül.
- **Profil:** `/profile/edit` — ments el egy felhasználónevet, majd nyisd meg `/profile/<neved>`.
- **Követés:** nyiss meg egy másik felhasználó profilját, nyomd meg a Követés gombot,
  a követő szám nőjön, és a `/feed` „Követettek” szűrője csak az ő bejegyzéseit mutassa.
- **Csoportok:** `/groups` — hozz létre egy csoportot, csatlakozz, írj bejegyzést a csoport oldalán.
- **Kedvelés:** a bejegyzésnél nyomd meg a ♥ gombot; második kattintás visszavonja.
