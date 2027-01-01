import type { APIRoute } from 'astro'
import { getSupabase } from '../../utils/database'

export const prerender = false

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function readEnv(name: string): string | undefined {
  const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined
  const fromMeta = (import.meta.env as Record<string, string | undefined>)?.[name]
  const v = fromProcess ?? fromMeta
  return v && v.trim() !== '' ? v.trim() : undefined
}

const MAX_PROMPT_CHARS = 1000
const ALLOWED_LENGTHS_MS = [30_000, 60_000, 120_000, 180_000]

/**
 * VYBE AI Segéd zenekészítés — indító végpont.
 *
 * A zenekészítés tovább tart, mint a Netlify szinkron function 10 mp-es
 * korlátja, ezért itt csak hitelesítünk és elindítjuk a háttér-függvényt
 * (netlify/functions/ai-music-background.ts), ami az eredményt a Supabase
 * Storage 'post-media' bucketbe menti:
 *   ai-jobs/<userId>/<jobId>.mp3  vagy  .error.json
 * Az oldal a visszaadott resultPath publikus URL-jét pollozza.
 *
 * Body: JSON { prompt, lengthMs, instrumental }
 * Válasz: { jobId, resultPath, errorPath }
 * Kulcs nélkül (ELEVENLABS_API_KEY nincs beállítva) 503 + notConfigured.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!readEnv('ELEVENLABS_API_KEY')) {
    console.error('[ai-music] Indítás hiba: ELEVENLABS_API_KEY nincs beállítva')
    return json({ error: 'A zenekészítés még nincs bekapcsolva.', notConfigured: true }, 503)
  }

  const auth = request.headers.get('authorization') ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return json({ error: 'Jelentkezz be az AI segéd használatához.' }, 401)

  const supabase = getSupabase()
  if (!supabase) {
    console.error('[ai-music] Indítás hiba: Supabase kliens nem elérhető')
    return json({ error: 'A bejelentkezés nem ellenőrizhető.' }, 503)
  }

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken)
  if (userError || !userData.user) {
    console.error('[ai-music] Indítás hiba: hitelesítés sikertelen', userError?.message ?? '')
    return json({ error: 'A bejelentkezés lejárt, lépj be újra.' }, 401)
  }
  const userId = userData.user.id

  let body: { prompt?: unknown; lengthMs?: unknown; instrumental?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch (err) {
    console.error(
      '[ai-music] Indítás hiba: érvénytelen JSON',
      err instanceof Error ? err.message : String(err),
    )
    return json({ error: 'Érvénytelen kérés.' }, 400)
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : ''
  if (!prompt) return json({ error: 'Írd le, milyen zenét készítsek.' }, 400)

  const lengthMs =
    typeof body.lengthMs === 'number' && ALLOWED_LENGTHS_MS.includes(body.lengthMs)
      ? body.lengthMs
      : 60_000
  const instrumental = body.instrumental === true

  const jobId = crypto.randomUUID()
  const resultPath = `ai-jobs/${userId}/${jobId}.mp3`
  const errorPath = `ai-jobs/${userId}/${jobId}.error.json`

  // A háttér-függvény azonnal 202-vel válaszol, a munka utána fut.
  const origin = new URL(request.url).origin
  let startRes: Response
  try {
    startRes = await fetch(`${origin}/.netlify/functions/ai-music-background`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jobId, prompt, lengthMs, instrumental }),
    })
  } catch (err) {
    console.error(
      '[ai-music] Háttér-függvény indítása sikertelen (hálózat):',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    )
    return json({ error: 'A zenekészítés most nem elérhető, próbáld újra kicsit később.' }, 502)
  }
  if (!startRes.ok) {
    const detail = await startRes.text().catch(() => '')
    console.error(
      `[ai-music] Háttér-függvény indítása sikertelen: status=${startRes.status} body=${detail.slice(0, 300)}`,
    )
    return json({ error: 'A zenekészítés nem indult el, próbáld újra kicsit később.' }, 502)
  }

  return json({ jobId, resultPath, errorPath })
}

/** Az oldal ezzel ellenőrzi, be van-e kapcsolva a zenekészítés. */
export const GET: APIRoute = async () => {
  return json({ configured: Boolean(readEnv('ELEVENLABS_API_KEY')) })
}
