// Browser-side wiring for the community site.
// All writes go straight to Supabase with the anon key; Row Level Security
// (see supabase/migrations) only lets a signed-in user act as themselves.
import { getSupabase, isSupabaseConfigured } from './database'
import { slugify, formatDate } from './community'
import { USERNAME_RE, maskEmailsInText, needsNameSetup, normalizeUsernameKey, publicDisplayName, publicUsername, suggestUsername } from './privacy'
import {
  extractYouTubeId,
  extractTikTokId,
  extractTikTokShortLink,
  extractSunoId,
  extractSunoShortLink,
} from './embeds'
import { Capacitor } from '@capacitor/core'
import { currentLang } from './i18n'
import { Browser } from '@capacitor/browser'
import { App } from '@capacitor/app'

type SupabaseClient = NonNullable<ReturnType<typeof getSupabase>>

// Deep link, amire a Supabase visszairányítja a böngészőt Google-belépés
// után az appban. Ezt a Supabase-ben is engedélyezni kell:
// Authentication → URL Configuration → Redirect URLs: vybe://auth/callback
const OAUTH_REDIRECT_SCHEME = 'vybe://auth/callback'

let appUrlOpenRegistered = false

/** Appban: a deep linkre érkező OAuth-kódot sessionre váltjuk. */
function registerAppUrlOpen(client: SupabaseClient): void {
  if (appUrlOpenRegistered) return
  appUrlOpenRegistered = true
  void App.addListener('appUrlOpen', async ({ url }) => {
    if (!url.startsWith(OAUTH_REDIRECT_SCHEME)) return
    await Browser.close().catch(() => undefined)
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return
    }
    const error = parsed.searchParams.get('error')
    if (error) {
      showMsg('msg', `Google belépés nem sikerült: ${parsed.searchParams.get('error_description') || error}`)
      return
    }
    // A Supabase a tokent a flow-tól függően az URL fragment részében is
    // visszaadhatja (#access_token=...&refresh_token=...), nem csak
    // query-ben code formájában. A fragmentben is ugyanúgy lehet hiba.
    const fragment = new URLSearchParams(parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash)
    const fragmentError = fragment.get('error')
    if (fragmentError) {
      showMsg('msg', `Google belépés nem sikerült: ${fragment.get('error_description') || fragmentError}`)
      return
    }
    const accessToken = fragment.get('access_token')
    const refreshToken = fragment.get('refresh_token')
    if (accessToken && refreshToken) {
      const { data, error: sessionError } = await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      if (sessionError) {
        showMsg('msg', `Google belépés nem sikerült: ${sessionError.message}`)
        return
      }
      if (data.user) await ensureProfile(client, data.user.id, data.user.email)
      window.location.href = '/feed'
      return
    }
    const code = parsed.searchParams.get('code')
    if (!code) {
      showMsg('msg', 'Google belépés nem sikerült: hiányzik a megerősítő kód.')
      return
    }
    const { data, error: exchangeError } = await client.auth.exchangeCodeForSession(code)
    if (exchangeError) {
      showMsg('msg', `Google belépés nem sikerült: ${exchangeError.message}`)
      return
    }
    if (data.user) await ensureProfile(client, data.user.id, data.user.email)
    window.location.href = '/feed'
  })
}

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null
}

function showMsg(id: string, text: string, ok = false): void {
  const node = el<HTMLElement>(id)
  if (!node) return
  node.textContent = text
  node.classList.remove('hidden')
  node.style.color = ok ? '#4ade80' : '#f87171'
}

async function requireClient(): Promise<SupabaseClient | null> {
  if (!isSupabaseConfigured()) {
    showMsg('msg', 'A Supabase nincs beállítva. Add meg a PUBLIC_SUPABASE_URL és PUBLIC_SUPABASE_ANON_KEY értékeket a .env fájlban.')
    return null
  }
  return getSupabase()
}

async function currentUserId(client: SupabaseClient): Promise<string | null> {
  const { data } = await client.auth.getUser()
  return data.user?.id ?? null
}

async function ensureProfile(client: SupabaseClient, userId: string, email: string | undefined): Promise<void> {
  const { data } = await client.from('profiles').select('id').eq('id', userId).single()
  if (data) return
  // Adatvédelem: új profilnál NE az e-mailből képezzünk nevet, hogy a
  // Gmail-cím eleje ne legyen látható más felhasználóknak. A tag a
  // profil-szerkesztésben bármikor átírhatja a nevét.
  void email
  await client.from('profiles').insert({
    id: userId,
    username: `vybe_${userId.slice(0, 8)}`,
    display_name: 'VYBE tag',
  })
}

function escapeHtml(text: string): string {
  // Szövegmegjelenítéskor az e-mail címeket is elrejtjük.
  return maskEmailsInText(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c))
}

