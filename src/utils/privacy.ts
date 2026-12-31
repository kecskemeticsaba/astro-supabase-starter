// Adatvédelem: a felhasználók e-mail (Gmail) címe és az abból képzett
// név ne legyen látható másoknak. Korábban az ensureProfile az e-mail
// @ előtti részéből képezte a username-t (`<email-eleje>_<8 hex>`) és a
// display_name-t (`<email-eleje>`), így a Gmail-cím eleje mindenhol
// látszott. Ezeket a megjelenítéskor maszkoljuk (adatbázist nem írunk át),
// a profil linkje továbbra is az eredeti username-mel működik.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** Szövegben szereplő e-mail címek elrejtése megjelenítéskor. */
export function maskEmailsInText(text: string): string {
  return text.replace(EMAIL_RE, '[e-mail cím rejtve]')
}

/**
 * E-mailből képzett-e a név/username pár?
 * - display_name vagy username e-mail-szerű (@ jelet tartalmaz), vagy
 * - username `<eleje>_<8 hex>` mintájú és a display_name pontosan az
 *   eleje (vagy nincs display_name, így nem tudjuk, hogy választott név-e).
 */
function emailDerived(
  displayName: string | null | undefined,
  username: string | null | undefined,
): { derived: boolean; suffix: string | null } {
  const display = (displayName ?? '').trim()
  const user = (username ?? '').trim()
  const match = user.match(/^(.+)_([0-9a-f]{8})$/i)
  const suffix = match ? match[2].toLowerCase() : null
  if (display.includes('@') || user.includes('@')) return { derived: true, suffix }
  if (match && match[1].toLowerCase() !== 'vybe') {
    if (!display || display.toLowerCase() === match[1].toLowerCase()) {
      return { derived: true, suffix }
    }
  }
  return { derived: false, suffix }
}

/**
 * Kötelező név-megadás kell-e? Igen, ha a tag még nem választott saját
 * nevet: a megjelenő név üres vagy az alapértelmezett „VYBE tag”, a
 * felhasználónév az automatikus `vybe_<8 hex>` minta, vagy a név még az
 * e-mail címből képzett (régi profilok). Aki már egyedi nevet állított
 * be, azt nem zavarjuk.
 */
export function needsNameSetup(
  displayName: string | null | undefined,
  username: string | null | undefined,
): boolean {
  const display = (displayName ?? '').trim()
  const user = (username ?? '').trim()
  if (!display || display.toLowerCase() === 'vybe tag') return true
  if (!user || /^vybe_[0-9a-f]{8}$/i.test(user)) return true
  return emailDerived(display, user).derived
}

/** Más felhasználóknak mutatható név: e-mail-eredetű név helyett „VYBE tag”. */
export function publicDisplayName(
  displayName: string | null | undefined,
  username: string | null | undefined,
  fallback = 'VYBE tag',
): string {
  const display = (displayName ?? '').trim()
  const user = (username ?? '').trim()
  const { derived } = emailDerived(display, user)
  if (display && !derived) return maskEmailsInText(display)
  if (user && !derived) return maskEmailsInText(user)
  return fallback
}

/**
 * Más felhasználóknak mutatható @username (@ jel nélkül).
 * E-mail-eredetű username helyett `vybe_<8 hex>` látszik; a profil
 * linkjéhez továbbra is az eredeti username-et kell használni.
 */
export function publicUsername(
  username: string | null | undefined,
  displayName?: string | null,
): string {
  const user = (username ?? '').trim()
  if (!user) return ''
  const { derived, suffix } = emailDerived(displayName, user)
  if (!derived) return maskEmailsInText(user)
  return suffix ? `vybe_${suffix}` : 'vybe_tag'
}

/** Felhasználónév szabály: betű ékezettel is, szám, szóköz, aláhúzás, pont, kötőjel; 3-30 karakter, elején/végén nincs szóköz. Pontosan úgy tárolódik, ahogy a tag beírja. */
export const USERNAME_RE = /^[\p{L}\p{N}._-][\p{L}\p{N} ._-]{1,28}[\p{L}\p{N}._-]$/u

/** Egyediség-összehasonlításhoz: kisbetű, ékezet nélkül („Csaba” == „csaba” == „Csába”). */
export function normalizeUsernameKey(username: string): string {
  return username.trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Javasolt felhasználónév a megjelenő névből, ékezet megőrzésével. */
export function suggestUsername(displayName: string): string {
  return displayName.trim().replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').slice(0, 30).trimEnd()
}