/** Bejegyzésszöveg HTML-ben, kattintható #hashtagekkel. */
export function linkifyHashtags(text: string): string {
  return text
    .split(/(#[\p{L}\p{N}_]{1,40})/gu)
    .map((part) =>
      /^#[\p{L}\p{N}_]{1,40}$/u.test(part)
        ? `<a href="/hashtag/${encodeURIComponent(part.slice(1).toLowerCase())}" class="font-bold text-fuchsia-300 hover:underline">${escapeHtml(part)}</a>`
        : escapeHtml(part),
    )
    .join('')
}

/** Auth page: ha már be van jelentkezve a felhasználó, egyből a hírfolyamra küldjük. */
export async function redirectIfSignedIn(): Promise<void> {
  if (!isSupabaseConfigured()) return
  const client = getSupabase()
  if (!client) return
  const { data } = await client.auth.getSession()
  if (data.session) window.location.href = '/feed'
}

/** Auth page: sign-up + sign-in with email + password. */
export function initGoogleButton(): void {
  const btn = el<HTMLButtonElement>('btn-google')
  if (!btn) return
  btn.addEventListener('click', async () => {
    const client = await requireClient()
    if (!client) return
    // Appban (Capacitor): a Google nem engedi a bejelentkezést beágyazott
    // WebView-ből (disallowed_useragent), ezért a bejelentkezés a telefon
    // rendes böngészőjében (Chrome Custom Tab) nyílik meg, és deep linken
    // (vybe://auth/callback) tér vissza az appba.
    if (Capacitor.isNativePlatform()) {
      registerAppUrlOpen(client)
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { skipBrowserRedirect: true, redirectTo: OAUTH_REDIRECT_SCHEME },
      })
      if (error) return showMsg('msg', `Google belépés nem sikerült: ${error.message}`)
      if (!data.url) return showMsg('msg', 'Google belépés nem sikerült: nem kaptunk bejelentkező linket.')
      try {
        await Browser.open({ url: data.url })
      } catch (e) {
        showMsg('msg', `Nem sikerült megnyitni a böngészőt: ${e instanceof Error ? e.message : 'ismeretlen hiba'}`)
      }
      return
    }
    // Böngészőben marad a sima átirányításos folyamat.
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/feed` },
    })
    if (error) showMsg('msg', `Google belépés nem sikerült: ${error.message}`)
  })
}

export function initAuthForm(): void {
  const form = el<HTMLFormElement>('auth-form')
  const modeInput = el<HTMLInputElement>('auth-mode')
  if (!form || !modeInput) return
  const signupBtn = el<HTMLButtonElement>('btn-signup')
  const signinBtn = el<HTMLButtonElement>('btn-signin')
  const submitLabel = el<HTMLElement>('submit-label')
  const switchText = el<HTMLElement>('auth-switch-text')
  const switchLink = el<HTMLButtonElement>('link-switch')

  const setMode = (mode: 'signup' | 'signin'): void => {
    modeInput.value = mode
    if (signupBtn) signupBtn.className = mode === 'signup' ? 'tesla-btn flex-1' : 'flex-1 rounded-full px-4 py-2 font-bold text-white'
    if (signinBtn) signinBtn.className = mode === 'signin' ? 'tesla-btn flex-1' : 'flex-1 rounded-full px-4 py-2 font-bold text-white'
    const en = currentLang() === 'en'
    if (submitLabel) { submitLabel.removeAttribute('data-i18n'); submitLabel.textContent = mode === 'signup' ? (en ? 'Sign up' : 'Regisztráció') : (en ? 'Sign in' : 'Bejelentkezés') }
    if (switchText) { switchText.removeAttribute('data-i18n'); switchText.textContent = mode === 'signup' ? (en ? 'Already have an account?' : 'Már van fiókod?') : (en ? "Don't have an account yet?" : 'Még nincs fiókod?') }
    if (switchLink) { switchLink.removeAttribute('data-i18n'); switchLink.textContent = mode === 'signup' ? (en ? 'Sign in!' : 'Jelentkezz be!') : (en ? 'Register now!' : 'Regisztrálj most!') }
  }
  window.addEventListener('vybe-lang-change', () => setMode(modeInput.value === 'signup' ? 'signup' : 'signin'))
  signupBtn?.addEventListener('click', () => setMode('signup'))
  signinBtn?.addEventListener('click', () => setMode('signin'))
  switchLink?.addEventListener('click', () => {
    setMode(modeInput.value === 'signup' ? 'signin' : 'signup')
    el<HTMLInputElement>('auth-email')?.focus()
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = await requireClient()
    if (!client) return
    const email = (el<HTMLInputElement>('auth-email')?.value ?? '').trim()
    const password = el<HTMLInputElement>('auth-password')?.value ?? ''
    if (!email || password.length < 6) {
      showMsg('msg', 'Adj meg egy e-mail-címet és legalább 6 karakteres jelszót.')
      return
    }
    showMsg('msg', 'Dolgozom…', true)
    if (modeInput.value === 'signup') {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: 'https://zdoncoin.netlify.app/auth' },
      })
      if (error) return showMsg('msg', `Regisztráció nem sikerült: ${error.message}`)
      if (data.user) await ensureProfile(client, data.user.id, email)
      showMsg('msg', 'Regisztráció kész! Nézd meg az e-mail-fiókodat, ha megerősítés kell, aztán jelentkezz be.', true)
      setMode('signin')
    } else {
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      if (error) return showMsg('msg', `Belépés nem sikerült: ${error.message}`)
      if (data.user) await ensureProfile(client, data.user.id, email)
      window.location.href = '/feed'
    }
  })
}

/** Sign-out button (present in the header on signed-in pages). */
export function initSignOut(): void {
  const btn = el<HTMLButtonElement>('btn-signout')
  if (!btn) return
  btn.addEventListener('click', async () => {
    btn.disabled = true
    btn.textContent = currentLang() === 'en' ? 'Signing out…' : 'Kilépés…'
    try {
      const client = getSupabase()
      if (client) await client.auth.signOut()
    } finally {
      window.location.href = '/auth'
    }
  })
}

/** Update the header auth area: show profile link / sign-out when signed in. */
export async function initHeaderAuth(): Promise<void> {
  const client = getSupabase()
  const area = el<HTMLElement>('header-auth')
  if (!client || !area) return
  const { data } = await client.auth.getUser()
  if (!data.user) return
  const { data: profile } = await client.from('profiles').select('username,display_name').eq('id', data.user.id).single()
  const name = publicDisplayName(profile?.display_name, profile?.username, currentLang() === 'en' ? 'My profile' : 'Profilom')
  const href = profile?.username ? `/profile/${encodeURIComponent(profile.username)}` : '/profile/edit'
  const render = (): void => {
    const en = currentLang() === 'en'
    area.innerHTML =
      `<a href="${href}" class="chip-nav">👤 ${escapeHtml(name)}</a> ` +
      `<a href="/profile/edit" class="chip-nav">⚙️ ${en ? 'Settings' : 'Beállítások'}</a> ` +
      `<button id="btn-signout" type="button" class="chip-nav">🚪 ${en ? 'Sign out' : 'Kilépés'}</button>`
    initSignOut()
  }
  render()
  window.addEventListener('vybe-lang-change', render)
}

/**
 * Kötelező név-megadás: bejelentkezés után, ha a profil még az
 * alapértelmezett „VYBE tag” / `vybe_<8 hex>` nevet viseli (vagy a régi,
 * e-mailből képzett nevet), nem bezárható modal kéri a megjelenő nevet és
 * a felhasználónevet. Amíg nincs megadva, minden fő oldalon megjelenik;
 * kijelentkezni a modalból is lehet, hogy senki ne ragadjon be.
 * Aki már egyedi nevet állított be, azt nem zavarja.
 */
/** Foglalt-e a felhasználónév másik tagnál, kis/nagybetűtől és ékezettől függetlenül? */
async function usernameTaken(client: SupabaseClient, username: string, ownId: string): Promise<boolean> {
  const { data } = await client.from('profiles').select('id,username').neq('id', ownId)
  const key = normalizeUsernameKey(username)
  return (data ?? []).some((r) => r.username && normalizeUsernameKey(r.username) === key)
}

let nameGateStarted = false
export async function initNameGate(): Promise<void> {
  if (nameGateStarted) return
  nameGateStarted = true
  const excluded = ['/auth', '/zdon', '/privacy', '/fiok-torlese', '/gyermekbiztonsag', '/bejelentes']
  if (excluded.some((p) => window.location.pathname === p || window.location.pathname.startsWith(`${p}/`))) return
  const client = getSupabase()
  if (!client) return
  const { data } = await client.auth.getUser()
  if (!data.user) return
  const userId = data.user.id
  await ensureProfile(client, userId, data.user.email)
  const { data: profile, error } = await client
    .from('profiles')
    .select('username,display_name')
    .eq('id', userId)
    .single()
  // Hálózati hiba esetén nem zárjuk ki a tagot; következő oldalon újra próbáljuk.
  if (error || !profile) return
  if (!needsNameSetup(profile.display_name, profile.username)) return
  if (document.getElementById('vybe-name-gate')) return

  // Csak már saját (nem alapértelmezett, nem e-mail-eredetű) értéket töltünk elő.
  const displayPrefill =
    profile.display_name &&
    publicDisplayName(profile.display_name, profile.username) === profile.display_name.trim()
      ? profile.display_name.trim()
      : ''
  const usernamePrefill =
    profile.username &&
    USERNAME_RE.test(profile.username) &&
    publicUsername(profile.username, profile.display_name) === profile.username
      ? profile.username
      : ''

  const overlay = document.createElement('div')
  overlay.id = 'vybe-name-gate'
  overlay.className =
    'fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#120A24]/95 p-4 backdrop-blur'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-labelledby', 'vybe-name-gate-title')
  overlay.innerHTML = `
    <form id="vybe-name-gate-form" class="tesla-card my-auto w-full max-w-md text-left">
      <h2 id="vybe-name-gate-title" class="text-center text-2xl font-black text-white">👤 Add meg a neved</h2>
      <p class="mt-2 text-center text-sm text-purple-200">
        A VYBE-on minden tagnak saját neve van. Add meg, hogyan lássanak a többiek —
        e-mail címet nem használhatsz névként.
      </p>
      <label class="mt-5 block font-bold text-purple-100" for="vybe-name-display">Megjelenő név *</label>
      <input id="vybe-name-display" type="text" maxlength="50" autocomplete="name"
        placeholder="Pl. Csaba" value="${escapeHtml(displayPrefill)}"
        class="mt-1 w-full rounded-2xl border border-purple-500/60 bg-purple-950/70 px-4 py-3 text-white placeholder:text-purple-300/50 focus:border-fuchsia-400 focus:outline-none" />
      <label class="mt-4 block font-bold text-purple-100" for="vybe-name-username">Felhasználónév *</label>
      <div class="mt-1 flex items-center rounded-2xl border border-purple-500/60 bg-purple-950/70 px-4 focus-within:border-fuchsia-400">
        
        <input id="vybe-name-username" type="text" maxlength="30" autocomplete="username"
          placeholder="Pl. Csába" value="${escapeHtml(usernamePrefill)}"
          class="w-full bg-transparent px-1 py-3 text-white placeholder:text-purple-300/50 focus:outline-none" />
      </div>
      <p class="mt-1 text-xs text-purple-300/80">Pontosan úgy jelenik meg, ahogy beírod — ékezet és szóköz is lehet benne. Ez lesz a profilod címe is.</p>
      <p id="vybe-name-gate-msg" class="mt-3 hidden font-bold"></p>
      <button id="vybe-name-gate-save" type="submit" class="tesla-btn mt-5 w-full">Mentés, mehetünk tovább ⚡</button>
      <button id="vybe-name-gate-signout" type="button"
        class="mt-3 w-full rounded-full border border-purple-500/60 px-6 py-2 font-bold text-purple-200">
        🚪 Kijelentkezés
      </button>
    </form>`
  document.body.appendChild(overlay)
  document.body.style.overflow = 'hidden'

  const form = el<HTMLFormElement>('vybe-name-gate-form')
  const displayInput = el<HTMLInputElement>('vybe-name-display')
  const usernameInput = el<HTMLInputElement>('vybe-name-username')
  const saveBtn = el<HTMLButtonElement>('vybe-name-gate-save')
  let usernameTouched = Boolean(usernamePrefill)
  usernameInput?.addEventListener('input', () => {
    usernameTouched = true
  })
  displayInput?.addEventListener('input', () => {
    if (usernameTouched || !usernameInput) return
    usernameInput.value = suggestUsername(displayInput.value)
  })
  window.setTimeout(() => (displayPrefill ? usernameInput : displayInput)?.focus(), 50)

  el<HTMLButtonElement>('vybe-name-gate-signout')?.addEventListener('click', async () => {
    try {
      await client.auth.signOut()
    } finally {
      window.location.href = '/auth'
    }
  })

  form?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const displayName = (displayInput?.value ?? '').trim()
    const username = (usernameInput?.value ?? '').trim()
    const fail = (text: string): void => showMsg('vybe-name-gate-msg', text)
    if (displayName.includes('@') || username.includes('@')) {
      return fail('E-mail címet nem használhatsz névként. Adj meg egy saját nevet.')
    }
    if (displayName.length < 2) return fail('Adj meg egy megjelenő nevet (legalább 2 karakter).')
    if (displayName.toLowerCase() === 'vybe tag') return fail('Válassz saját nevet a „VYBE tag” helyett.')
    if (!USERNAME_RE.test(username)) {
      return fail('A felhasználónév 3–30 karakter legyen: betű (ékezettel is), szám, szóköz, aláhúzás, pont vagy kötőjel lehet benne.')
    }
    if (/^vybe_[0-9a-f]{8}$/.test(username)) return fail('Válassz saját felhasználónevet az automatikus helyett.')
    if (saveBtn) {
      saveBtn.disabled = true
      saveBtn.textContent = 'Mentés…'
    }
    // Egyediség kis/nagybetűtől és ékezettől függetlenül.
    const taken = await usernameTaken(client, username, userId)
    if (taken) {
      if (saveBtn) {
        saveBtn.disabled = false
        saveBtn.textContent = 'Mentés, mehetünk tovább ⚡'
      }
      return fail(`A(z) ${username} felhasználónév már foglalt. Válassz másikat.`)
    }
    const { error: saveError } = await client
      .from('profiles')
      .update({ display_name: displayName, username })
      .eq('id', userId)
    if (saveError) {
      if (saveBtn) {
        saveBtn.disabled = false
        saveBtn.textContent = 'Mentés, mehetünk tovább ⚡'
      }
      const duplicate = /duplicate|unique|already exists/i.test(saveError.message)
      return fail(
        duplicate
          ? `A(z) ${username} felhasználónév már foglalt. Válassz másikat.`
          : `Mentés nem sikerült: ${saveError.message}`,
      )
    }
    overlay.remove()
    document.body.style.overflow = ''
    // Frissítés, hogy a fejlécben és mindenhol az új név látszódjon.
    window.location.reload()
  })
}

/** Create-post form. data-group-id (optional) posts into a group.
 *  Optional file input (#post-file): image / video / audio upload to the
 *  public Supabase Storage bucket "post-media" (see migration
 *  20251212120000_post_media_bucket.sql — the bucket must exist). */
export function initPostForm(): void {
  const form = el<HTMLFormElement>('post-form')
  if (!form) return
  // Fájl előnézete kiválasztás után (kép kicsiben / fájlnév) + eltávolítás.
  const fileInput = el<HTMLInputElement>('post-file')
  const preview = el<HTMLElement>('post-file-preview')
  if (fileInput && preview) {
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0] ?? null
      preview.innerHTML = ''
      if (!file) {
        preview.classList.add('hidden')
        preview.classList.remove('flex')
        return
      }
      if (file.type.startsWith('image/')) {
        const img = document.createElement('img')
        img.src = URL.createObjectURL(file)
        img.alt = 'Csatolt kép előnézete'
        img.className = 'h-20 w-20 rounded-xl border border-purple-500/50 object-cover'
        preview.appendChild(img)
      }
      const name = document.createElement('span')
      name.className = 'min-w-0 flex-1 truncate text-sm text-purple-200'
      name.textContent = file.type.startsWith('video/') ? `🎬 ${file.name}` : file.name
      preview.appendChild(name)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '✕ Eltávolítás'
      remove.className =
        'shrink-0 rounded-full border border-purple-500/60 bg-purple-950/60 px-4 py-2 text-sm font-bold text-purple-100 active:scale-[0.98]'
      remove.addEventListener('click', () => {
        fileInput.value = ''
        preview.innerHTML = ''
        preview.classList.add('hidden')
        preview.classList.remove('flex')
      })
      preview.appendChild(remove)
      preview.classList.remove('hidden')
      preview.classList.add('flex')
    })
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      showMsg('msg', 'Előbb jelentkezz be a /auth oldalon.')
      return
    }
    await ensureProfile(client, userId, (await client.auth.getUser()).data.user?.email)
    const content = (el<HTMLTextAreaElement>('post-content')?.value ?? '').trim()
    const file = el<HTMLInputElement>('post-file')?.files?.[0] ?? null
    if (!content && !file) return showMsg('msg', 'Írj valamit a bejegyzésbe, vagy csatolj fájlt.')
    const groupId = form.dataset.groupId || null

    let mediaUrl: string | null = null
    let mediaType: string | null = null
    if (file) {
      if (file.type.startsWith('image/')) mediaType = 'image'
      else if (file.type.startsWith('video/')) mediaType = 'video'
      else if (file.type.startsWith('audio/')) mediaType = 'audio'
      else return showMsg('msg', 'Csak kép-, videó- vagy hangfájlt tudsz csatolni.')
      if (file.size > 50 * 1024 * 1024) return showMsg('msg', 'A fájl túl nagy: legfeljebb 50 MB lehet.')
      const uploadFile = await compressMedia(file, (text) => showMsg('msg', text, true))
      showMsg('msg', 'Feltöltöm a fájlt…', true)
      const ext = (uploadFile.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
      const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      const { error: uploadError } = await client.storage.from('post-media').upload(path, uploadFile, { contentType: uploadFile.type, cacheControl: '604800' })
      if (uploadError) {
        return showMsg('msg', `A fájl feltöltése nem sikerült: ${uploadError.message}`)
      }
      mediaUrl = client.storage.from('post-media').getPublicUrl(path).data.publicUrl
    }

    const fallback = mediaType === 'audio' ? '🎵 Hangbejegyzés' : mediaType === 'video' ? '🎬 Videó' : mediaType === 'image' ? '🖼️ Kép' : ''
    const priceRaw = el<HTMLInputElement>('post-price')?.value.trim() ?? ''
    const price = priceRaw ? Number.parseInt(priceRaw, 10) : null
    const { data: newPost, error } = await client
      .from('posts')
      .insert({
        author_id: userId,
        content: content || fallback,
        group_id: groupId,
        media_url: mediaUrl,
        media_type: mediaType,
        price: price != null && Number.isFinite(price) && price >= 0 ? price : null,
      })
      .select('id')
      .single()
    if (error) return showMsg('msg', `Nem sikerült közzétenni: ${error.message}`)
    await notifyNewPost(client, userId, newPost?.id ?? null, groupId)
    window.location.reload()
  })
}

/** Like buttons: <button class="like-btn" data-post-id="...">. One like per user. */
export function initLikeButtons(): void {
  const likeMsgId = document.getElementById('like-msg') ? 'like-msg' : 'msg'
  document.querySelectorAll<HTMLButtonElement>('.like-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const client = await requireClient()
      if (!client) return
      const userId = await currentUserId(client)
      if (!userId) {
        showMsg(likeMsgId, 'A kedveléshez jelentkezz be.')
        return
      }
      const postId = btn.dataset.postId
      if (!postId) return
      const liked = btn.dataset.liked === 'true'
      const countEl = btn.querySelector('.like-count')
      if (liked) {
        const { error } = await client.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId)
        if (error) return showMsg(likeMsgId, `Nem sikerült: ${error.message}`)
        btn.dataset.liked = 'false'
        if (countEl) countEl.textContent = String(Math.max(0, Number(countEl.textContent || '0') - 1))
      } else {
        const { error } = await client.from('post_likes').insert({ post_id: postId, user_id: userId })
        if (error) return showMsg(likeMsgId, `Nem sikerült: ${error.message}`)
        btn.dataset.liked = 'true'
        const authorId = btn.dataset.authorId || btn.closest<HTMLElement>('[data-author-id]')?.dataset.authorId
        if (authorId) void notify(client, userId, authorId, 'like', postId)
        if (countEl) countEl.textContent = String(Number(countEl.textContent || '0') + 1)
      }
      btn.classList.toggle('text-red-400', btn.dataset.liked === 'true')
    })
  })
}


/** Mentett bejegyzések: post_saves tábla (migráció:
 *  20251230235900_post_saves.sql). Amíg a migráció nem futott le,
 *  a mentések a telefon/böngésző helyi tárában maradnak, így a gomb
 *  azonnal működik; migráció után fiókhoz kötve, minden eszközön látszik. */
const SAVED_LOCAL_KEY = 'vybe-saved-posts'

function localSavedIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_LOCAL_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function setLocalSavedIds(ids: string[]): void {
  try {
    localStorage.setItem(SAVED_LOCAL_KEY, JSON.stringify([...new Set(ids)]))
  } catch {
    // Helyi tár nélkül a fiókos mentés még működhet.
  }
}

async function loadSavedIds(client: SupabaseClient | null): Promise<Set<string>> {
  const ids = new Set(localSavedIds())
  if (!client) return ids
  const userId = await currentUserId(client)
  if (!userId) return ids
  const { data, error } = await client.from('post_saves').select('post_id').eq('user_id', userId)
  if (!error) for (const row of data ?? []) ids.add(row.post_id)
  return ids
}

function markSaveButtons(saved: Set<string>): void {
  document.querySelectorAll<HTMLButtonElement>('.save-btn').forEach((btn) => {
    const isSaved = Boolean(btn.dataset.postId && saved.has(btn.dataset.postId))
    if (btn.dataset.saved === (isSaved ? 'true' : 'false')) return
    btn.dataset.saved = isSaved ? 'true' : 'false'
    btn.classList.toggle('text-amber-300', isSaved)
    const label = btn.querySelector('.save-label')
    if (label) label.textContent = isSaved ? 'Mentve' : 'Mentés'
    btn.title = isSaved ? 'Mentve – koppints a mentés törléséhez' : 'Mentés a Mentett listára'
  })
}

let postExtrasInitialized = false

/** Mentés (🔖) és megosztás (🔗) gomb minden bejegyzésen/videón.
 *  Eseménydelegálás, így a kereső és a Mentett oldal kliensoldalon
 *  renderelt kártyáin is működik. */
export function initPostExtras(): void {
  if (postExtrasInitialized) return
  postExtrasInitialized = true
  const client = getSupabase()
  let saved = new Set<string>(localSavedIds())
  markSaveButtons(saved)
  void loadSavedIds(client).then((ids) => {
    saved = ids
    markSaveButtons(saved)
  })
  // Új kártyák (kereső, Mentett oldal) jelölése is frissüljön.
  let scanQueued = false
  const observer = new MutationObserver(() => {
    if (scanQueued) return
    scanQueued = true
    window.setTimeout(() => {
      scanQueued = false
      markSaveButtons(saved)
    }, 150)
  })
  observer.observe(document.body, { childList: true, subtree: true })

  document.addEventListener('click', async (event) => {
    const target = event.target as HTMLElement
    const saveBtn = target.closest<HTMLButtonElement>('.save-btn')
    const shareBtn = target.closest<HTMLButtonElement>('.share-btn')
    const postId = saveBtn?.dataset.postId ?? shareBtn?.dataset.postId
    if (!postId) return
    const msgId = document.getElementById('like-msg') ? 'like-msg' : 'msg'
    if (shareBtn) {
      const url = `${window.location.origin}/bejegyzes/${postId}`
      const card = shareBtn.closest<HTMLElement>('article[data-post], section')
      const text = card?.querySelector('.post-content')?.textContent?.trim().slice(0, 200) ?? 'Nézd meg ezt a VYBE bejegyzést!'
      try {
        if (navigator.share) {
          await navigator.share({ title: 'VYBE bejegyzés', text, url })
          return
        }
        throw new Error('no-web-share')
      } catch (e) {
        // A felhasználó megszakította a megosztást: nem hiba.
        if (e instanceof Error && e.name === 'AbortError') return
        try {
          await navigator.clipboard.writeText(url)
          showMsg(msgId, '🔗 A bejegyzés linkje másolva – illeszd be, ahova küldeni szeretnéd!', true)
        } catch {
          window.prompt('Másold ki a bejegyzés linkjét:', url)
        }
      }
      return
    }
    if (!saveBtn) return
    const wasSaved = saved.has(postId)
    // Azonnali visszajelzés, utána mentünk fiókba (vagy helyi tárba).
    if (wasSaved) saved.delete(postId)
    else saved.add(postId)
    markSaveButtons(saved)
    let storedInAccount = false
    if (client) {
      const userId = await currentUserId(client)
      if (userId) {
        const { error } = wasSaved
          ? await client.from('post_saves').delete().eq('post_id', postId).eq('user_id', userId)
          : await client.from('post_saves').insert({ post_id: postId, user_id: userId })
        storedInAccount = !error
      }
    }
    // Helyi tartalék: kijelentkezve vagy a migráció lefutása előtt is megmarad.
    const local = new Set(localSavedIds())
    if (wasSaved) local.delete(postId)
    else if (!storedInAccount) local.add(postId)
    setLocalSavedIds([...local])
    showMsg(
      msgId,
      wasSaved
        ? '🔖 Mentés törölve.'
        : storedInAccount
          ? '🔖 Mentve! A profilodnál, a „Mentett” listában találod.'
          : '🔖 Mentve erre az eszközre! A „Mentett” listában találod.',
      true,
    )
    document.dispatchEvent(new CustomEvent('vybe-saved-changed'))
  })
}

/** Mentett oldal (/mentett): a mentett bejegyzések listája. */
export function initSavedPosts(): void {
  const listEl = el<HTMLElement>('saved-list')
  if (!listEl) return
  const client = getSupabase()
  const render = async (): Promise<void> => {
    const ids = [...(await loadSavedIds(client))]
    if (ids.length === 0) {
      listEl.innerHTML =
        '<p class="text-purple-300/70">Még nincs mentett bejegyzésed. A hírfolyamban vagy a videóknál koppints a 🔖 Mentés gombra, és itt gyűlik össze.</p>'
      return
    }
    if (!client) {
      listEl.innerHTML = '<p class="text-purple-300/70">A mentett bejegyzések betöltéséhez a Supabase beállítása szükséges.</p>'
      return
    }
    const { data, error } = await client
      .from('posts')
      .select(SEARCH_POST_SELECT)
      .in('id', ids.slice(0, 100))
    if (error) {
      listEl.innerHTML = `<p class="text-purple-300/70">A mentett bejegyzések most nem tölthetők be: ${escapeHtml(error.message)}</p>`
      return
    }
    const posts = (data ?? []) as unknown as SearchPost[]
    // A mentés sorrendje: legutóbb mentett elöl (a helyi lista sorrendje,
    // fiókos mentésnél a lekérdezés sorrendje marad a többinél).
    const order = new Map(ids.map((id, i) => [id, i]))
    posts.sort((a, b) => (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0))
    listEl.innerHTML = posts.length
      ? posts.map(searchPostCardHtml).join('')
      : '<p class="text-purple-300/70">A mentett bejegyzések már nem érhetők el (lehet, hogy törölték őket).</p>'
    initLikeButtons()
    initComments()
    markSaveButtons(new Set(ids))
  }
  void render()
  document.addEventListener('vybe-saved-changed', () => void render())
}

/** Follow / unfollow button on a profile. data-profile-id = the profile to follow. */
export function initFollowButton(): void {
  const btn = el<HTMLButtonElement>('follow-btn')
  if (!btn) return
  btn.addEventListener('click', async () => {
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return showMsg('msg', 'A követéshez jelentkezz be.')
    const targetId = btn.dataset.profileId
    if (!targetId || targetId === userId) return
    const following = btn.dataset.following === 'true'
    if (following) {
      const { error } = await client.from('follows').delete().eq('follower_id', userId).eq('following_id', targetId)
      if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
      btn.dataset.following = 'false'
      btn.textContent = 'Követés'
    } else {
      const { error } = await client.from('follows').insert({ follower_id: userId, following_id: targetId })
      if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
      btn.dataset.following = 'true'
      void notify(client, userId, targetId, 'follow')
      btn.textContent = 'Követed ✓'
    }
    window.location.reload()
  })
}

/** Feed filter: "Összes" / "Követettek" — hides posts whose author is not followed. */
export function initFeedFilter(): void {
  const allBtn = el<HTMLButtonElement>('filter-all')
  const followingBtn = el<HTMLButtonElement>('filter-following')
  if (!allBtn || !followingBtn) return
  const setActive = (which: 'all' | 'following'): void => {
    allBtn.className = which === 'all' ? 'px-4 py-2 rounded bg-purple-500 text-white font-bold' : 'rounded-full border border-purple-500/60 bg-purple-950/60 px-4 py-2 font-bold text-white'
    followingBtn.className = which === 'following' ? 'px-4 py-2 rounded bg-purple-500 text-white font-bold' : 'rounded-full border border-purple-500/60 bg-purple-950/60 px-4 py-2 font-bold text-white'
  }
  allBtn.addEventListener('click', () => {
    setActive('all')
    document.querySelectorAll<HTMLElement>('[data-post]').forEach((p) => { p.style.display = '' })
  })
  followingBtn.addEventListener('click', async () => {
    setActive('following')
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return showMsg('msg', 'A „Követettek” szűrőhöz jelentkezz be.')
    const { data } = await client.from('follows').select('following_id').eq('follower_id', userId)
    const followed = new Set((data ?? []).map((r) => r.following_id))
    document.querySelectorAll<HTMLElement>('[data-post]').forEach((p) => {
      p.style.display = followed.has(p.dataset.authorId ?? '') ? '' : 'none'
    })
  })
}

/** Create-group form on /groups. */
export function initGroupForm(): void {
  const form = el<HTMLFormElement>('group-form')
  if (!form) return
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return showMsg('msg', 'Csoport létrehozásához jelentkezz be.')
    await ensureProfile(client, userId, (await client.auth.getUser()).data.user?.email)
    const name = (el<HTMLInputElement>('group-name')?.value ?? '').trim()
    const description = (el<HTMLTextAreaElement>('group-description')?.value ?? '').trim()
    if (!name) return showMsg('msg', 'Adj nevet a csoportnak.')
    const slug = slugify(name)
    const { data, error } = await client
      .from('groups')
      .insert({ name, slug, description: description || null, owner_id: userId })
      .select('id, slug')
      .single()
    if (error) return showMsg('msg', `Nem sikerült létrehozni: ${error.message}`)
    if (data) {
      await client.from('group_members').insert({ group_id: data.id, user_id: userId })
      window.location.href = `/groups/${data.slug}`
    }
  })
}

/** Join / leave button on a group page. */
export function initGroupJoin(): void {
  const btn = el<HTMLButtonElement>('group-join-btn')
  if (!btn) return
  btn.addEventListener('click', async () => {
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return showMsg('msg', 'A csatlakozáshoz jelentkezz be.')
    const groupId = btn.dataset.groupId
    if (!groupId) return
    const member = btn.dataset.member === 'true'
    if (member) {
      const { error } = await client.from('group_members').delete().eq('group_id', groupId).eq('user_id', userId)
      if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
    } else {
      const { error } = await client.from('group_members').insert({ group_id: groupId, user_id: userId })
      if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
    }
    window.location.reload()
  })
}

/** Edit-profile form: prefills from the signed-in user, saves to profiles.
 *  Profilkép és borítókép fájlból tölthető fel (compressMedia + post-media
 *  bucket, saját mappa); a rejtett mezők a jelenlegi URL-eket tartják. */
export function initProfileEdit(): void {
  const form = el<HTMLFormElement>('profile-form')
  if (!form) return
  const showPreview = (imgId: string, url: string | null): void => {
    const img = el<HTMLImageElement>(imgId)
    if (!img) return
    if (url) {
      img.src = url
      img.classList.remove('hidden')
    } else {
      img.classList.add('hidden')
    }
  }
  const wireFilePreview = (fileId: string, imgId: string): void => {
    el<HTMLInputElement>(fileId)?.addEventListener('change', (event) => {
      const file = (event.target as HTMLInputElement).files?.[0]
      if (file) showPreview(imgId, URL.createObjectURL(file))
    })
  }
  wireFilePreview('profile-avatar-file', 'profile-avatar-preview')
  wireFilePreview('profile-cover-file', 'profile-cover-preview')
  const load = async (): Promise<void> => {
    const client = await requireClient()
    if (!client) return
    const { data } = await client.auth.getUser()
    if (!data.user) {
      showMsg('msg', 'Előbb jelentkezz be a /auth oldalon.')
      return
    }
    const { data: profile } = await client.from('profiles').select('*').eq('id', data.user.id).single()
    if (profile) {
      const set = (id: string, value: string | null): void => {
        const input = el<HTMLInputElement | HTMLTextAreaElement>(id)
        if (input) input.value = value ?? ''
      }
      set('profile-username', profile.username)
      set('profile-display-name', profile.display_name)
      set('profile-bio', profile.bio)
      set('profile-avatar', profile.avatar_url)
      set('profile-cover', profile.cover_url ?? null)
      showPreview('profile-avatar-preview', profile.avatar_url)
      showPreview('profile-cover-preview', profile.cover_url ?? null)
    }
    form.dataset.userId = data.user.id
  }
  void load()
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = await requireClient()
    if (!client) return
    const userId = form.dataset.userId || (await currentUserId(client))
    if (!userId) return showMsg('msg', 'Előbb jelentkezz be.')
    const username = (el<HTMLInputElement>('profile-username')?.value ?? '').trim()
    const display_name = (el<HTMLInputElement>('profile-display-name')?.value ?? '').trim() || null
    const bio = (el<HTMLTextAreaElement>('profile-bio')?.value ?? '').trim() || null
    // A név kötelező itt is: e-mail cím nem lehet név, üres név nem menthető.
    if ((display_name ?? '').includes('@') || username.includes('@')) {
      return showMsg('msg', 'E-mail címet nem használhatsz névként. Adj meg egy saját nevet.')
    }
    if (!display_name || display_name.length < 2 || display_name.toLowerCase() === 'vybe tag') {
      return showMsg('msg', 'Adj meg egy megjelenő nevet (legalább 2 karakter, saját név).')
    }
    if (!USERNAME_RE.test(username) || /^vybe_[0-9a-f]{8}$/i.test(username)) {
      return showMsg('msg', 'A felhasználónév 3–30 karakter legyen: betű (ékezettel is), szám, szóköz, aláhúzás, pont vagy kötőjel lehet benne, és saját nevet válassz. Pontosan úgy jelenik meg, ahogy beírod.')
    }
    if (await usernameTaken(client, username, userId)) {
      return showMsg('msg', `A(z) ${username} felhasználónév már foglalt. Válassz másikat.`)
    }
    let avatar_url = (el<HTMLInputElement>('profile-avatar')?.value ?? '').trim() || null
    let cover_url = (el<HTMLInputElement>('profile-cover')?.value ?? '').trim() || null
    const uploadPhoto = async (fileId: string, label: string): Promise<string | null> => {
      const file = el<HTMLInputElement>(fileId)?.files?.[0] ?? null
      if (!file) return null
      if (!file.type.startsWith('image/')) throw new Error(`${label}: csak képfájlt tudsz feltölteni.`)
      if (file.size > 50 * 1024 * 1024) throw new Error(`${label}: a kép túl nagy, legfeljebb 50 MB lehet.`)
      const uploadFile = await compressMedia(file, (text) => showMsg('msg', text, true))
      showMsg('msg', `${label} feltöltése…`, true)
      const ext = (uploadFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${userId}/${fileId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      const { error: uploadError } = await client.storage
        .from('post-media')
        .upload(path, uploadFile, { contentType: uploadFile.type, cacheControl: '604800' })
      if (uploadError) throw new Error(`${label} feltöltése nem sikerült: ${uploadError.message}`)
      return client.storage.from('post-media').getPublicUrl(path).data.publicUrl
    }
    try {
      avatar_url = (await uploadPhoto('profile-avatar-file', 'Profilkép')) ?? avatar_url
      cover_url = (await uploadPhoto('profile-cover-file', 'Borítókép')) ?? cover_url
    } catch (err) {
      return showMsg('msg', err instanceof Error ? err.message : 'A kép feltöltése nem sikerült.')
    }
    showMsg('msg', 'Mentés…', true)
    let { error } = await client
      .from('profiles')
      .upsert({ id: userId, username, display_name, bio, avatar_url, cover_url }, { onConflict: 'id' })
    if (error && /cover_url/.test(error.message)) {
      // A cover_url migráció még nem futott le: mentés borítókép nélkül.
      ;({ error } = await client
        .from('profiles')
        .upsert({ id: userId, username, display_name, bio, avatar_url }, { onConflict: 'id' }))
    }
    if (error) return showMsg('msg', `Mentés nem sikerült: ${error.message} (Lehet, hogy ez a felhasználónév már foglalt.)`)
    window.location.href = `/profile/${encodeURIComponent(username)}`
  })
}

/** Account deletion page (/fiok-torlese): delete all own data, or send a deletion request. */
export function initAccountDeletion(): void {
  const form = el<HTMLFormElement>('delete-request-form')
  const deleteBtn = el<HTMLButtonElement>('btn-delete-account')
  const loggedIn = el<HTMLElement>('delete-logged-in')
  const loggedOut = el<HTMLElement>('delete-logged-out')

  // Show the instant-delete block only when signed in.
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const { data } = await client.auth.getUser()
    const emailInput = el<HTMLInputElement>('delete-request-email')
    if (data.user) {
      loggedIn?.classList.remove('hidden')
      loggedOut?.classList.add('hidden')
      if (emailInput && !emailInput.value) emailInput.value = data.user.email ?? ''
    } else {
      loggedIn?.classList.add('hidden')
      loggedOut?.classList.remove('hidden')
    }
  })()

  // Two-step confirm, then delete everything owned by the user and sign out.
  // Child rows first, profile last (its foreign keys cascade the rest anyway).
  deleteBtn?.addEventListener('click', async () => {
    if (deleteBtn.dataset.armed !== 'true') {
      deleteBtn.dataset.armed = 'true'
      deleteBtn.textContent = 'Biztosan törlöd? Kattints újra a megerősítéshez!'
      return
    }
    const client = getSupabase()
    if (!client) return showMsg('delete-msg', 'A Supabase nincs beállítva, a törlés most nem elérhető.')
    const userId = await currentUserId(client)
    if (!userId) return showMsg('delete-msg', 'Előbb jelentkezz be a /auth oldalon.')
    deleteBtn.disabled = true
    showMsg('delete-msg', 'Törlöm az adataidat…', true)
    const fail = (label: string, message: string): void => {
      showMsg('delete-msg', `Nem sikerült törölni (${label}): ${message}`)
      deleteBtn.disabled = false
      deleteBtn.dataset.armed = ''
      deleteBtn.textContent = 'Fiókom és minden adatom törlése'
    }
    await client.from('post_saves').delete().eq('user_id', userId)
    try { localStorage.removeItem(SAVED_LOCAL_KEY) } catch { /* helyi mentések nélkül is törölhető */ }
    const e1 = (await client.from('post_likes').delete().eq('user_id', userId)).error
    if (e1) return fail('lájkok', e1.message)
    const e2 = (await client.from('follows').delete().eq('follower_id', userId)).error
    if (e2) return fail('követések', e2.message)
    const e3 = (await client.from('group_members').delete().eq('user_id', userId)).error
    if (e3) return fail('csoporttagságok', e3.message)
    const e4 = (await client.from('posts').delete().eq('author_id', userId)).error
    if (e4) return fail('bejegyzések', e4.message)
    const e5 = (await client.from('groups').delete().eq('owner_id', userId)).error
    if (e5) return fail('csoportok', e5.message)
    const e6 = (await client.from('profiles').delete().eq('id', userId)).error
    if (e6) return fail('profil', e6.message)
    await client.auth.signOut()
    showMsg('delete-msg', 'A fiókod adatait töröltük. Átirányítunk a belépés oldalra…', true)
    window.setTimeout(() => { window.location.href = '/auth' }, 2500)
  })

  // Deletion request form: works signed in and signed out alike.
  form?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = getSupabase()
    if (!client) return showMsg('request-msg', 'A Supabase nincs beállítva, a kérelem most nem menthető. Írj a kecskemetic63@gmail.com címre.')
    const email = (el<HTMLInputElement>('delete-request-email')?.value ?? '').trim()
    const reason = (el<HTMLTextAreaElement>('delete-request-reason')?.value ?? '').trim() || null
    if (!email || !email.includes('@')) return showMsg('request-msg', 'Adj meg egy érvényes e-mail-címet.')
    const { data } = await client.auth.getUser()
    const { error } = await client.from('account_deletion_requests').insert({
      user_id: data.user?.id ?? null,
      email,
      reason,
    })
    if (error) return showMsg('request-msg', 'A kérelem mentése most nem sikerült. Írj a kecskemetic63@gmail.com címre, és töröljük a fiókodat.')
    showMsg('request-msg', 'Köszönjük! A törlési kérelmedet megkaptuk, hamarosan töröljük a fiókodat.', true)
    form.reset()
  })
}

/** Bejelentő oldal (/bejelentes): szabálysértő bejegyzés vagy
 * felhasználó bejelentése a reports táblába. */
export function initReportForm(): void {
  const form = el<HTMLFormElement>('report-form')
  const loggedIn = el<HTMLElement>('report-logged-in')
  const loggedOut = el<HTMLElement>('report-logged-out')
  const postInput = el<HTMLInputElement>('report-post-id')
  const postNote = el<HTMLElement>('report-post-note')
  if (!form) return

  // Ha a bejegyzéskártya „Jelentés” gombjáról jöttünk, a post id a
  // query stringben van (?post=<id>); ezt küldjük a bejelentéssel.
  const postId = new URLSearchParams(window.location.search).get('post')
  if (postId && postInput) postInput.value = postId
  if (postId && postNote) {
    postNote.classList.remove('hidden')
    postNote.textContent = `A bejelentés egy bejegyzésre vonatkozik (azonosító: ${postId.slice(0, 8)}…).`
  }

  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const { data } = await client.auth.getUser()
    if (data.user) {
      loggedIn?.classList.remove('hidden')
      loggedOut?.classList.add('hidden')
      form.dataset.userId = data.user.id
    } else {
      loggedIn?.classList.add('hidden')
      loggedOut?.classList.remove('hidden')
    }
  })()

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = getSupabase()
    if (!client) return showMsg('report-msg', 'A Supabase nincs beállítva, a bejelentés most nem menthető.')
    const userId = form.dataset.userId || (await currentUserId(client))
    if (!userId) return showMsg('report-msg', 'A bejelentéshez jelentkezz be a /auth oldalon.')
    const reason = (el<HTMLSelectElement>('report-reason')?.value ?? '').trim()
    const details = (el<HTMLTextAreaElement>('report-details')?.value ?? '').trim() || null
    const post = postInput?.value || null
    if (!reason) return showMsg('report-msg', 'Válassz okot a bejelentéshez.')
    const { error } = await client.from('reports').insert({
      post_id: post,
      reported_user_id: null,
      reporter_id: userId,
      reason,
      details,
    })
    if (error) return showMsg('report-msg', `A bejelentés nem sikerült: ${error.message}`)
    showMsg('report-msg', 'Köszönjük! A bejelentésedet megkaptuk, kivizsgáljuk.', true)
    form.reset()
    if (postInput && post) postInput.value = post
  })
}

/** Közösség oldal: követés gombok a taglistán (.follow-btn, data-profile-id).
 *  Betöltéskor jelöli, kit követ már a felhasználó; a saját gombot elrejti. */
export function initFollowButtons(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>('.follow-btn')
  if (buttons.length === 0) return
  const setState = (btn: HTMLButtonElement, following: boolean): void => {
    btn.dataset.following = following ? 'true' : 'false'
    btn.textContent = following ? 'Követed ✓' : 'Követés'
    btn.className = following
      ? 'follow-btn vybe-btn-ghost shrink-0'
      : 'follow-btn tesla-btn shrink-0'
  }
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return
    buttons.forEach((btn) => {
      if (btn.dataset.profileId === userId) btn.classList.add('hidden')
    })
    const { data } = await client.from('follows').select('following_id').eq('follower_id', userId)
    const followed = new Set((data ?? []).map((r) => r.following_id))
    buttons.forEach((btn) => {
      if (btn.dataset.profileId && followed.has(btn.dataset.profileId)) setState(btn, true)
    })
  })()
  buttons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const client = await requireClient()
      if (!client) return
      const userId = await currentUserId(client)
      if (!userId) return showMsg('msg', 'A követéshez jelentkezz be a /auth oldalon.')
      const targetId = btn.dataset.profileId
      if (!targetId || targetId === userId) return
      const following = btn.dataset.following === 'true'
      if (following) {
        const { error } = await client.from('follows').delete().eq('follower_id', userId).eq('following_id', targetId)
        if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
        setState(btn, false)
      } else {
        const { error } = await client.from('follows').insert({ follower_id: userId, following_id: targetId })
        if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
        setState(btn, true)
        void notify(client, userId, targetId, 'follow')
      }
    })
  })
}

/** Tokenek oldal: a bejelentkezett felhasználó saját pontjai a ranglistáról
 *  (a sorok data-profile-id és data-points attribútumot hordoznak). */
export function initOwnPoints(): void {
  const box = el<HTMLElement>('own-points')
  if (!box) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      box.innerHTML = 'Jelentkezz be a <a href="/auth" class="font-bold text-purple-300 underline">belépés oldalon</a>, hogy lásd a saját pontjaidat.'
      return
    }
    const row = document.querySelector<HTMLElement>(`[data-points-row="${userId}"]`)
    const points = row?.dataset.points ?? '0'
    const rank = row?.dataset.rank ?? '–'
    if (row) row.classList.add('border-fuchsia-400', 'bg-purple-900/70')
    box.innerHTML = `A te pontjaid: <strong class="text-2xl text-fuchsia-300">${points} pont</strong> <span class="text-purple-300/70">(helyezésed: ${rank}.)</span>`
  })()
}

type MemberProfile = {
  id: string
  username: string
  display_name: string | null
  avatar_url: string | null
  cover_url: string | null
}

/** Közösség oldal teteje: kiemelt „Követőim” rész névkeresővel.
 *  A kölcsönös követőknél jelzi, hogy párbajozhatnak egymással. */
export function initMyFollowers(): void {
  const box = el<HTMLElement>('my-followers')
  if (!box) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      box.innerHTML =
        '<p class="text-purple-300/70">Jelentkezz be a <a href="/auth" class="font-bold text-purple-300 underline">belépés oldalon</a>, hogy lásd a követőidet.</p>'
      return
    }

    const [followersRes, followingRes] = await Promise.all([
      client.from('follows').select('follower_id').eq('following_id', userId),
      client.from('follows').select('following_id').eq('follower_id', userId),
    ])
    const followerIds = (followersRes.data ?? []).map((r) => r.follower_id)
    const followingIds = new Set((followingRes.data ?? []).map((r) => r.following_id))

    let followers: MemberProfile[] = []
    if (followerIds.length > 0) {
      const { data } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .in('id', followerIds)
      followers = (data ?? []) as MemberProfile[]
      followers.sort((a, b) =>
        (publicDisplayName(a.display_name, a.username)).localeCompare(publicDisplayName(b.display_name, b.username), 'hu'),
      )
    }

    const normalize = (s: string): string =>
      s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

    const render = (query: string): void => {
      const q = normalize(query.trim())
      const visible = followers.filter(
        (f) =>
          !q ||
          normalize(publicDisplayName(f.display_name, f.username)).includes(q) ||
          normalize(publicUsername(f.username, f.display_name)).includes(q),
      )
      const rows = visible
        .map((f) => {
          const mutual = followingIds.has(f.id)
          const cover = f.cover_url
            ? `<a href="/profile/${encodeURIComponent(f.username)}" class="mb-2 block"><img src="${escapeHtml(f.cover_url)}" alt="" class="h-auto max-h-48 w-full rounded-xl border border-purple-500/40 bg-purple-950/60 object-contain" loading="lazy" /></a>`
            : ''
          const avatarOverlap = f.cover_url ? ' shadow-[0_0_12px_rgba(217,70,239,0.6)]' : ''
          const avatar = f.avatar_url
            ? `<img src="${escapeHtml(f.avatar_url)}" alt="" class="h-12 w-12 shrink-0 rounded-full border-2 border-purple-950 object-cover${avatarOverlap}" loading="lazy" />`
            : `<span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-purple-950 bg-purple-950/60 text-xl${avatarOverlap}" aria-hidden="true">⚡</span>`
          return `<div class="rounded-2xl border border-purple-500/30 bg-purple-950/50 p-3">
            ${cover}
            <div class="flex items-center gap-3">
              ${avatar}
              <div class="min-w-0 flex-1">
                <a href="/profile/${encodeURIComponent(f.username)}" title="${escapeHtml(publicDisplayName(f.display_name, f.username))}" class="block truncate font-bold text-purple-100 hover:underline">${escapeHtml(publicDisplayName(f.display_name, f.username))}</a>
                
                ${mutual ? '<p class="truncate text-sm text-fuchsia-300">⚔️ Kölcsönös követők – párbajozhattok!</p>' : ''}
              </div>
            </div>
            <div class="mt-3 flex gap-2">
              <button type="button" class="follow-back-btn ${mutual ? 'vybe-btn-ghost' : 'tesla-btn'} flex-1 whitespace-nowrap text-sm" data-profile-id="${f.id}" data-following="${mutual ? 'true' : 'false'}">${mutual ? 'Követed ✓' : 'Visszakövetés'}</button>
              ${mutual ? `<button type="button" class="battle-invite-btn flex-1 whitespace-nowrap rounded-full bg-gradient-to-r from-fuchsia-600 to-purple-600 px-4 py-2 text-sm font-bold text-white shadow-[0_0_12px_rgba(217,70,239,0.45)] transition hover:from-fuchsia-500 hover:to-purple-500 active:scale-[0.99] disabled:opacity-60" data-profile-id="${f.id}" data-name="${escapeHtml(publicDisplayName(f.display_name, f.username))}">⚔️ Meghívom párbajra</button>` : ''}
            </div>
          </div>`
        })
        .join('')
      const listEl = el<HTMLElement>('my-followers-list')
      if (listEl) {
        listEl.innerHTML =
          followers.length === 0
            ? '<p class="text-purple-300/70">Még nincs követőd. Hívd meg az ismerőseidet a VYBE-ra!</p>'
            : visible.length === 0
              ? '<p class="text-purple-300/70">Nincs ilyen nevű követőd.</p>'
              : rows
      }
      listEl?.querySelectorAll<HTMLButtonElement>('.battle-invite-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.disabled = true
          btn.textContent = '⚔️ Indul a párbaj…'
          void startBattleInvite(btn.dataset.profileId ?? '', btn.dataset.name ?? '')
        })
      })
      listEl?.querySelectorAll<HTMLButtonElement>('.follow-back-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetId = btn.dataset.profileId
          if (!targetId) return
          if (btn.dataset.following === 'true') {
            const { error } = await client
              .from('follows')
              .delete()
              .eq('follower_id', userId)
              .eq('following_id', targetId)
            if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
            followingIds.delete(targetId)
          } else {
            const { error } = await client
              .from('follows')
              .insert({ follower_id: userId, following_id: targetId })
            if (error) return showMsg('msg', `Nem sikerült: ${error.message}`)
            followingIds.add(targetId)
            void notify(client, userId, targetId, 'follow')
          }
          render(el<HTMLInputElement>('follower-search')?.value ?? '')
        })
      })
    }

    box.innerHTML = `
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-2xl font-black text-fuchsia-300">⭐ Követőim (${followers.length})</h2>
      </div>
      <input id="follower-search" type="search" placeholder="🔍 Keresés név alapján…" class="mb-4 w-full rounded-full border border-purple-500/50 bg-purple-950/60 px-4 py-2 text-purple-100 placeholder:text-purple-300/50" />
      <div id="my-followers-list" class="flex flex-col gap-3"></div>`
    render('')
    el<HTMLInputElement>('follower-search')?.addEventListener('input', (event) => {
      render((event.target as HTMLInputElement).value)
    })
  })()
}

type Story = {
  id: string
  user_id: string
  media_url: string
  media_type: 'image' | 'video'
  caption: string | null
  created_at: string
}

/** Hírfolyam teteje: történetek (24 óráig látható kép/videó) körökben,
 *  teljes képernyős nézővel és feltöltéssel. */
export function initStories(): void {
  const row = el<HTMLElement>('stories-row')
  if (!row) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)

    const { data: storyRows } = await client
      .from('stories')
      .select('id, user_id, media_url, media_type, caption, created_at')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: true })
    const stories = (storyRows ?? []) as unknown as Story[]

    const userIds = [...new Set(stories.map((s) => s.user_id))]
    const profiles = new Map<string, MemberProfile>()
    if (userIds.length > 0) {
      const { data } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .in('id', userIds)
      for (const p of (data ?? []) as MemberProfile[]) profiles.set(p.id, p)
    }
    if (userId && !profiles.has(userId)) {
      const { data } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .eq('id', userId)
        .single()
      if (data) profiles.set(userId, data as MemberProfile)
    }

    const byUser = new Map<string, Story[]>()
    for (const s of stories) {
      const list = byUser.get(s.user_id) ?? []
      list.push(s)
      byUser.set(s.user_id, list)
    }
    const orderedUsers = [...byUser.keys()].sort((a, b) =>
      a === userId ? -1 : b === userId ? 1 : 0,
    )

    const seenKey = 'vybe-seen-stories'
    const seen = new Set<string>(JSON.parse(localStorage.getItem(seenKey) ?? '[]') as string[])

    const circle = (uid: string, label: string, ring: boolean, plus: boolean): string => {
      const p = profiles.get(uid)
      const latest = (byUser.get(uid) ?? []).slice(-1)[0]
      const avatar = latest
        ? latest.media_type === 'video'
          ? `<video src="${escapeHtml(latest.media_url)}#t=0.5" class="h-16 w-16 rounded-full object-cover" muted playsinline preload="metadata"></video>`
          : `<img src="${escapeHtml(latest.media_url)}" alt="" class="h-16 w-16 rounded-full object-cover" />`
        : p?.avatar_url
          ? `<img src="${escapeHtml(p.avatar_url)}" alt="" class="h-16 w-16 rounded-full object-cover" />`
          : '<span class="flex h-16 w-16 items-center justify-center rounded-full bg-purple-950/80 text-2xl">⚡</span>'
      return `<button type="button" class="story-circle flex w-20 shrink-0 flex-col items-center gap-1" data-user-id="${uid}">
        <span class="relative rounded-full p-[3px] ${ring ? 'bg-gradient-to-tr from-fuchsia-500 via-purple-500 to-amber-400' : 'bg-purple-800/60'}">
          ${avatar}
          ${plus ? '<span class="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-fuchsia-600 text-lg font-black text-white">+</span>' : ''}
        </span>
        <span class="w-full truncate text-center text-xs text-purple-200">${escapeHtml(label)}</span>
      </button>`
    }

    let html = ''
    if (userId) {
      const mine = byUser.get(userId) ?? []
      html += circle(userId, mine.length ? 'Történeted' : 'Új történet', mine.length > 0, true)
    }
    for (const uid of orderedUsers) {
      if (uid === userId) continue
      const p = profiles.get(uid)
      const unseen = (byUser.get(uid) ?? []).some((s) => !seen.has(s.id))
      html += circle(uid, publicDisplayName(p?.display_name, p?.username, 'Tag'), unseen, false)
    }
    if (!userId && orderedUsers.length === 0) {
      html = '<p class="text-sm text-purple-300/70">Még nincs történet. Jelentkezz be, és oszd meg az elsőt!</p>'
    } else if (userId && orderedUsers.length === 0) {
      html += '<p class="self-center text-sm text-purple-300/70">Még nincs történet – a + gombbal tehetsz fel egyet, 24 óráig látszik.</p>'
    }
    row.innerHTML = html

    // Feltöltés
    const fileInput = el<HTMLInputElement>('story-file')
    const addStory = async (): Promise<void> => {
      if (!userId) return showMsg('story-msg', 'A történethez előbb jelentkezz be a Belépés oldalon.')
      fileInput?.click()
    }
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0]
      fileInput.value = ''
      if (!file || !userId) return
      const extLower = (file.name.split('.').pop() || '').toLowerCase()
      const mediaType = file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp'].includes(extLower)
        ? 'image'
        : file.type.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', '3gp'].includes(extLower)
          ? 'video'
          : null
      if (!mediaType) return showMsg('story-msg', 'Történetbe csak kép vagy videó tehető.')
      if (file.size > 50 * 1024 * 1024) return showMsg('story-msg', 'A fájl túl nagy: legfeljebb 50 MB lehet.')
      const caption = el<HTMLInputElement>('story-caption')?.value.trim() || null
      const sizeMb = Math.round(file.size / 1024 / 1024)
      showMsg(
        'story-msg',
        sizeMb >= 5
          ? `Feltöltöm a történetet… (${sizeMb} MB – nagy videónál ez eltarthat egy ideig, és lassabban is töltődik be nézéskor.)`
          : 'Feltöltöm a történetet…',
        true,
      )
      await ensureProfile(client, userId, (await client.auth.getUser()).data.user?.email)
      const uploadFile = await compressMedia(file, (text) => showMsg('story-msg', text, true))
      showMsg('story-msg', 'Feltöltöm a történetet…', true)
      const ext = (uploadFile.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
      const path = `${userId}/story-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      const { error: uploadError } = await client.storage
        .from('post-media')
        .upload(path, uploadFile, { contentType: uploadFile.type, cacheControl: '86400' })
      if (uploadError) return showMsg('story-msg', `A feltöltés nem sikerült: ${uploadError.message}`)
      const mediaUrl = client.storage.from('post-media').getPublicUrl(path).data.publicUrl
      const { error } = await client.from('stories').insert({
        user_id: userId,
        media_url: mediaUrl,
        media_type: mediaType,
        caption,
      })
      if (error) return showMsg('story-msg', `A történet közzététele nem sikerült: ${error.message}`)
      await notifyNewStory(client, userId)
      window.location.reload()
    })

    // Néző
    const viewer = el<HTMLElement>('story-viewer')
    let timer: number | undefined
    const closeViewer = (): void => {
      window.clearTimeout(timer)
      viewer?.classList.add('hidden')
      if (viewer) viewer.innerHTML = ''
    }
    const openViewer = (uid: string): void => {
      const list = byUser.get(uid) ?? []
      if (!viewer || list.length === 0) return
      let index = 0
      const p = profiles.get(uid)
      const show = (): void => {
        window.clearTimeout(timer)
        const story = list[index]
        seen.add(story.id)
        localStorage.setItem(seenKey, JSON.stringify([...seen].slice(-200)))
        const bars = list
          .map(
            (_, i) =>
              `<span class="h-1 flex-1 rounded-full ${i <= index ? 'bg-white' : 'bg-white/30'}"></span>`,
          )
          .join('')
        const media =
          story.media_type === 'video'
            ? `<video src="${escapeHtml(story.media_url)}" class="max-h-[78vh] w-full object-contain" autoplay playsinline controls preload="auto"></video>`
            : `<img src="${escapeHtml(story.media_url)}" alt="" class="max-h-[78vh] w-full object-contain" />`
        viewer.innerHTML = `
          <div class="mx-auto flex h-full w-full max-w-md flex-col justify-center p-3">
            <div class="mb-2 flex gap-1">${bars}</div>
            <div class="mb-2 flex items-center justify-between">
              <p class="font-bold text-white">${escapeHtml(publicDisplayName(p?.display_name, p?.username, 'Tag'))}</p>
              <button type="button" id="story-close" class="rounded-full bg-white/15 px-3 py-1 font-bold text-white">✕</button>
            </div>
            <div id="story-media" class="relative overflow-hidden rounded-2xl bg-black">
              ${media}
              ${story.media_type === 'video' ? '<div id="story-loading" class="pointer-events-none absolute inset-x-0 top-3 mx-auto w-fit rounded-full bg-black/70 px-3 py-1 text-sm font-bold text-white">⏳ Betöltés…</div>' : ''}
              <button type="button" id="story-prev" class="absolute inset-y-0 left-0 w-1/3" aria-label="Előző"></button>
              <button type="button" id="story-next" class="absolute inset-y-0 right-0 w-1/3" aria-label="Következő"></button>
            </div>
            ${story.caption ? `<p class="mt-3 text-center text-lg font-bold text-white">${escapeHtml(story.caption)}</p>` : ''}
            ${uid === userId ? '<button type="button" id="story-delete" class="mx-auto mt-3 rounded-full border border-red-400/70 px-4 py-1 text-sm font-bold text-red-300">Történet törlése</button>' : ''}
          </div>`
        viewer.classList.remove('hidden')
        const next = (): void => {
          if (index < list.length - 1) {
            index += 1
            show()
          } else {
            closeViewer()
            initStories()
          }
        }
        const prev = (): void => {
          if (index > 0) {
            index -= 1
            show()
          }
        }
        el<HTMLElement>('story-close')?.addEventListener('click', () => {
          closeViewer()
          initStories()
        })
        el<HTMLElement>('story-next')?.addEventListener('click', next)
        el<HTMLElement>('story-prev')?.addEventListener('click', prev)
        el<HTMLElement>('story-delete')?.addEventListener('click', async () => {
          if (!window.confirm('Biztosan törlöd ezt a történetet?')) return
          const { error } = await client.from('stories').delete().eq('id', story.id)
          if (error) return showMsg('story-msg', `A törlés nem sikerült: ${error.message}`)
          window.location.reload()
        })
        // Következő történetet előre betöltjük, de csak miután az aktuális
        // már elindult – különben a két letöltés egymást lassítja.
        // Adatspórolásnál / nagyon lassú hálózaton kihagyjuk.
        let preloaded: HTMLVideoElement | HTMLImageElement | undefined
        const preloadUpcoming = (): void => {
          const upcoming = list[index + 1]
          if (!upcoming || preloaded) return
          const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
          if (conn?.saveData || conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return
          if (upcoming.media_type === 'video') {
            const pre = document.createElement('video')
            pre.preload = 'auto'
            pre.muted = true
            pre.src = upcoming.media_url
            preloaded = pre
          } else {
            const img = new Image()
            img.src = upcoming.media_url
            preloaded = img
          }
        }
        if (story.media_type === 'video') {
          const video = viewer.querySelector('video')
          const loading = el<HTMLElement>('story-loading')
          video?.addEventListener('ended', next)
          video?.addEventListener('waiting', () => loading?.classList.remove('hidden'))
          video?.addEventListener('canplay', () => {
            loading?.classList.add('hidden')
            preloadUpcoming()
          })
          video?.addEventListener('progress', () => {
            if (!video || !loading || !video.duration || video.buffered.length === 0) return
            const pct = Math.min(100, Math.round((video.buffered.end(video.buffered.length - 1) / video.duration) * 100))
            if (pct < 100) loading.textContent = `⏳ Betöltés… ${pct}%`
          })
          if (video) {
            video.play().catch(() => {
              video.muted = true
              void video.play().catch(() => undefined)
            })
          }
          timer = window.setTimeout(next, 60000)
        } else {
          window.setTimeout(preloadUpcoming, 1000)
          timer = window.setTimeout(next, 5000)
        }
      }
      show()
    }

    row.querySelectorAll<HTMLButtonElement>('.story-circle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.userId
        if (!uid) return
        if (uid === userId && (byUser.get(uid) ?? []).length === 0) {
          void addStory()
        } else if (uid === userId) {
          // Saját kör: nézés, a + jelre kattintva új történet is feltehető a nézőből nem –
          // egyszerűen: ha van története, nézze; újat a külön gombbal tehet fel.
          openViewer(uid)
        } else {
          openViewer(uid)
        }
      })
    })
    el<HTMLElement>('story-add-btn')?.addEventListener('click', () => void addStory())
  })()
}

/** Kép tömörítése feltöltés előtt: max 1280px, JPEG. GIF-et nem bántunk. */
async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file)
    const maxDim = 1280
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 400 * 1024) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.82),
    )
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

/** Videó tömörítése feltöltés előtt (max 720p, ~2,5 Mbps), ha a telefon
 *  böngészője támogatja. Valós időben fut, ezért csak 60 mp-ig próbáljuk.
 *  Bármilyen hiba esetén az eredeti fájl megy fel. */
async function compressVideo(
  file: File,
  onProgress: (text: string) => void,
): Promise<File> {
  if (!file.type.startsWith('video/') || file.size < 8 * 1024 * 1024) return file
  if (typeof MediaRecorder === 'undefined') return file
  const mime = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  )
  if (!mime) return file
  try {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    video.playsInline = true
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error('metadata'))
    })
    if (!Number.isFinite(video.duration) || video.duration > 60) {
      URL.revokeObjectURL(url)
      return file
    }
    const scale = Math.min(1, 720 / Math.min(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round((video.videoWidth * scale) / 2) * 2
    canvas.height = Math.round((video.videoHeight * scale) / 2) * 2
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      URL.revokeObjectURL(url)
      return file
    }
    const canvasStream = canvas.captureStream(30)
    const sourceStream = (
      video as HTMLVideoElement & { captureStream?: () => MediaStream }
    ).captureStream?.()
    sourceStream?.getAudioTracks().forEach((track) => canvasStream.addTrack(track))
    const recorder = new MediaRecorder(canvasStream, {
      mimeType: mime,
      videoBitsPerSecond: 2_500_000,
      audioBitsPerSecond: 128_000,
    })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })
    onProgress('Tömörítem a videót, hogy gyorsabban töltődjön…')
    recorder.start(1000)
    video.muted = false
    video.volume = 0
    await video.play()
    const draw = (): void => {
      if (video.ended || video.paused) return
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      requestAnimationFrame(draw)
    }
    draw()
    await new Promise<void>((resolve) => {
      video.onended = () => resolve()
      window.setTimeout(resolve, (video.duration + 5) * 1000)
    })
    recorder.stop()
    await stopped
    URL.revokeObjectURL(url)
    const blob = new Blob(chunks, { type: mime.split(';')[0] })
    if (blob.size === 0 || blob.size >= file.size) return file
    const ext = mime.includes('mp4') ? 'mp4' : 'webm'
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.' + ext, {
      type: mime.split(';')[0],
    })
  } catch {
    return file
  }
}

/** Feltöltés előtti tömörítés képnél és videónál. */
export async function compressMedia(
  file: File,
  onProgress: (text: string) => void,
): Promise<File> {
  if (file.type.startsWith('image/')) {
    onProgress('Tömörítem a képet…')
    return compressImage(file)
  }
  if (file.type.startsWith('video/')) return compressVideo(file, onProgress)
  return file
}

/** Videók oldal: TikTok-stílusú függőleges videófolyam.
 *  A látható videó magától indul (némán), koppintásra hang ki/be. */
export function initVideoFeed(): void {
  const feed = el<HTMLElement>('video-feed')
  if (!feed) return
  const videos = feed.querySelectorAll<HTMLVideoElement>('video.feed-video')
  if (videos.length === 0) return
  let soundOn = false
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          video.muted = !soundOn
          void video.play().catch(() => {
            video.muted = true
            void video.play().catch(() => undefined)
          })
        } else {
          video.pause()
        }
      }
    },
    { root: feed, threshold: [0.6] },
  )
  videos.forEach((video) => {
    observer.observe(video)
    video.addEventListener('click', () => {
      soundOn = !soundOn
      videos.forEach((v) => {
        v.muted = !soundOn
      })
      const badge = video.parentElement?.querySelector('.sound-badge')
      if (badge) badge.textContent = soundOn ? '🔊' : '🔇'
      if (video.paused) void video.play().catch(() => undefined)
    })
  })
}

export type NotificationType =
  | 'follow'
  | 'like'
  | 'live'
  | 'comment'
  | 'message'
  | 'post'
  | 'story'
  | 'group_post'
  | 'battle'

/** Push értesítés egy címzett telefonjára (a szerver küldi, ha be van állítva). */
async function pushTo(client: SupabaseClient, recipientId: string, type: NotificationType): Promise<void> {
  try {
    const { data } = await client.auth.getSession()
    if (!data.session) return
    await fetch('/api/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ recipientId, type }),
    })
  } catch {}
}

/** Értesítés küldése egy felhasználónak (követés/kedvelés/komment/üzenet). */
export async function notify(
  client: SupabaseClient,
  actorId: string,
  userId: string,
  type: NotificationType,
  postId: string | null = null,
): Promise<void> {
  if (actorId === userId) return
  await client.from('notifications').insert({
    user_id: userId,
    actor_id: actorId,
    type,
    post_id: postId,
  })
  await pushTo(client, userId, type)
}

/**
 * Értesítés sok címzettnek egyszerre (követők, csoporttagok).
 * Saját magának senki nem kap, címzettenként egy értesítés megy.
 */
async function notifyMany(
  client: SupabaseClient,
  actorId: string,
  recipientIds: string[],
  type: NotificationType,
  postId: string | null = null,
): Promise<void> {
  const recipients = [...new Set(recipientIds)].filter((id) => id && id !== actorId)
  if (recipients.length === 0) return
  await client.from('notifications').insert(
    recipients.map((user_id) => ({ user_id, actor_id: actorId, type, post_id: postId })),
  )
  await Promise.all(recipients.map((id) => pushTo(client, id, type)))
}

async function followerIds(client: SupabaseClient, userId: string): Promise<string[]> {
  const { data } = await client.from('follows').select('follower_id').eq('following_id', userId)
  return (data ?? []).map((r) => r.follower_id)
}

/** Élő adás / párbaj indításakor minden követő értesítést kap (appban + push). */
export async function notifyFollowersLive(
  type: 'live' | 'battle' = 'live',
  extraRecipientIds: string[] = [],
): Promise<void> {
  const client = getSupabase()
  if (!client) return
  const userId = await currentUserId(client)
  if (!userId) return
  const recipients = [...(await followerIds(client, userId)), ...extraRecipientIds]
  await notifyMany(client, userId, recipients, type)
}

/**
 * Ütemezett élő indításakor: a saját, hamarosan esedékes meghirdetett
 * adások emlékeztető-feliratkozóit visszaadja (és megjelöli értesítettnek),
 * hogy a követőkkel együtt, egy értesítésben kapjanak jelzést.
 * Migráció nélkül üres listát ad, nem dob hibát.
 */
export async function claimScheduledReminders(): Promise<string[]> {
  const client = getSupabase()
  if (!client) return []
  const userId = await currentUserId(client)
  if (!userId) return []
  try {
    const soon = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()
    const { data: lives, error } = await client
      .from('scheduled_lives')
      .select('id')
      .eq('host_id', userId)
      .is('notified_at', null)
      .lte('starts_at', soon)
    if (error || !lives || lives.length === 0) return []
    const liveIds = lives.map((l) => l.id)
    const { data: reminders } = await client
      .from('scheduled_live_reminders')
      .select('user_id')
      .in('scheduled_live_id', liveIds)
    await client
      .from('scheduled_lives')
      .update({ notified_at: new Date().toISOString() })
      .in('id', liveIds)
    return (reminders ?? []).map((r) => r.user_id)
  } catch {
    return []
  }
}

/**
 * Ütemezett élő az Élő oldalon: meghirdetés időponttal, „Emlékeztess”
 * feliratkozás, saját adás indítása/törlése. A táblákat a
 * 20251231001000_scheduled_lives.sql migráció hozza létre; amíg az nem
 * futott le, érthető üzenet jelenik meg hiba helyett.
 */
export function initScheduledLives(onStart: (kind: 'live' | 'battle', title: string) => void): void {
  const list = el<HTMLElement>('schedule-list')
  const form = el<HTMLFormElement>('schedule-form')
  if (!list || !form) return
  const msg = (text: string, ok = false): void => showMsg('schedule-msg', text, ok)

  const load = async (): Promise<void> => {
    const client = getSupabase()
    if (!client) {
      list.innerHTML = '<p class="text-purple-300/70">Az ütemezett élő még nincs beállítva.</p>'
      return
    }
    const userId = await currentUserId(client)
    const { data: lives, error } = await client
      .from('scheduled_lives')
      .select('id, host_id, title, kind, starts_at, notified_at')
      .gte('starts_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
      .order('starts_at', { ascending: true })
      .limit(30)
    if (error) {
      list.innerHTML =
        '<p class="text-purple-300/70">📅 Az ütemezett élő beállítása még hátravan az adatbázisban – szólj Atlasnak, és lefuttatja a migrációt.</p>'
      return
    }
    if (!lives || lives.length === 0) {
      list.innerHTML =
        '<p class="text-purple-300/70">Még nincs meghirdetett élő adás. Hirdesd meg te az elsőt fent! 📅</p>'
      return
    }
    const hostIds = [...new Set(lives.map((l) => l.host_id))]
    const { data: hosts } = await client
      .from('profiles')
      .select('id, username, display_name, avatar_url')
      .in('id', hostIds)
    const hostMap = new Map((hosts ?? []).map((h) => [h.id, h]))
    let myReminders = new Set<string>()
    if (userId) {
      const { data: reminders } = await client
        .from('scheduled_live_reminders')
        .select('scheduled_live_id')
        .eq('user_id', userId)
      myReminders = new Set((reminders ?? []).map((r) => r.scheduled_live_id))
    }
    list.innerHTML = ''
    for (const live of lives) {
      const host = hostMap.get(live.host_id)
      const hostName = publicDisplayName(host?.display_name, host?.username)
      const when = new Date(live.starts_at)
      const whenText = when.toLocaleString('hu-HU', {
        month: 'long',
        day: 'numeric',
        weekday: 'long',
        hour: '2-digit',
        minute: '2-digit',
      })
      const mine = userId === live.host_id
      const reminded = myReminders.has(live.id)
      const card = document.createElement('div')
      card.className =
        'flex w-full max-w-full min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/40 bg-purple-950/50 p-3'
      card.innerHTML = `
        <div class="min-w-0 flex-1 basis-52">
          <p class="truncate font-bold text-purple-50">${live.kind === 'battle' ? '⚔️' : '📡'} ${escapeHtml(live.title)}</p>
          <p class="text-sm text-purple-300/80">${escapeHtml(hostName)} · 📅 ${escapeHtml(whenText)}</p>
        </div>
        <div class="flex flex-wrap gap-2"></div>`
      const actions = card.querySelector('div:last-child') as HTMLElement
      if (mine) {
        const startBtn = document.createElement('button')
        startBtn.type = 'button'
        startBtn.className =
          'rounded-full bg-gradient-to-r from-fuchsia-600 to-rose-500 px-4 py-2 text-sm font-black text-white hover:scale-105'
        startBtn.textContent = live.kind === 'battle' ? '⚔️ Párbaj indítása most' : '📡 Indítás most'
        startBtn.onclick = () => onStart(live.kind === 'battle' ? 'battle' : 'live', live.title)
        const delBtn = document.createElement('button')
        delBtn.type = 'button'
        delBtn.className =
          'rounded-full border border-red-400/70 px-4 py-2 text-sm font-bold text-red-300 hover:bg-red-600/20'
        delBtn.textContent = 'Törlés'
        delBtn.onclick = async () => {
          await client.from('scheduled_lives').delete().eq('id', live.id)
          void load()
        }
        actions.append(startBtn, delBtn)
      } else {
        const remindBtn = document.createElement('button')
        remindBtn.type = 'button'
        remindBtn.className = reminded
          ? 'rounded-full bg-sky-600 px-4 py-2 text-sm font-black text-white'
          : 'rounded-full border border-sky-400/70 px-4 py-2 text-sm font-bold text-sky-200 hover:bg-sky-600/30'
        remindBtn.textContent = reminded ? '🔔 Emlékeztető bekapcsolva' : '🔔 Emlékeztess'
        remindBtn.onclick = async () => {
          if (!userId) {
            msg('Az emlékeztetőhöz jelentkezz be a belépés oldalon.')
            return
          }
          if (reminded) {
            await client
              .from('scheduled_live_reminders')
              .delete()
              .eq('scheduled_live_id', live.id)
              .eq('user_id', userId)
          } else {
            const { error: insertError } = await client
              .from('scheduled_live_reminders')
              .insert({ scheduled_live_id: live.id, user_id: userId })
            if (insertError) {
              msg('Az emlékeztető beállítása nem sikerült, próbáld újra!')
              return
            }
            msg('🔔 Rendben! Értesítést kapsz, amint elindul az adás.', true)
          }
          void load()
        }
        actions.appendChild(remindBtn)
      }
      list.appendChild(card)
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const client = getSupabase()
    if (!client) return msg('Az ütemezett élő még nincs beállítva.')
    const userId = await currentUserId(client)
    if (!userId) return msg('A meghirdetéshez jelentkezz be a belépés oldalon.')
    const title = (el<HTMLInputElement>('schedule-title')?.value ?? '').trim().slice(0, 80)
    const whenValue = el<HTMLInputElement>('schedule-when')?.value ?? ''
    const kind = el<HTMLSelectElement>('schedule-kind')?.value === 'battle' ? 'battle' : 'live'
    if (!title) return msg('Adj címet a meghirdetett adásnak!')
    const startsAt = new Date(whenValue)
    if (!whenValue || Number.isNaN(startsAt.getTime())) return msg('Válassz időpontot az adáshoz!')
    if (startsAt.getTime() < Date.now() - 5 * 60 * 1000)
      return msg('Az időpont már elmúlt – válassz jövőbeli időpontot!')
    const { error } = await client.from('scheduled_lives').insert({
      host_id: userId,
      title,
      kind,
      starts_at: startsAt.toISOString(),
    })
    if (error) {
      return msg(
        'A meghirdetés nem sikerült – lehet, hogy az adatbázis-beállítás (migráció) még hátravan. Szólj Atlasnak!',
      )
    }
    msg('📅 Meghirdetve! Aki emlékeztetőt kér, értesítést kap induláskor.', true)
    form.reset()
    void load()
  })

  void load()
}

/** Kölcsönös követők-e egymásnak a bejelentkezett felhasználó és a tag? */
export async function isMutualFollower(targetId: string): Promise<boolean> {
  const client = getSupabase()
  if (!client) return false
  const userId = await currentUserId(client)
  if (!userId || userId === targetId) return false
  const { data } = await client
    .from('follows')
    .select('follower_id, following_id')
    .or(
      `and(follower_id.eq.${userId},following_id.eq.${targetId}),` +
        `and(follower_id.eq.${targetId},following_id.eq.${userId})`,
    )
  const rows = data ?? []
  return (
    rows.some((r) => r.follower_id === userId && r.following_id === targetId) &&
    rows.some((r) => r.follower_id === targetId && r.following_id === userId)
  )
}

/**
 * Egy koppintás = párbajmeghívó. Az Élő oldalra visz, ahol a párbajszoba
 * automatikusan elindul, és a meghívott értesítést + push-t kap
 * (a meglévő 'battle' értesítéstípussal, migráció nélkül).
 * Csak kölcsönös követők hívhatják meg egymást.
 */
export async function startBattleInvite(targetId: string, targetName: string): Promise<void> {
  if (!(await isMutualFollower(targetId))) {
    showMsg(
      'msg',
      'Párbajra csak kölcsönös követőt hívhatsz meg: kövessétek be egymást előbb (Közösség menü vagy a profilja).',
    )
    return
  }
  const params = new URLSearchParams({ inviteId: targetId, inviteName: targetName })
  window.location.href = `/elo?${params.toString()}`
}

/** Párbajmeghívó értesítés + push egyetlen tagnak (a szoba indulása után). */
export async function notifyBattleInvite(targetId: string): Promise<void> {
  const client = getSupabase()
  if (!client) return
  const userId = await currentUserId(client)
  if (!userId) return
  await notify(client, userId, targetId, 'battle')
}

/**
 * Élő oldal: meghívható tagok listája (kölcsönös követők), kereséssel.
 * Minden tagnál egy „⚔️ Meghívom párbajra” gomb: egy koppintással indul
 * a párbaj és kimegy a meghívó.
 */
export function initBattleInviteList(): void {
  const box = el<HTMLElement>('battle-invite-list')
  if (!box) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      box.innerHTML =
        '<p class="text-purple-300/70">Jelentkezz be a <a href="/auth" class="font-bold text-purple-300 underline">belépés oldalon</a>, hogy meghívhass valakit párbajra.</p>'
      return
    }
    const [followersRes, followingRes] = await Promise.all([
      client.from('follows').select('follower_id').eq('following_id', userId),
      client.from('follows').select('following_id').eq('follower_id', userId),
    ])
    const followingIds = new Set((followingRes.data ?? []).map((r) => r.following_id))
    const mutualIds = (followersRes.data ?? [])
      .map((r) => r.follower_id)
      .filter((id) => followingIds.has(id))
    let members: MemberProfile[] = []
    if (mutualIds.length > 0) {
      const { data } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .in('id', mutualIds)
      members = ((data ?? []) as MemberProfile[]).sort((a, b) =>
        (publicDisplayName(a.display_name, a.username)).localeCompare(publicDisplayName(b.display_name, b.username), 'hu'),
      )
    }
    if (members.length === 0) {
      box.innerHTML =
        '<p class="text-purple-300/70">Még nincs kölcsönös követőd, akit meghívhatnál. Párbajozni csak kölcsönös követők tudnak: kövessetek be egymást a <a href="/kozosseg" class="font-bold text-fuchsia-300 underline">Közösség</a> menüben, utána itt egy koppintással meghívhatod.</p>'
      return
    }
    const normalize = (t: string): string =>
      t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const render = (query: string): void => {
      const q = normalize(query.trim())
      const visible = members.filter(
        (m) =>
          !q ||
          normalize(publicDisplayName(m.display_name, m.username)).includes(q) ||
          normalize(publicUsername(m.username, m.display_name)).includes(q),
      )
      box.innerHTML =
        visible.length === 0
          ? '<p class="text-purple-300/70">Nincs ilyen nevű meghívható tag.</p>'
          : visible
              .map((m) => {
                const name = publicDisplayName(m.display_name, m.username)
                const avatar = m.avatar_url
                  ? `<img src="${escapeHtml(m.avatar_url)}" alt="" class="h-12 w-12 shrink-0 rounded-full border-2 border-purple-950 object-cover" loading="lazy" />`
                  : '<span class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-purple-950 bg-purple-950/60 text-xl" aria-hidden="true">⚡</span>'
                return `<div class="rounded-2xl border border-fuchsia-500/30 bg-purple-950/50 p-3">
                  <div class="flex items-center gap-3">
                    ${avatar}
                    <div class="min-w-0 flex-1">
                      <a href="/profile/${encodeURIComponent(m.username)}" title="${escapeHtml(name)}" class="block truncate font-bold text-purple-100 hover:underline">${escapeHtml(name)}</a>
                      
                    </div>
                  </div>
                  <button type="button" class="battle-invite-btn mt-3 w-full rounded-full bg-gradient-to-r from-fuchsia-600 to-purple-600 px-4 py-2 text-sm font-bold text-white shadow-[0_0_12px_rgba(217,70,239,0.45)] transition hover:from-fuchsia-500 hover:to-purple-500 active:scale-[0.99] disabled:opacity-60" data-profile-id="${m.id}" data-name="${escapeHtml(name)}">⚔️ Meghívom párbajra</button>
                </div>`
              })
              .join('')
      box.querySelectorAll<HTMLButtonElement>('.battle-invite-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.disabled = true
          btn.textContent = '⚔️ Indul a párbaj…'
          void startBattleInvite(btn.dataset.profileId ?? '', btn.dataset.name ?? '')
        })
      })
    }
    render('')
    el<HTMLInputElement>('battle-invite-search')?.addEventListener('input', (event) => {
      render((event.target as HTMLInputElement).value)
    })
  })()
}

/**
 * Új bejegyzés: a követők értesítést kapnak; csoportbejegyzésnél a csoport
 * tagjai is (aki mindkettő, csak egyet kap).
 */
export async function notifyNewPost(
  client: SupabaseClient,
  authorId: string,
  postId: string | null,
  groupId: string | null,
): Promise<void> {
  const recipients = await followerIds(client, authorId)
  if (groupId) {
    const { data } = await client.from('group_members').select('user_id').eq('group_id', groupId)
    recipients.push(...(data ?? []).map((r) => r.user_id))
  }
  await notifyMany(client, authorId, recipients, groupId ? 'group_post' : 'post', postId)
}

/** Új történet: a követők értesítést kapnak. */
export async function notifyNewStory(client: SupabaseClient, authorId: string): Promise<void> {
  await notifyMany(client, authorId, await followerIds(client, authorId), 'story')
}

/** Fejléc + alsó menü: olvasatlan értesítések száma a 🔔 jelvényen. */
export function initNotificationBadge(): void {
  const badges = document.querySelectorAll<HTMLElement>('.notif-badge')
  if (badges.length === 0) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return
    const { count } = await client
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('read_at', null)
    if (count && count > 0) {
      badges.forEach((badge) => {
        badge.textContent = count > 99 ? '99+' : String(count)
        badge.classList.remove('hidden')
      })
    }
  })()
}

/** Értesítések oldal: lista + olvasottnak jelölés. */
export function initNotifications(): void {
  const list = el<HTMLElement>('notifications-list')
  if (!list) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      list.innerHTML =
        '<p class="text-purple-300/70">Jelentkezz be a <a href="/auth" class="font-bold text-purple-300 underline">belépés oldalon</a> az értesítéseidhez.</p>'
      return
    }
    const { data } = await client
      .from('notifications')
      .select('id, actor_id, type, post_id, created_at, read_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50)
    const rows = data ?? []
    if (rows.length === 0) {
      list.innerHTML =
        '<p class="text-purple-300/70">Még nincs értesítésed. Amikor valaki bekövet, kedveli a bejegyzésed, posztol, történetet tesz közzé vagy élőt indít, itt fogod látni.</p>'
      return
    }
    const actorIds = [...new Set(rows.map((r) => r.actor_id))]
    const { data: actorRows } = await client
      .from('profiles')
      .select('id, username, display_name, avatar_url, cover_url')
      .in('id', actorIds)
    const actors = new Map<string, MemberProfile>()
    for (const a of (actorRows ?? []) as MemberProfile[]) actors.set(a.id, a)
    const textFor = (type: string): string =>
      type === 'follow'
        ? 'bekövetett téged 👥'
        : type === 'like'
          ? 'kedvelte a bejegyzésedet ❤️'
          : type === 'comment'
            ? 'kommentelt a bejegyzésedhez 💬'
            : type === 'message'
              ? 'üzenetet küldött neked ✉️'
              : type === 'post'
                ? 'új bejegyzést tett közzé 📝'
                : type === 'group_post'
                  ? 'új bejegyzést tett közzé egy csoportodban 👥'
                  : type === 'story'
                    ? 'új történetet tett közzé ⭕'
                    : type === 'battle'
                      ? 'párbajra hívott ⚔️ Koppints, és csatlakozz!'
                      : 'élő adást indított 📡'
    const linkFor = (type: string, username: string): string =>
      type === 'battle'
        ? `/elo?host=${encodeURIComponent(username)}&mode=join`
        : type === 'live'
          ? '/elo'
        : type === 'message'
          ? `/uzenetek?user=${encodeURIComponent(username)}`
          : type === 'like' || type === 'comment' || type === 'post' || type === 'story'
            ? '/feed'
            : type === 'group_post'
              ? '/groups'
              : `/profile/${encodeURIComponent(username)}`
    list.innerHTML = rows
      .map((r) => {
        const actor = actors.get(r.actor_id)
        const name = publicDisplayName(actor?.display_name, actor?.username, 'Egy tag')
        const username = actor?.username ?? ''
        const when = new Date(r.created_at).toLocaleString('hu-HU', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
        const avatar = actor?.avatar_url
          ? `<img src="${escapeHtml(actor.avatar_url)}" alt="" class="h-11 w-11 shrink-0 rounded-full object-cover" />`
          : '<span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-purple-950/80 text-lg">⚡</span>'
        return `<a href="${linkFor(r.type, username)}" class="flex items-center gap-3 rounded-xl border ${r.read_at ? 'border-purple-500/30' : 'border-fuchsia-400/70 bg-purple-900/50'} p-3 hover:bg-purple-900/60">
          ${avatar}
          <span class="min-w-0 flex-1 text-purple-100"><strong>${escapeHtml(name)}</strong> ${textFor(r.type)}<span class="block text-xs text-purple-300/60">${when}</span></span>
          ${r.read_at ? '' : '<span class="h-2.5 w-2.5 shrink-0 rounded-full bg-fuchsia-400"></span>'}
        </a>`
      })
      .join('')
    await client
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('read_at', null)
  })()
}

/** Kommentek a bejegyzések alatt: számláló, lenyitható lista, írás, törlés. */
export function initComments(): void {
  const toggles = document.querySelectorAll<HTMLButtonElement>('.comment-toggle')
  if (toggles.length === 0) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    const postIds = [...new Set([...toggles].map((t) => t.dataset.postId).filter(Boolean))] as string[]

    const refreshCounts = async (): Promise<void> => {
      const { data } = await client.from('comments').select('post_id').in('post_id', postIds)
      const counts = new Map<string, number>()
      for (const row of data ?? []) counts.set(row.post_id, (counts.get(row.post_id) ?? 0) + 1)
      toggles.forEach((toggle) => {
        const countEl = toggle.querySelector('.comment-count')
        if (countEl && toggle.dataset.postId) {
          countEl.textContent = String(counts.get(toggle.dataset.postId) ?? 0)
        }
      })
    }
    await refreshCounts()

    const renderList = async (box: HTMLElement, postId: string): Promise<void> => {
      const listEl = box.querySelector<HTMLElement>('.comment-list')
      if (!listEl) return
      listEl.innerHTML = '<p class="text-sm text-purple-300/70">Betöltés…</p>'
      const { data } = await client
        .from('comments')
        .select('id, author_id, content, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: true })
      const rows = data ?? []
      if (rows.length === 0) {
        listEl.innerHTML = '<p class="text-sm text-purple-300/70">Még nincs komment. Írd meg az elsőt!</p>'
        return
      }
      const authorIds = [...new Set(rows.map((r) => r.author_id))]
      const { data: authorRows } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .in('id', authorIds)
      const authors = new Map<string, MemberProfile>()
      for (const a of (authorRows ?? []) as MemberProfile[]) authors.set(a.id, a)
      listEl.innerHTML = rows
        .map((r) => {
          const author = authors.get(r.author_id)
          const name = publicDisplayName(author?.display_name, author?.username, 'Tag')
          const when = new Date(r.created_at).toLocaleString('hu-HU', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
          const avatar = author?.avatar_url
            ? `<img src="${escapeHtml(author.avatar_url)}" alt="" class="h-8 w-8 shrink-0 rounded-full object-cover" />`
            : '<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-purple-950/80 text-sm">⚡</span>'
          return `<div class="flex items-start gap-2">
            ${avatar}
            <div class="min-w-0 flex-1 rounded-xl bg-purple-950/60 px-3 py-2">
              <p class="text-sm"><strong class="text-purple-200">${escapeHtml(name)}</strong> <span class="text-xs text-purple-300/50">${when}</span></p>
              <p class="break-words text-sm text-purple-100">${escapeHtml(r.content)}</p>
            </div>
            ${r.author_id === userId ? `<button type="button" class="comment-delete shrink-0 text-sm text-red-300" data-comment-id="${r.id}" aria-label="Komment törlése">🗑</button>` : ''}
          </div>`
        })
        .join('')
      listEl.querySelectorAll<HTMLButtonElement>('.comment-delete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!window.confirm('Biztosan törlöd a kommentedet?')) return
          const { error } = await client.from('comments').delete().eq('id', btn.dataset.commentId ?? '')
          if (error) return showMsg('like-msg', `A törlés nem sikerült: ${error.message}`)
          await renderList(box, postId)
          await refreshCounts()
        })
      })
    }

    toggles.forEach((toggle) => {
      toggle.addEventListener('click', () => {
        const postId = toggle.dataset.postId
        const article = toggle.closest('article, section')
        const box = article?.querySelector<HTMLElement>('.comment-box')
        if (!postId || !box) return
        const opening = box.classList.contains('hidden')
        box.classList.toggle('hidden')
        if (opening) void renderList(box, postId)
      })
    })

    document.querySelectorAll<HTMLFormElement>('.comment-form').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault()
        const postId = form.dataset.postId
        const input = form.querySelector<HTMLInputElement>('.comment-input')
        const content = input?.value.trim() ?? ''
        if (!postId || !content) return
        if (!userId) return showMsg('like-msg', 'A kommenteléshez jelentkezz be.')
        await ensureProfile(client, userId, (await client.auth.getUser()).data.user?.email)
        const { error } = await client
          .from('comments')
          .insert({ post_id: postId, author_id: userId, content })
        if (error) return showMsg('like-msg', `A komment nem sikerült: ${error.message}`)
        if (input) input.value = ''
        const box = form.closest<HTMLElement>('.comment-box')
        if (box) await renderList(box, postId)
        await refreshCounts()
        const authorId = form.dataset.authorId
        if (authorId) void notify(client, userId, authorId, 'comment', postId)
      })
    })
  })()
}

/** Saját poszt szerkesztése és törlése minden posztkártyán.
 *  A gombok csak a bejelentkezett felhasználó saját posztjain jelennek meg;
 *  az RLS (posts_update_own / posts_delete_own) szerveroldalon is csak a
 *  szerzőnek engedi. Eseménydelegálás + MutationObserver, így a kereső
 *  kliensoldalon renderelt kártyáin is működik. */
let postActionsInitialized = false

export function initPostActions(): void {
  if (postActionsInitialized) return
  postActionsInitialized = true
  const client = getSupabase()
  if (!client) return

  const btnClass =
    'rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm'

  const cardMsg = (card: HTMLElement, text: string, ok = false): void => {
    let msg = card.querySelector<HTMLElement>('.post-action-msg')
    if (!msg) {
      msg = document.createElement('p')
      msg.className = 'post-action-msg mt-2 text-sm'
      card.appendChild(msg)
    }
    msg.textContent = text
    msg.style.color = ok ? '#4ade80' : '#f87171'
  }

  const closeEditor = (card: HTMLElement): void => {
    card.querySelector('.post-editor')?.remove()
    card.querySelector<HTMLElement>('.post-content')?.classList.remove('hidden')
    card.querySelector<HTMLElement>('.post-price')?.classList.remove('hidden')
  }

  const openEditor = (card: HTMLElement): void => {
    if (card.querySelector('.post-editor')) return
    const contentEl = card.querySelector<HTMLElement>('.post-content')
    if (!contentEl) return
    const priceEl = card.querySelector<HTMLElement>('.post-price')
    const hasPrice = (card.dataset.price ?? '') !== ''
    const editor = document.createElement('div')
    editor.className = 'post-editor mt-1'
    editor.innerHTML = `
      <textarea class="post-edit-text w-full rounded-xl border border-purple-500/50 bg-purple-950/60 px-3 py-2 text-purple-100" rows="4" maxlength="2000" aria-label="Bejegyzés szövege"></textarea>
      ${hasPrice ? '<label class="mt-2 flex items-center gap-2 text-sm text-purple-200">💰 Ár (Ft): <input type="number" min="0" step="1" class="post-edit-price w-32 rounded-full border border-purple-500/50 bg-purple-950/60 px-3 py-1 text-purple-100" aria-label="Ár forintban" /></label>' : ''}
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" class="post-edit-save rounded-full bg-purple-600 px-4 py-1 text-sm font-bold text-white hover:bg-purple-500">Mentés</button>
        <button type="button" class="post-edit-cancel ${btnClass} hover:border-fuchsia-400">Mégse</button>
      </div>`
    const textarea = editor.querySelector<HTMLTextAreaElement>('.post-edit-text')
    if (textarea) textarea.value = contentEl.textContent ?? ''
    const priceInput = editor.querySelector<HTMLInputElement>('.post-edit-price')
    if (priceInput) priceInput.value = card.dataset.price ?? ''
    contentEl.classList.add('hidden')
    priceEl?.classList.add('hidden')
    contentEl.after(editor)
    textarea?.focus()
  }

  const saveEditor = async (card: HTMLElement): Promise<void> => {
    const postId = card.dataset.postId
    const textarea = card.querySelector<HTMLTextAreaElement>('.post-edit-text')
    const contentEl = card.querySelector<HTMLElement>('.post-content')
    if (!postId || !textarea || !contentEl) return
    const content = textarea.value.trim()
    if (content.length < 1) return cardMsg(card, 'A bejegyzés szövege nem lehet üres.')
    if (content.length > 2000) return cardMsg(card, 'A bejegyzés legfeljebb 2000 karakter lehet.')
    const priceInput = card.querySelector<HTMLInputElement>('.post-edit-price')
    let price: number | null = null
    if (priceInput) {
      const raw = priceInput.value.trim()
      if (raw !== '') {
        price = Number(raw)
        if (!Number.isInteger(price) || price < 0) {
          return cardMsg(card, 'Az ár csak nemnegatív egész szám lehet.')
        }
      }
    }
    const userId = await currentUserId(client)
    if (!userId) return cardMsg(card, 'A szerkesztéshez jelentkezz be.')
    const oldContent = contentEl.textContent ?? ''
    const update: { content: string; price?: number | null } = { content }
    if (priceInput) update.price = price
    const { error } = await client
      .from('posts')
      .update(update)
      .eq('id', postId)
      .eq('author_id', userId)
    if (error) return cardMsg(card, `A mentés nem sikerült: ${error.message}`)
    // Ha a szövegben lévő megosztott link (YouTube/TikTok/Suno) változott,
    // a beágyazott lejátszó csak újratöltéssel frissül helyesen.
    const embedKey = (text: string): string =>
      [extractYouTubeId(text), extractTikTokId(text), extractSunoId(text)].join('|')
    if (embedKey(oldContent) !== embedKey(content)) {
      window.location.reload()
      return
    }
    contentEl.textContent = content
    if (priceInput) {
      card.dataset.price = price == null ? '' : String(price)
      let priceEl = card.querySelector<HTMLElement>('.post-price')
      if (price == null) {
        priceEl?.remove()
      } else {
        if (!priceEl) {
          priceEl = document.createElement('p')
          priceEl.className =
            'post-price mb-2 inline-block rounded-full bg-fuchsia-600 px-3 py-1 font-black text-white'
          contentEl.before(priceEl)
        }
        priceEl.textContent = `💰 ${price.toLocaleString('hu-HU')} Ft`
      }
    }
    closeEditor(card)
    cardMsg(card, 'Bejegyzés mentve. ✅', true)
  }

  const deletePost = async (card: HTMLElement): Promise<void> => {
    const postId = card.dataset.postId
    if (!postId) return
    if (!window.confirm('Biztosan törlöd ezt a bejegyzést?')) return
    const userId = await currentUserId(client)
    if (!userId) return cardMsg(card, 'A törléshez jelentkezz be.')
    // A like-ok és kommentek on delete cascade-del együtt törlődnek.
    const { error } = await client
      .from('posts')
      .delete()
      .eq('id', postId)
      .eq('author_id', userId)
    if (error) return cardMsg(card, `A törlés nem sikerült: ${error.message}`)
    card.remove()
  }

  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement
    const editBtn = target.closest<HTMLElement>('.post-edit-btn')
    const deleteBtn = target.closest<HTMLElement>('.post-delete-btn')
    const saveBtn = target.closest<HTMLElement>('.post-edit-save')
    const cancelBtn = target.closest<HTMLElement>('.post-edit-cancel')
    const btn = editBtn ?? deleteBtn ?? saveBtn ?? cancelBtn
    const card = btn?.closest<HTMLElement>('article[data-post]')
    if (!btn || !card) return
    if (editBtn) openEditor(card)
    else if (deleteBtn) void deletePost(card)
    else if (saveBtn) void saveEditor(card)
    else if (cancelBtn) closeEditor(card)
  })

  void (async (): Promise<void> => {
    const userId = await currentUserId(client)
    if (!userId) return
    const addButtons = (): void => {
      document
        .querySelectorAll<HTMLElement>('article[data-post][data-post-id]')
        .forEach((card) => {
          if (card.dataset.authorId !== userId) return
          if (card.dataset.postActions === 'true') return
          const footer = card.querySelector('footer')
          if (!footer) return
          card.dataset.postActions = 'true'
          const editBtn = document.createElement('button')
          editBtn.type = 'button'
          editBtn.className = `post-edit-btn ${btnClass} hover:border-fuchsia-400`
          editBtn.textContent = '✏️ Szerkesztés'
          const deleteBtn = document.createElement('button')
          deleteBtn.type = 'button'
          deleteBtn.className = `post-delete-btn ${btnClass} text-red-300 hover:border-red-400`
          deleteBtn.textContent = '🗑️ Törlés'
          footer.append(editBtn, deleteBtn)
        })
    }
    addButtons()
    // A kereső kliensoldalon rendereli a kártyákat – az újakra is kerüljön gomb.
    let scanQueued = false
    const observer = new MutationObserver(() => {
      if (scanQueued) return
      scanQueued = true
      window.setTimeout(() => {
        scanQueued = false
        addButtons()
      }, 150)
    })
    observer.observe(document.body, { childList: true, subtree: true })
  })()
}

/** Párbaj eredményének mentése a bajnoksághoz (a házigazda rögzíti). */
export async function recordBattleResult(
  opponentUsername: string,
  hostScore: number,
  opponentScore: number,
): Promise<void> {
  const client = getSupabase()
  if (!client) return
  const userId = await currentUserId(client)
  if (!userId) return
  const { data: opponent } = await client
    .from('profiles')
    .select('id')
    .eq('username', opponentUsername)
    .single()
  if (!opponent || opponent.id === userId) return
  const winnerId = hostScore === opponentScore ? null : hostScore > opponentScore ? userId : opponent.id
  await client.from('battles').insert({
    host_id: userId,
    opponent_id: opponent.id,
    host_score: hostScore,
    opponent_score: opponentScore,
    winner_id: winnerId,
  })
}

/** Üzenetek oldal: beszélgetéslista + privát csevegés kölcsönös követőkkel. */
export function initMessages(): void {
  const app = el<HTMLElement>('messages-app')
  if (!app) return
  void (async (): Promise<void> => {
    const client = getSupabase()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) {
      app.innerHTML =
        '<p class="text-purple-300/70">Jelentkezz be a <a href="/auth" class="font-bold text-purple-300 underline">belépés oldalon</a> az üzeneteidhez.</p>'
      return
    }

    // Kölcsönös követők
    const [followersRes, followingRes] = await Promise.all([
      client.from('follows').select('follower_id').eq('following_id', userId),
      client.from('follows').select('following_id').eq('follower_id', userId),
    ])
    const followerIds = new Set((followersRes.data ?? []).map((r) => r.follower_id))
    const mutualIds = (followingRes.data ?? [])
      .map((r) => r.following_id)
      .filter((id) => followerIds.has(id))

    const params = new URLSearchParams(window.location.search)
    const openUsername = params.get('user')

    const loadProfiles = async (ids: string[]): Promise<Map<string, MemberProfile>> => {
      const map = new Map<string, MemberProfile>()
      if (ids.length === 0) return map
      const { data } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .in('id', ids)
      for (const p of (data ?? []) as MemberProfile[]) map.set(p.id, p)
      return map
    }

    const openChat = async (partner: MemberProfile): Promise<void> => {
      app.innerHTML = `
        <div class="mb-3 flex items-center gap-3">
          <a href="/uzenetek" class="rounded-full border border-purple-500/60 px-3 py-1 text-sm font-bold text-purple-200">← Vissza</a>
          <a href="/profile/${encodeURIComponent(partner.username)}" class="font-black text-purple-100 hover:underline">${escapeHtml(publicDisplayName(partner.display_name, partner.username))}</a>
        </div>
        <div id="chat-messages" class="mb-3 flex h-[52dvh] flex-col gap-2 overflow-y-auto rounded-2xl border border-purple-500/40 bg-purple-950/40 p-3"></div>
        <form id="chat-form" class="flex gap-2">
          <input id="chat-input" type="text" maxlength="1000" placeholder="Írj üzenetet…" class="min-w-0 flex-1 rounded-full border border-purple-500/50 bg-purple-950/60 px-4 py-2 text-purple-100 placeholder:text-purple-300/50" />
          <button type="submit" class="shrink-0 rounded-full bg-purple-600 px-4 py-2 font-bold text-white hover:bg-purple-500">Küldés</button>
        </form>
        <p id="chat-msg" class="mt-2 hidden text-sm"></p>`
      const box = el<HTMLElement>('chat-messages')
      let lastCount = -1
      const render = async (): Promise<void> => {
        const { data } = await client
          .from('messages')
          .select('id, sender_id, content, created_at')
          .or(
            `and(sender_id.eq.${userId},recipient_id.eq.${partner.id}),and(sender_id.eq.${partner.id},recipient_id.eq.${userId})`,
          )
          .order('created_at', { ascending: true })
          .limit(200)
        const rows = data ?? []
        if (!box || rows.length === lastCount) return
        lastCount = rows.length
        box.innerHTML =
          rows.length === 0
            ? '<p class="text-center text-sm text-purple-300/70">Még nincs üzenet. Köszönj neki! 👋</p>'
            : rows
                .map((m) => {
                  const mine = m.sender_id === userId
                  const when = new Date(m.created_at).toLocaleString('hu-HU', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                  return `<div class="flex ${mine ? 'justify-end' : 'justify-start'}">
                    <div class="max-w-[80%] rounded-2xl px-3 py-2 ${mine ? 'bg-purple-600 text-white' : 'bg-purple-900/80 text-purple-100'}">
                      <p class="break-words text-sm">${escapeHtml(m.content)}</p>
                      <p class="mt-0.5 text-right text-[11px] opacity-60">${when}</p>
                    </div>
                  </div>`
                })
                .join('')
        box.scrollTop = box.scrollHeight
        await client
          .from('messages')
          .update({ read_at: new Date().toISOString() })
          .eq('recipient_id', userId)
          .eq('sender_id', partner.id)
          .is('read_at', null)
      }
      await render()
      const poll = window.setInterval(() => void render(), 5000)
      window.addEventListener('beforeunload', () => window.clearInterval(poll))
      el<HTMLFormElement>('chat-form')?.addEventListener('submit', async (event) => {
        event.preventDefault()
        const input = el<HTMLInputElement>('chat-input')
        const content = input?.value.trim() ?? ''
        if (!content) return
        const { error } = await client
          .from('messages')
          .insert({ sender_id: userId, recipient_id: partner.id, content })
        if (error) {
          return showMsg(
            'chat-msg',
            'Az üzenet nem ment el. Csak kölcsönös követők csetelhetnek egymással.',
          )
        }
        if (input) input.value = ''
        lastCount = -1
        await render()
        void notify(client, userId, partner.id, 'message')
      })
    }

    if (openUsername) {
      const { data: partner } = await client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url')
        .eq('username', openUsername)
        .single()
      if (partner && mutualIds.includes(partner.id)) {
        await openChat(partner as MemberProfile)
        return
      }
      app.innerHTML = `<p class="mb-4 text-purple-300/70">Vele még nem tudsz csetelni: privát üzenetet csak kölcsönös követők küldhetnek egymásnak. Kövesd be a <a href="/kozosseg" class="font-bold text-purple-300 underline">Közösség</a> oldalon, és kérd meg, hogy kövessen vissza.</p>`
    }

    if (mutualIds.length === 0) {
      app.innerHTML +=
        '<p class="text-purple-300/70">Még nincs kölcsönös követőd, akivel csetelhetnél. A <a href="/kozosseg" class="font-bold text-purple-300 underline">Közösség</a> oldalon követhetitek be egymást.</p>'
      return
    }
    const profiles = await loadProfiles(mutualIds)
    const { data: unreadRows } = await client
      .from('messages')
      .select('sender_id')
      .eq('recipient_id', userId)
      .is('read_at', null)
    const unread = new Map<string, number>()
    for (const r of unreadRows ?? []) unread.set(r.sender_id, (unread.get(r.sender_id) ?? 0) + 1)
    app.innerHTML +=
      '<div class="flex flex-col gap-2">' +
      mutualIds
        .map((id) => {
          const p = profiles.get(id)
          if (!p) return ''
          const count = unread.get(id) ?? 0
          const avatar = p.avatar_url
            ? `<img src="${escapeHtml(p.avatar_url)}" alt="" class="h-11 w-11 shrink-0 rounded-full object-cover" />`
            : '<span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-purple-950/80 text-lg">⚡</span>'
          return `<a href="/uzenetek?user=${encodeURIComponent(p.username)}" class="flex items-center gap-3 rounded-xl border ${count > 0 ? 'border-fuchsia-400/70 bg-purple-900/50' : 'border-purple-500/40 bg-purple-950/60'} p-3 hover:border-fuchsia-400">
            ${avatar}
            <span class="min-w-0 flex-1 font-bold text-purple-100">${escapeHtml(publicDisplayName(p.display_name, p.username))}</span>
            ${count > 0 ? `<span class="rounded-full bg-fuchsia-600 px-2 py-0.5 text-xs font-black text-white">${count} új</span>` : '<span class="text-purple-300/60">💬</span>'}
          </a>`
        })
        .join('') +
      '</div>'
  })()
}

/** Push értesítések az Android appban: engedély, token mentése, koppintás-kezelés. */
export function initPushNotifications(): void {
  void (async (): Promise<void> => {
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      if (!cap?.isNativePlatform?.()) return
      const { PushNotifications } = await import('@capacitor/push-notifications')
      const perm = await PushNotifications.requestPermissions()
      if (perm.receive !== 'granted') return
      await PushNotifications.register()
      PushNotifications.addListener('registration', async (token) => {
        const client = getSupabase()
        if (!client) return
        const userId = await currentUserId(client)
        if (!userId) return
        await client
          .from('device_tokens')
          .upsert(
            { user_id: userId, token: token.value, platform: 'android', updated_at: new Date().toISOString() },
            { onConflict: 'token' },
          )
      })
      PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const url = (action.notification.data as { url?: string } | undefined)?.url
        if (url && url.startsWith('/')) window.location.href = url
      })
    } catch {
      // Böngészőben vagy engedély nélkül csendben kihagyjuk.
    }
  })()
}

type SearchProfile = MemberProfile & { bio: string | null; created_at: string }
type SearchGroup = { id: string; name: string; slug: string; description: string | null }
type SearchPost = {
  id: string
  author_id: string
  content: string | null
  media_url: string | null
  media_type: string | null
  thumbnail_url: string | null
  price: number | null
  likes_count: number
  created_at: string
  author: MemberProfile | null
  group: { id: string; name: string; slug: string } | null
}

const SEARCH_POST_SELECT =
  'id, author_id, content, media_url, media_type, thumbnail_url, price, likes_count, created_at, author:profiles!posts_author_id_fkey(id, username, display_name, avatar_url, cover_url), group:groups!posts_group_id_fkey(id, name, slug)'

/** Ékezet-érzéketlen összehasonlításhoz (mint a követő-keresőnél). */
function normalizeSearch(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** ilike mintába biztonságos keresőszó (vadkártyák és or() elválasztók nélkül). */
function ilikeTerm(query: string): string {
  return query.replace(/[%_\\,()*]/g, ' ').trim()
}

function searchPostCardHtml(post: SearchPost): string {
  const authorName = publicDisplayName(post.author?.display_name, post.author?.username, 'Ismeretlen')
  const authorHref = post.author?.username ? `/profile/${encodeURIComponent(post.author.username)}` : '#'
  const cover = post.author?.cover_url
    ? `<a href="${authorHref}" class="mb-2 block"><img src="${escapeHtml(post.author.cover_url)}" alt="" class="h-auto max-h-64 w-full rounded-2xl border border-purple-500/40 bg-purple-950/60 object-contain" loading="lazy" /></a>`
    : ''
  const avatarOverlap = post.author?.cover_url ? ' shadow-[0_0_12px_rgba(157,78,221,0.6)]' : ''
  const avatar = post.author?.avatar_url
    ? `<img src="${escapeHtml(post.author.avatar_url)}" alt="" class="h-11 w-11 shrink-0 rounded-full border-2 border-purple-950 object-cover${avatarOverlap}" loading="lazy" />`
    : `<span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-purple-950 bg-purple-950/60${avatarOverlap}">⚡</span>`
  const content = post.content ?? ''
  const youTubeId = extractYouTubeId(content)
  const tikTokId = extractTikTokId(content)
  const tikTokShortLink = tikTokId ? null : extractTikTokShortLink(content)
  const sunoId = extractSunoId(content)
  const sunoShortLink = sunoId ? null : extractSunoShortLink(content)
  let media = ''
  if (post.media_url && post.media_type === 'image') {
    media = `<img src="${escapeHtml(post.media_url)}" alt="" class="mt-3 w-full rounded-xl border border-purple-500/40" loading="lazy" />`
  } else if (post.media_url && post.media_type === 'video') {
    media = `<video src="${escapeHtml(post.media_url)}" ${post.thumbnail_url ? `poster="${escapeHtml(post.thumbnail_url)}"` : ''} controls preload="metadata" class="mt-3 w-full rounded-xl border border-purple-500/40"></video>`
  } else if (post.media_url && post.media_type === 'audio') {
    media = `<div class="mt-3 rounded-xl border border-purple-500/40 bg-purple-950/60 p-3"><p class="mb-2 text-sm font-bold text-purple-300">🎵 Hangbejegyzés</p><audio src="${escapeHtml(post.media_url)}" controls preload="metadata" class="w-full"></audio></div>`
  }
  let embed = ''
  if (youTubeId) {
    embed = `<div class="mt-3 overflow-hidden rounded-xl border border-purple-500/40 bg-black"><div class="relative w-full" style="aspect-ratio: 16 / 9;"><iframe src="https://www.youtube-nocookie.com/embed/${youTubeId}" title="YouTube videó" class="absolute inset-0 h-full w-full" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div></div>`
  } else if (tikTokId) {
    embed = `<div class="mt-3 overflow-hidden rounded-xl border border-purple-500/40 bg-black"><iframe src="https://www.tiktok.com/embed/v2/${tikTokId}" title="TikTok videó" class="mx-auto block w-full max-w-[400px]" style="height: 700px;" loading="lazy" allow="encrypted-media; picture-in-picture; web-share" allowfullscreen></iframe></div>`
  } else if (sunoId) {
    embed = `<div class="mt-3 overflow-hidden rounded-xl border border-purple-500/40 bg-black"><iframe src="https://suno.com/embed/${sunoId}" title="Suno zene" class="block h-[240px] w-full" loading="lazy" allow="encrypted-media; picture-in-picture"></iframe></div>`
  } else if (sunoShortLink) {
    embed = `<a href="${escapeHtml(sunoShortLink)}" target="_blank" rel="noopener noreferrer" class="mt-3 block rounded-xl border border-purple-500/40 bg-purple-950/60 p-3 font-bold text-purple-300 hover:border-fuchsia-400">🎵 Suno zene megnyitása ↗</a>`
  } else if (tikTokShortLink) {
    embed = `<a href="${escapeHtml(tikTokShortLink)}" target="_blank" rel="noopener noreferrer" class="mt-3 block rounded-xl border border-purple-500/40 bg-purple-950/60 p-3 font-bold text-purple-300 hover:border-fuchsia-400">🎬 TikTok videó megnyitása ↗</a>`
  }
  return `<article data-post data-post-id="${post.id}" data-author-id="${escapeHtml(post.author_id)}" data-price="${post.price ?? ''}" class="tesla-card mb-4">
    ${cover}
    <header class="mb-2 flex flex-wrap items-center justify-between gap-2">
      <a href="${authorHref}" class="flex items-center gap-2 font-bold text-purple-300 hover:underline">
        ${avatar}
        <span>${escapeHtml(authorName)}</span>
      </a>
      <time class="text-sm text-purple-300/60">${escapeHtml(formatDate(post.created_at))}</time>
    </header>
    ${post.group ? `<p class="mb-2 text-sm">Csoport: <a href="/groups/${escapeHtml(post.group.slug)}" class="text-purple-300 hover:underline">${escapeHtml(post.group.name)}</a></p>` : ''}
    ${post.price != null ? `<p class="post-price mb-2 inline-block rounded-full bg-fuchsia-600 px-3 py-1 font-black text-white">💰 ${post.price.toLocaleString('hu-HU')} Ft</p>` : ''}
    <p class="post-content whitespace-pre-wrap break-words">${linkifyHashtags(content)}</p>
    ${media}${embed}
    <footer class="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" class="like-btn rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm hover:border-red-400" data-post-id="${post.id}" data-liked="false">♥ <span class="like-count">${post.likes_count}</span> kedvelés</button>
      <button type="button" class="comment-toggle rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm hover:border-fuchsia-400" data-post-id="${post.id}" data-author-id="${post.author_id}">💬 <span class="comment-count">0</span> komment</button>
      <button type="button" class="save-btn rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm hover:border-amber-400" data-post-id="${post.id}" data-saved="false" aria-label="Bejegyzés mentése">🔖 <span class="save-label">Mentés</span></button>
      <button type="button" class="share-btn rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm hover:border-fuchsia-400" data-post-id="${post.id}" aria-label="Bejegyzés megosztása">🔗 Megosztás</button>
      <a href="/bejelentes?post=${post.id}" class="rounded-full border border-purple-500/60 bg-purple-950/60 px-3 py-1 text-sm text-purple-300/80 hover:border-red-400">Jelentés</a>
    </footer>
    <section class="comment-box mt-3 hidden border-t border-purple-500/30 pt-3" data-post-id="${post.id}">
      <div class="comment-list flex flex-col gap-2"></div>
      <form class="comment-form mt-3 flex gap-2" data-post-id="${post.id}" data-author-id="${post.author_id}">
        <input type="text" maxlength="500" placeholder="Írj kommentet…" class="comment-input min-w-0 flex-1 rounded-full border border-purple-500/50 bg-purple-950/60 px-4 py-2 text-sm text-purple-100 placeholder:text-purple-300/50" />
        <button type="submit" class="shrink-0 rounded-full bg-purple-600 px-4 py-2 text-sm font-bold text-white hover:bg-purple-500">Küldés</button>
      </form>
    </section>
  </article>`
}

function searchMemberHtml(member: SearchProfile): string {
  const cover = member.cover_url
    ? `<a href="/profile/${encodeURIComponent(member.username)}" class="mb-2 block"><img src="${escapeHtml(member.cover_url)}" alt="" class="h-auto max-h-64 w-full rounded-2xl border border-purple-500/40 bg-purple-950/60 object-contain" loading="lazy" /></a>`
    : ''
  const avatarOverlap = member.cover_url ? ' shadow-[0_0_12px_rgba(157,78,221,0.6)]' : ''
  const avatar = member.avatar_url
    ? `<img src="${escapeHtml(member.avatar_url)}" alt="" class="h-14 w-14 shrink-0 rounded-full border-2 border-purple-950 object-cover${avatarOverlap}" loading="lazy" />`
    : `<span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-purple-950 bg-purple-950/60 text-2xl${avatarOverlap}" aria-hidden="true">⚡</span>`
  return `<article class="tesla-card mb-4">
    ${cover}
    <div class="flex items-center gap-4">
      ${avatar}
      <div class="min-w-0 flex-1">
        <a href="/profile/${encodeURIComponent(member.username)}" class="font-bold text-purple-300 hover:underline">${escapeHtml(publicDisplayName(member.display_name, member.username))}</a>
        ${member.bio ? `<p class="mt-1 break-words text-sm text-purple-200/80">${escapeHtml(member.bio)}</p>` : ''}
      </div>
      <button type="button" class="follow-btn tesla-btn shrink-0" data-profile-id="${member.id}" data-following="false">Követés</button>
    </div>
  </article>`
}

function searchGroupHtml(group: SearchGroup): string {
  return `<article class="tesla-card mb-4">
    <a href="/groups/${escapeHtml(group.slug)}" class="text-lg font-bold text-purple-300 hover:underline">👥 ${escapeHtml(group.name)}</a>
    ${group.description ? `<p class="mt-1 break-words text-sm text-purple-200/80">${escapeHtml(group.description)}</p>` : ''}
  </article>`
}

/** Keresés oldal: gépelés közbeni keresés tagok, bejegyzések és csoportok között.
 *  Supabase ilike lekérdezés + kliensoldali ékezet-érzéketlen szűrés kombinációja,
 *  így ékezet nélkül gépelve is talál (pl. „koveto” → „követő”). */
export function initSearch(): void {
  const input = el<HTMLInputElement>('search-input')
  const results = el<HTMLElement>('search-results')
  if (!input || !results) return
  const client = getSupabase()
  if (!client) {
    results.innerHTML = '<p class="text-purple-300/70">A kereséshez a Supabase beállítása szükséges.</p>'
    return
  }

  let requestSeq = 0
  let debounce: ReturnType<typeof setTimeout> | undefined

  const section = (title: string, body: string): string =>
    `<h2 class="mb-4 mt-8 text-2xl font-black text-purple-200">${title}</h2>${body}`

  const wireResults = (): void => {
    initFollowButtons()
    initLikeButtons()
    initComments()
    // Jelöljük, melyik találatot kedvelte már a felhasználó.
    void (async (): Promise<void> => {
      const userId = await currentUserId(client)
      if (!userId) return
      const buttons = results.querySelectorAll<HTMLButtonElement>('.like-btn')
      const postIds = [...buttons].map((b) => b.dataset.postId).filter(Boolean) as string[]
      if (postIds.length === 0) return
      const { data } = await client
        .from('post_likes')
        .select('post_id')
        .eq('user_id', userId)
        .in('post_id', postIds)
      const liked = new Set((data ?? []).map((r) => r.post_id))
      buttons.forEach((btn) => {
        if (btn.dataset.postId && liked.has(btn.dataset.postId)) {
          btn.dataset.liked = 'true'
          btn.classList.add('text-red-400')
        }
      })
    })()
  }

  const renderEmpty = async (): Promise<void> => {
    const seq = ++requestSeq
    results.innerHTML = '<p class="text-purple-300/70">Betöltés…</p>'
    const [membersRes, postsRes] = await Promise.all([
      client
        .from('profiles')
        .select('id, username, display_name, avatar_url, cover_url, bio, created_at')
        .order('created_at', { ascending: false })
        .limit(10),
      client
        .from('posts')
        .select(SEARCH_POST_SELECT)
        .order('likes_count', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(5),
    ])
    if (seq !== requestSeq) return
    const members = (membersRes.data ?? []) as SearchProfile[]
    const posts = (postsRes.data ?? []) as unknown as SearchPost[]
    results.innerHTML =
      '<p class="text-purple-300/70">Írj be egy nevet, szót vagy csoportnevet a kereséshez.</p>' +
      (members.length
        ? section('🆕 Legújabb tagok', members.map(searchMemberHtml).join(''))
        : '') +
      (posts.length
        ? section('🔥 Népszerű bejegyzések', posts.map(searchPostCardHtml).join(''))
        : '')
    wireResults()
  }

  const renderSearch = async (query: string): Promise<void> => {
    const seq = ++requestSeq
    const q = normalizeSearch(query.trim())
    const term = ilikeTerm(query)
    results.innerHTML = '<p class="text-purple-300/70">Keresés…</p>'

    const [membersAllRes, membersIlikeRes, postsRecentRes, postsIlikeRes, groupsAllRes, groupsIlikeRes] =
      await Promise.all([
        client
          .from('profiles')
          .select('id, username, display_name, avatar_url, cover_url, bio, created_at')
          .order('created_at', { ascending: false })
          .limit(500),
        term
          ? client
              .from('profiles')
              .select('id, username, display_name, avatar_url, cover_url, bio, created_at')
              .or(`username.ilike.%${term}%,display_name.ilike.%${term}%`)
              .limit(20)
          : Promise.resolve({ data: [] as SearchProfile[] }),
        client
          .from('posts')
          .select(SEARCH_POST_SELECT)
          .order('created_at', { ascending: false })
          .limit(200),
        term
          ? client
              .from('posts')
              .select(SEARCH_POST_SELECT)
              .ilike('content', `%${term}%`)
              .order('created_at', { ascending: false })
              .limit(20)
          : Promise.resolve({ data: [] as unknown[] }),
        client.from('groups').select('id, name, slug, description').limit(200),
        term
          ? client
              .from('groups')
              .select('id, name, slug, description')
              .or(`name.ilike.%${term}%,description.ilike.%${term}%`)
              .limit(20)
          : Promise.resolve({ data: [] as SearchGroup[] }),
      ])
    if (seq !== requestSeq) return

    const dedupe = <T extends { id: string }>(rows: T[]): T[] => {
      const seen = new Set<string>()
      return rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    }

    const members = dedupe([
      ...(((membersAllRes.data ?? []) as SearchProfile[]).filter(
        (m) =>
          normalizeSearch(publicDisplayName(m.display_name, m.username)).includes(q) ||
          normalizeSearch(publicUsername(m.username, m.display_name)).includes(q),
      )),
      // Az ilike találatokat is csak maszkolt névre szűrjük, hogy
      // e-mail elejére keresve se lehessen tagot azonosítani.
      ...(((membersIlikeRes.data ?? []) as SearchProfile[]).filter(
        (m) =>
          normalizeSearch(publicDisplayName(m.display_name, m.username)).includes(q) ||
          normalizeSearch(publicUsername(m.username, m.display_name)).includes(q),
      )),
    ]).slice(0, 20)

    const posts = dedupe([
      ...(((postsRecentRes.data ?? []) as unknown as SearchPost[]).filter((p) =>
        normalizeSearch(p.content ?? '').includes(q),
      )),
      ...((postsIlikeRes.data ?? []) as unknown as SearchPost[]),
    ]).slice(0, 20)

    const groups = dedupe([
      ...(((groupsAllRes.data ?? []) as SearchGroup[]).filter(
        (g) =>
          normalizeSearch(g.name).includes(q) ||
          normalizeSearch(g.description ?? '').includes(q),
      )),
      ...((groupsIlikeRes.data ?? []) as SearchGroup[]),
    ]).slice(0, 20)

    if (members.length === 0 && posts.length === 0 && groups.length === 0) {
      results.innerHTML = `<p class="text-purple-300/70">Nincs találat erre: „${escapeHtml(query.trim())}”. Próbáld más szóval!</p>`
      return
    }
    results.innerHTML =
      (members.length ? section('👥 Tagok', members.map(searchMemberHtml).join('')) : '') +
      (posts.length ? section('📝 Bejegyzések', posts.map(searchPostCardHtml).join('')) : '') +
      (groups.length ? section('👥 Csoportok', groups.map(searchGroupHtml).join('')) : '')
    wireResults()
  }

  const params = new URLSearchParams(window.location.search)
  const initial = params.get('q')?.trim() ?? ''
  if (initial) {
    input.value = initial
    void renderSearch(initial)
  } else {
    void renderEmpty()
  }

  input.addEventListener('input', () => {
    clearTimeout(debounce)
    debounce = setTimeout(() => {
      const value = input.value.trim()
      const url = value ? `/kereses?q=${encodeURIComponent(value)}` : '/kereses'
      window.history.replaceState(null, '', url)
      if (value) void renderSearch(value)
      else void renderEmpty()
    }, 300)
  })
}

// Teljes képernyős képnagyító (lightbox): a data-lightbox jelölésű képekre
// koppintva a kép nagyban jelenik meg. Bezárás: koppintás bárhol, ✕, Esc.
// Dupla koppintás/kattintás nagyít és visszaállít.
export function initLightbox(): void {
  if (document.documentElement.dataset.vybeLightbox) return
  document.documentElement.dataset.vybeLightbox = '1'
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', () => {
      delete document.documentElement.dataset.vybeLightbox
      initLightbox()
    }, { once: true })
    return
  }
  const overlay = document.createElement('div')
  overlay.id = 'vybe-lightbox'
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:9999;display:none;align-items:center;justify-content:center;background:rgba(5,2,15,.96);touch-action:none'
  overlay.innerHTML =
    '<img alt="" style="max-width:100vw;max-height:100dvh;object-fit:contain;transition:transform .2s;user-select:none;-webkit-user-drag:none" />' +
    '<button type="button" aria-label="Bezárás" style="position:absolute;top:14px;right:14px;width:44px;height:44px;border-radius:9999px;border:1px solid rgba(216,180,254,.5);background:rgba(46,16,101,.8);color:#fff;font-size:22px;line-height:1">✕</button>'
  document.body.appendChild(overlay)
  const img = overlay.querySelector('img') as HTMLImageElement
  let zoomed = false
  let lastTap = 0

  const close = () => {
    overlay.style.display = 'none'
    zoomed = false
    img.style.transform = ''
    document.body.style.overflow = ''
  }
  const open = (src: string) => {
    img.src = src
    zoomed = false
    img.style.transform = ''
    overlay.style.display = 'flex'
    document.body.style.overflow = 'hidden'
  }

  document.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-lightbox]')
    if (!target) return
    const src = target.getAttribute('data-lightbox') || (target as HTMLImageElement).src
    if (!src) return
    event.preventDefault()
    open(src)
  })

  overlay.addEventListener('click', (event) => {
    const now = Date.now()
    const isDouble = now - lastTap < 350
    lastTap = now
    if (isDouble && event.target === img) {
      zoomed = !zoomed
      img.style.transform = zoomed ? 'scale(2)' : ''
      return
    }
    // Egyszeri koppintás: rövid várakozás, hátha dupla lesz
    setTimeout(() => {
      if (Date.now() - lastTap >= 350) close()
    }, 360)
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && overlay.style.display !== 'none') close()
  })
}

/**
 * 🎬 Videó készítése zenére (/video-keszites) – TikTok-szerű alkotás:
 * zene választása a VYBE audio posztjaiból vagy saját hangfájlból,
 * videó kameráról (max 60 mp) vagy fájlból, majd böngészőben összekeverve
 * (canvas captureStream + WebAudio + MediaRecorder), végül közzététel
 * videó posztként. YouTube/Suno link háttérzenének nem használható.
 */
export function initVideoCreator(): void {
  const mixBtn = el<HTMLButtonElement>('vc-mix')
  if (!mixBtn) return
  const mixButton: HTMLButtonElement = mixBtn
  const msg = (text: string, ok = false): void => showMsg('vc-msg', text, ok)
  const progress = el<HTMLElement>('vc-progress')
  const setProgress = (text: string): void => {
    if (!progress) return
    progress.textContent = text
    progress.classList.toggle('hidden', !text)
  }

  let musicUrl: string | null = null // távoli (VYBE) vagy object URL (saját fájl)
  let musicTitle = ''
  let videoBlob: Blob | null = null // feltöltött fájl vagy kamera felvétel
  let resultFile: File | null = null
  let busy = false
  // Duet / Stitch mód: /video-keszites?duet=<postId> vagy ?stitch=<postId>
  const vcParams = new URLSearchParams(window.location.search)
  const duetPostId = vcParams.get('duet') ?? ''
  const stitchPostId = vcParams.get('stitch') ?? ''
  const vcMode: 'duet' | 'stitch' | '' = duetPostId ? 'duet' : stitchPostId ? 'stitch' : ''
  let originalVideoUrl = ''
  let originalAuthor = ''
  if (vcMode) {
    void (async (): Promise<void> => {
      const client = getSupabase()
      const postId = duetPostId || stitchPostId
      if (!client || !/^[0-9a-f-]{36}$/i.test(postId)) return
      const { data: post } = await client
        .from('posts')
        .select('media_url, media_type, author_id')
        .eq('id', postId)
        .maybeSingle()
      if (!post?.media_url || post.media_type !== 'video') {
        msg('Az eredeti videó nem található – lehet, hogy törölték. Készíthetsz sima videót zenére lent.')
        return
      }
      originalVideoUrl = post.media_url
      const { data: author } = await client
        .from('profiles')
        .select('username, display_name')
        .eq('id', post.author_id)
        .maybeSingle()
      originalAuthor = publicDisplayName(author?.display_name, author?.username)
      const box = el<HTMLElement>('vc-mode-box')
      box?.classList.remove('hidden')
      el<HTMLElement>('vc-music-section')?.classList.add('hidden')
      const title = el<HTMLElement>('vc-mode-title')
      const text = el<HTMLElement>('vc-mode-text')
      if (title) title.textContent = vcMode === 'duet' ? `👥 Duet ${originalAuthor} videójával` : `✂️ Stitch ${originalAuthor} videójával`
      if (text) {
        text.textContent =
          vcMode === 'duet'
            ? 'Osztott képernyő: bal oldalt az eredeti videó, jobb oldalt a tiéd, egyszerre szól mindkettő hangja.'
            : 'Az eredeti videó első 5 másodperce után a te videód következik, mint TikTokon a stitch.'
      }
      const preview = el<HTMLVideoElement>('vc-original-preview')
      if (preview) preview.src = originalVideoUrl
      const mixText = el<HTMLElement>('vc-mix-text')
      if (mixText) {
        mixText.textContent =
          vcMode === 'duet'
            ? 'Az összerakás a telefonodon történik valós időben: a két videó egymás mellé kerül.'
            : 'Az összerakás a telefonodon történik valós időben: az eredeti eleje után a te videód jön.'
      }
      mixButton.textContent = vcMode === 'duet' ? '✨ Duet összerakása' : '✨ Stitch összerakása'
    })()
  }

  const audioPreview = el<HTMLAudioElement>('vc-audio-preview')
  const musicChosen = el<HTMLElement>('vc-music-chosen')
  const videoPreview = el<HTMLVideoElement>('vc-video-preview')
  const videoChosen = el<HTMLElement>('vc-video-chosen')

  function chooseMusic(url: string, title: string): void {
    musicUrl = url
    musicTitle = title
    if (audioPreview) {
      audioPreview.src = url
      audioPreview.classList.remove('hidden')
    }
    if (musicChosen) {
      musicChosen.textContent = `🎵 Kiválasztott zene: ${title}`
      musicChosen.classList.remove('hidden')
    }
    document.querySelectorAll<HTMLElement>('.vc-song').forEach((btn) => {
      const active = btn.dataset.url === url
      btn.style.borderColor = active ? '#e879f9' : ''
      btn.style.background = active ? 'rgba(112,26,117,0.55)' : ''
      const icon = btn.querySelector('.vc-song-icon')
      if (icon) icon.textContent = active ? '🎵' : '▶️'
    })
  }

  document.querySelectorAll<HTMLButtonElement>('.vc-song').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.dataset.url
      if (!url) return
      const already = musicUrl === url
      chooseMusic(url, btn.dataset.title || 'Zene')
      if (!audioPreview) return
      if (already && !audioPreview.paused) audioPreview.pause()
      else void audioPreview.play().catch(() => undefined)
    })
  })

  el<HTMLInputElement>('vc-audio-file')?.addEventListener('change', (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    if (!file.type.startsWith('audio/')) return msg('Csak hangfájlt tudsz zenének választani.')
    if (file.size > 50 * 1024 * 1024) return msg('A hangfájl túl nagy: legfeljebb 50 MB lehet.')
    chooseMusic(URL.createObjectURL(file), file.name)
    void audioPreview?.play().catch(() => undefined)
  })

  function chooseVideo(blob: Blob, label: string): void {
    videoBlob = blob
    resultFile = null
    el<HTMLElement>('vc-publish-box')?.classList.add('hidden')
    el<HTMLVideoElement>('vc-result')?.classList.add('hidden')
    if (videoPreview) {
      videoPreview.src = URL.createObjectURL(blob)
      videoPreview.classList.remove('hidden')
    }
    if (videoChosen) {
      videoChosen.textContent = `📹 Kiválasztott videó: ${label}`
      videoChosen.classList.remove('hidden')
    }
  }

  el<HTMLInputElement>('vc-video-file')?.addEventListener('change', (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return
    if (!file.type.startsWith('video/')) return msg('Csak videófájlt tudsz feltölteni.')
    if (file.size > 50 * 1024 * 1024) return msg('A videófájl túl nagy: legfeljebb 50 MB lehet.')
    chooseVideo(file, file.name)
  })

  // --- Kamera felvétel (max 60 mp) ---
  const camPreview = el<HTMLVideoElement>('vc-cam-preview')
  const camStartBtn = el<HTMLButtonElement>('vc-cam-start')
  const camRecordBtn = el<HTMLButtonElement>('vc-cam-record')
  const camStopBtn = el<HTMLButtonElement>('vc-cam-stop')
  const camTimer = el<HTMLElement>('vc-cam-timer')
  let camStream: MediaStream | null = null
  let camRecorder: MediaRecorder | null = null
  let camTimerId: number | undefined

  function stopCamera(): void {
    camStream?.getTracks().forEach((track) => track.stop())
    camStream = null
    if (camPreview) {
      camPreview.srcObject = null
      camPreview.classList.add('hidden')
    }
    camStartBtn?.classList.remove('hidden')
    camRecordBtn?.classList.add('hidden')
    camStopBtn?.classList.add('hidden')
    camTimer?.classList.add('hidden')
    camTimer?.classList.remove('flex')
    window.clearInterval(camTimerId)
  }

  camStartBtn?.addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      return msg('A kamera ebben a böngészőben nem érhető el. Tölts fel videófájlt a telefonodról!')
    }
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } },
        audio: true,
      })
    } catch {
      return msg('Nem sikerült bekapcsolni a kamerát. Engedélyezd a kamera használatát, vagy tölts fel videófájlt!')
    }
    if (camPreview) {
      camPreview.srcObject = camStream
      camPreview.classList.remove('hidden')
      void camPreview.play().catch(() => undefined)
    }
    camStartBtn.classList.add('hidden')
    camRecordBtn?.classList.remove('hidden')
    msg('Kamera kész! Koppints a 🔴 Felvétel indítása gombra.', true)
  })

  camRecordBtn?.addEventListener('click', () => {
    if (!camStream) return
    if (typeof MediaRecorder === 'undefined') {
      return msg('A felvétel ebben a böngészőben nem támogatott. Tölts fel videófájlt a telefonodról!')
    }
    const mime = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    )
    if (!mime) return msg('A felvétel ebben a böngészőben nem támogatott. Tölts fel videófájlt!')
    const chunks: Blob[] = []
    camRecorder = new MediaRecorder(camStream, { mimeType: mime, videoBitsPerSecond: 2_500_000 })
    camRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    camRecorder.onstop = () => {
      const blob = new Blob(chunks, { type: mime.split(';')[0] })
      stopCamera()
      if (blob.size === 0) return msg('A felvétel nem sikerült, próbáld újra!')
      chooseVideo(blob, 'kamerával felvett videó')
      msg('Felvétel kész! Most koppints az ✨ Összerakás gombra.', true)
    }
    camRecorder.start(1000)
    camRecordBtn.classList.add('hidden')
    camStopBtn?.classList.remove('hidden')
    camTimer?.classList.remove('hidden')
    camTimer?.classList.add('flex')
    const startedAt = Date.now()
    const tick = (): void => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000)
      if (camTimer) {
        camTimer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} / 1:00`
      }
      if (seconds >= 60) camRecorder?.stop()
    }
    tick()
    camTimerId = window.setInterval(tick, 250)
  })

  camStopBtn?.addEventListener('click', () => camRecorder?.stop())

  // --- Duet / Stitch összerakás vászonra (canvas) ---
  async function mixDuetStitch(): Promise<void> {
    if (typeof MediaRecorder === 'undefined') {
      return msg('Az összerakás ebben a böngészőben nem támogatott. Próbáld a telefon böngészőjében!')
    }
    const mime = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    )
    if (!mime) return msg('Az összerakás ebben a böngészőben nem támogatott.')
    busy = true
    mixButton.disabled = true
    videoPreview?.pause()
    try {
      setProgress('Előkészítem a két videót…')
      const response = await fetch(originalVideoUrl)
      if (!response.ok) throw new Error('original-fetch')
      const originalSrc = URL.createObjectURL(await response.blob())
      const original = document.createElement('video')
      original.src = originalSrc
      original.playsInline = true
      const own = document.createElement('video')
      own.src = URL.createObjectURL(videoBlob!)
      own.playsInline = true
      await Promise.all([
        new Promise<void>((resolve, reject) => {
          original.onloadedmetadata = () => resolve()
          original.onerror = () => reject(new Error('original-meta'))
        }),
        new Promise<void>((resolve, reject) => {
          own.onloadedmetadata = () => resolve()
          own.onerror = () => reject(new Error('own-meta'))
        }),
      ])
      const originalDuration = Number.isFinite(original.duration) && original.duration > 0 ? original.duration : 60
      const ownDuration = Number.isFinite(own.duration) && own.duration > 0 ? own.duration : 60
      const stitchHead = Math.min(5, originalDuration)
      const duration =
        vcMode === 'duet'
          ? Math.min(originalDuration, ownDuration, 60)
          : Math.min(stitchHead + ownDuration, 60)

      const canvas = document.createElement('canvas')
      canvas.width = 720
      canvas.height = 1280
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas')
      const drawCover = (video: HTMLVideoElement, x: number, y: number, w: number, h: number): void => {
        const vw = video.videoWidth || w
        const vh = video.videoHeight || h
        const scale = Math.max(w / vw, h / vh)
        const dw = vw * scale
        const dh = vh * scale
        ctx.save()
        ctx.beginPath()
        ctx.rect(x, y, w, h)
        ctx.clip()
        ctx.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
        ctx.restore()
      }

      const stream = canvas.captureStream(30)
      const audioCtx = new AudioContext()
      const destination = audioCtx.createMediaStreamDestination()
      try {
        audioCtx.createMediaElementSource(original).connect(destination)
      } catch {}
      try {
        audioCtx.createMediaElementSource(own).connect(destination)
      } catch {}
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track))

      const recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 128_000,
      })
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve()
      })

      setProgress(`✨ Összerakom a ${vcMode === 'duet' ? 'duetet' : 'stitchet'}… 0%`)
      recorder.start(1000)
      await audioCtx.resume().catch(() => undefined)
      const startedAt = Date.now()
      let ownStarted = vcMode === 'duet'
      await original.play()
      if (ownStarted) await own.play()
      await new Promise<void>((resolve) => {
        const draw = (): void => {
          const elapsed = (Date.now() - startedAt) / 1000
          setProgress(
            `✨ Összerakom a ${vcMode === 'duet' ? 'duetet' : 'stitchet'}… ${Math.min(100, Math.round((elapsed / duration) * 100))}%`,
          )
          if (elapsed >= duration) {
            resolve()
            return
          }
          ctx.fillStyle = '#120826'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          if (vcMode === 'duet') {
            drawCover(original, 0, 0, canvas.width / 2, canvas.height)
            drawCover(own, canvas.width / 2, 0, canvas.width / 2, canvas.height)
            ctx.fillStyle = 'rgba(217,70,239,0.9)'
            ctx.fillRect(canvas.width / 2 - 2, 0, 4, canvas.height)
          } else if (elapsed < stitchHead) {
            drawCover(original, 0, 0, canvas.width, canvas.height)
          } else {
            if (!ownStarted) {
              ownStarted = true
              original.pause()
              void own.play().catch(() => undefined)
            }
            drawCover(own, 0, 0, canvas.width, canvas.height)
          }
          requestAnimationFrame(draw)
        }
        draw()
      })
      original.pause()
      own.pause()
      recorder.stop()
      await stopped
      await audioCtx.close().catch(() => undefined)

      const blob = new Blob(chunks, { type: mime.split(';')[0] })
      if (blob.size === 0) throw new Error('empty')
      if (blob.size > 50 * 1024 * 1024) {
        setProgress('')
        return msg('A kész videó túl nagy lett (50 MB felett). Próbálj rövidebb videót!')
      }
      const ext = mime.includes('mp4') ? 'mp4' : 'webm'
      resultFile = new File([blob], `vybe-${vcMode}-${Date.now()}.${ext}`, {
        type: mime.split(';')[0],
      })
      const result = el<HTMLVideoElement>('vc-result')
      if (result) {
        result.src = URL.createObjectURL(blob)
        result.classList.remove('hidden')
      }
      el<HTMLElement>('vc-publish-box')?.classList.remove('hidden')
      const titleInput = el<HTMLInputElement>('vc-title')
      if (titleInput && !titleInput.value) {
        titleInput.value =
          vcMode === 'duet'
            ? `👥 Duet ${originalAuthor} videójával`
            : `✂️ Stitch ${originalAuthor} videójára`
      }
      setProgress('')
      msg(`Kész a ${vcMode === 'duet' ? 'dueted' : 'stitched'}! 🎉 Nézd meg, és tedd közzé!`, true)
    } catch {
      setProgress('')
      msg('Az összerakás nem sikerült. Próbáld újra, vagy válassz másik videót!')
    } finally {
      busy = false
      mixButton.disabled = false
    }
  }

  // --- Összerakás: videó képe + zene hangja egy fájlba ---
  async function mixVideo(): Promise<void> {
    if (busy) return
    if (vcMode) {
      if (!originalVideoUrl) return msg('Az eredeti videó még töltődik – várj egy pillanatot, vagy az eredeti videó nem található.')
      if (!videoBlob) return msg('Előbb vedd fel vagy töltsd fel a saját videódat! 📹')
      return mixDuetStitch()
    }
    if (!musicUrl) return msg('Előbb válassz zenét az 1. lépésben! 🎵')
    if (!videoBlob) return msg('Előbb vedd fel vagy töltsd fel a videót a 2. lépésben! 📹')
    if (typeof MediaRecorder === 'undefined') {
      return msg('Az összerakás ebben a böngészőben nem támogatott. Próbáld a telefon böngészőjében!')
    }
    const mime = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    )
    if (!mime) return msg('Az összerakás ebben a böngészőben nem támogatott.')

    busy = true
    mixButton.disabled = true
    audioPreview?.pause()
    videoPreview?.pause()
    try {
      setProgress('Előkészítem a zenét és a videót…')
      // Távoli zenét előbb letöltjük, hogy a keverés biztosan működjön.
      let musicSrc = musicUrl
      if (!musicUrl.startsWith('blob:')) {
        const response = await fetch(musicUrl)
        if (!response.ok) throw new Error('music-fetch')
        musicSrc = URL.createObjectURL(await response.blob())
      }
      const video = document.createElement('video')
      video.src = URL.createObjectURL(videoBlob)
      video.playsInline = true
      video.crossOrigin = 'anonymous'
      const audio = document.createElement('audio')
      audio.src = musicSrc
      audio.crossOrigin = 'anonymous'
      await Promise.all([
        new Promise<void>((resolve, reject) => {
          video.onloadedmetadata = () => resolve()
          video.onerror = () => reject(new Error('video-meta'))
        }),
        new Promise<void>((resolve, reject) => {
          audio.onloadedmetadata = () => resolve()
          audio.onerror = () => reject(new Error('audio-meta'))
        }),
      ])
      const duration = Math.min(
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 60,
        60,
      )
      const scale = Math.min(1, 720 / Math.min(video.videoWidth || 720, video.videoHeight || 720))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(2, Math.round(((video.videoWidth || 720) * scale) / 2) * 2)
      canvas.height = Math.max(2, Math.round(((video.videoHeight || 1280) * scale) / 2) * 2)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas')

      const stream = canvas.captureStream(30)
      const audioCtx = new AudioContext()
      const destination = audioCtx.createMediaStreamDestination()
      const musicGain = audioCtx.createGain()
      musicGain.gain.value = 1
      audioCtx.createMediaElementSource(audio).connect(musicGain).connect(destination)
      const videoGain = audioCtx.createGain()
      videoGain.gain.value = 0.15 // a videó saját hangja halk a zene alatt
      try {
        audioCtx.createMediaElementSource(video).connect(videoGain).connect(destination)
      } catch {
        // Ha a videó hangja nem keverhető, csak a zene szól – az is jó.
      }
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track))

      const recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 128_000,
      })
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve()
      })

      setProgress('✨ Összerakom a videót a zenével… 0%')
      recorder.start(1000)
      await audioCtx.resume().catch(() => undefined)
      await Promise.all([video.play(), audio.play()])
      const startedAt = Date.now()
      await new Promise<void>((resolve) => {
        const draw = (): void => {
          const elapsed = (Date.now() - startedAt) / 1000
          setProgress(
            `✨ Összerakom a videót a zenével… ${Math.min(100, Math.round((elapsed / duration) * 100))}%`,
          )
          if (video.ended || elapsed >= duration) {
            resolve()
            return
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          requestAnimationFrame(draw)
        }
        draw()
      })
      video.pause()
      audio.pause()
      recorder.stop()
      await stopped
      await audioCtx.close().catch(() => undefined)

      const blob = new Blob(chunks, { type: mime.split(';')[0] })
      if (blob.size === 0) throw new Error('empty')
      if (blob.size > 50 * 1024 * 1024) {
        setProgress('')
        return msg('A kész videó túl nagy lett (50 MB felett). Próbálj rövidebb videót!')
      }
      const ext = mime.includes('mp4') ? 'mp4' : 'webm'
      resultFile = new File([blob], `vybe-video-zenere-${Date.now()}.${ext}`, {
        type: mime.split(';')[0],
      })
      const result = el<HTMLVideoElement>('vc-result')
      if (result) {
        result.src = URL.createObjectURL(blob)
        result.classList.remove('hidden')
      }
      el<HTMLElement>('vc-publish-box')?.classList.remove('hidden')
      setProgress('')
      msg('Kész a videód zenével! 🎉 Nézd meg, adj neki címet, és tedd közzé!', true)
    } catch {
      setProgress('')
      msg('Az összerakás nem sikerült. Próbáld újra, vagy válassz másik zenét/videót!')
    } finally {
      busy = false
      mixButton.disabled = false
    }
  }
  mixButton.addEventListener('click', () => void mixVideo())

  // --- Közzététel videó posztként ---
  const publishBtn = el<HTMLButtonElement>('vc-publish')
  publishBtn?.addEventListener('click', async () => {
    if (busy) return
    if (!resultFile) return msg('Előbb rakd össze a videót az ✨ gombbal!')
    const client = await requireClient()
    if (!client) return
    const userId = await currentUserId(client)
    if (!userId) return msg('A közzétételhez jelentkezz be a /auth oldalon.')
    busy = true
    publishBtn.disabled = true
    try {
      await ensureProfile(client, userId, (await client.auth.getUser()).data.user?.email)
      setProgress('Feltöltöm a videót…')
      const ext = (resultFile.name.split('.').pop() || 'mp4').toLowerCase()
      const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      const { error: uploadError } = await client.storage
        .from('post-media')
        .upload(path, resultFile, { contentType: resultFile.type, cacheControl: '604800' })
      if (uploadError) {
        setProgress('')
        return msg(`A videó feltöltése nem sikerült: ${uploadError.message}`)
      }
      const mediaUrl = client.storage.from('post-media').getPublicUrl(path).data.publicUrl
      const title = (el<HTMLInputElement>('vc-title')?.value ?? '').trim()
      const { data: newPost, error } = await client
        .from('posts')
        .insert({
          author_id: userId,
          content:
            title ||
            (vcMode === 'duet'
              ? `👥 Duet ${originalAuthor} videójával`
              : vcMode === 'stitch'
                ? `✂️ Stitch ${originalAuthor} videójára`
                : `🎬 Videó zenére: ${musicTitle || 'VYBE zene'}`),
          group_id: null,
          media_url: mediaUrl,
          media_type: 'video',
          price: null,
        })
        .select('id')
        .single()
      setProgress('')
      if (error) return msg(`Nem sikerült közzétenni: ${error.message}`)
      await notifyNewPost(client, userId, newPost?.id ?? null, null)
      const node = el<HTMLElement>('vc-msg')
      if (node) {
        node.innerHTML =
          '🎉 Közzétéve! A videód ott van a <a href="/videok" style="text-decoration:underline;font-weight:900">🎬 Videók</a> folyamban és a <a href="/feed" style="text-decoration:underline;font-weight:900">hírfolyamban</a> is.'
        node.classList.remove('hidden')
        node.style.color = '#4ade80'
      }
      publishBtn.disabled = true
      publishBtn.textContent = '✅ Közzétéve'
    } finally {
      busy = false
      if (publishBtn.textContent !== '✅ Közzétéve') publishBtn.disabled = false
    }
  })
}


/** Account settings on /profile/edit: shows the signed-in email, lets the
 *  user set a new password, and reports/requests notification permission. */
export async function initAccountSettings(): Promise<void> {
  const emailEl = el<HTMLElement>('account-email')
  if (!emailEl) return
  const en = (): boolean => currentLang() === 'en'
  const client = getSupabase()
  if (!client) { emailEl.textContent = '—'; return }
  const { data } = await client.auth.getUser()
  emailEl.textContent = data.user?.email ?? (en() ? 'Not signed in' : 'Nincs bejelentkezve')

  const notifBtn = el<HTMLButtonElement>('btn-enable-notifs')
  const notifState = el<HTMLElement>('notif-state')
  const showNotifState = (): void => {
    if (!notifState) return
    const perm = 'Notification' in window ? Notification.permission : 'unsupported'
    notifState.textContent = en()
      ? { granted: 'Notifications are on.', denied: 'Notifications are blocked in the phone/browser settings.', default: 'Notifications are not enabled yet.', unsupported: 'This browser does not support notifications.' }[perm]
      : { granted: 'Az értesítések be vannak kapcsolva.', denied: 'Az értesítések le vannak tiltva a telefon/böngésző beállításaiban.', default: 'Az értesítések még nincsenek engedélyezve.', unsupported: 'Ez a böngésző nem támogatja az értesítéseket.' }[perm]
    if (notifBtn) notifBtn.classList.toggle('hidden', perm !== 'default')
  }
  showNotifState()
  window.addEventListener('vybe-lang-change', showNotifState)
  notifBtn?.addEventListener('click', async () => {
    if ('Notification' in window) await Notification.requestPermission().catch(() => undefined)
    showNotifState()
  })

  const form = el<HTMLFormElement>('password-form')
  form?.addEventListener('submit', async (event) => {
    event.preventDefault()
    const password = el<HTMLInputElement>('account-new-password')?.value ?? ''
    if (password.length < 6) {
      return showMsg('password-msg', en() ? 'The new password must be at least 6 characters.' : 'Az új jelszó legalább 6 karakter legyen.')
    }
    showMsg('password-msg', en() ? 'Working…' : 'Dolgozom…', true)
    const { error } = await client.auth.updateUser({ password })
    if (error) return showMsg('password-msg', (en() ? 'Password change failed: ' : 'A jelszó módosítása nem sikerült: ') + error.message)
    form.reset()
    showMsg('password-msg', en() ? 'Password changed. Use the new password next time you sign in.' : 'Jelszó módosítva. Legközelebb az új jelszóval lépj be.', true)
  })
}
