import { createClient } from '@supabase/supabase-js'

/**
 * VYBE AI Segéd zenekészítés — Netlify Background Function.
 *
 * A "-background" utótag miatt a Netlify háttérben futtatja (max 15 perc),
 * így nem ütközik a szinkron function 10 másodperces korlátjába, amit a
 * zenekészítés túllépne. A hívó azonnal 202 választ kap.
 *
 * Indítás: src/pages/api/ai-music.ts (hitelesítés + jobId után ide POST-ol).
 * Body JSON: { jobId, prompt, lengthMs, instrumental }
 * Header: Authorization: Bearer <Supabase session token>
 *
 * ElevenLabs Music API: POST https://api.elevenlabs.io/v1/music
 *   fejléc: xi-api-key, body: prompt + music_length_ms + force_instrumental
 *   + model_id; a válasz nyers MP3 bináris.
 *
 * Eredmény a Supabase Storage 'post-media' bucketbe kerül:
 *   siker: ai-jobs/<userId>/<jobId>.mp3
 *   hiba:  ai-jobs/<userId>/<jobId>.error.json  { error: 'magyar üzenet' }
 * Az ai-seged oldal ezeket a publikus URL-eket pollozza.
 *
 * Kulcsok kizárólag Netlify env-ből: ELEVENLABS_API_KEY,
 * PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 * Modell felülírható: ELEVENLABS_MUSIC_MODEL.
 */

const MAX_PROMPT_CHARS = 1000
const ALLOWED_LENGTHS_MS = [30_000, 60_000, 120_000, 180_000]
const BUCKET = 'post-media'

function readEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const v = process.env[name]
    if (v && v.trim() !== '') return v.trim()
  }
  return undefined
}

type JobBody = {
  jobId?: unknown
  prompt?: unknown
  lengthMs?: unknown
  instrumental?: unknown
}

export const handler = async (event: {
  httpMethod: string
  headers: Record<string, string | undefined>
  body: string | null
}): Promise<{ statusCode: number; body: string }> => {
  // Background function: a válasz nem jut el a hívóhoz, a munka a
  // visszatérés után is folytatódik a Netlify oldalán.
  const accepted = { statusCode: 202, body: JSON.stringify({ accepted: true }) }
  if (event.httpMethod !== 'POST') return accepted

  let body: JobBody = {}
  try {
    body = JSON.parse(event.body ?? '{}') as JobBody
  } catch (err) {
    console.error(
      '[ai-music] Érvénytelen JSON a háttér-függvényben:',
      err instanceof Error ? err.message : String(err),
    )
    return accepted
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId : ''
  const prompt =
    typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : ''
  const lengthMs =
    typeof body.lengthMs === 'number' && ALLOWED_LENGTHS_MS.includes(body.lengthMs)
      ? body.lengthMs
      : 60_000
  const instrumental = body.instrumental === true
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !prompt) {
    console.error('[ai-music] Érvénytelen jobId vagy üres prompt')
    return accepted
  }

  const supabaseUrl = readEnv('PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'SUPABASE_DATABASE_URL')
  const anonKey = readEnv('PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY')
  const serviceKey = readEnv('SUPABASE_SERVICE_ROLE_KEY')
  const apiKey = readEnv('ELEVENLABS_API_KEY')
  if (!supabaseUrl || !anonKey || !serviceKey || !apiKey) {
    console.error(
      '[ai-music] Hiányzó env változó:',
      [
        !supabaseUrl && 'PUBLIC_SUPABASE_URL',
        !anonKey && 'PUBLIC_SUPABASE_ANON_KEY',
        !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY',
        !apiKey && 'ELEVENLABS_API_KEY',
      ]
        .filter(Boolean)
        .join(', '),
    )
    return accepted
  }

  // Hitelesítés: a token tulajdonosa határozza meg a célmappát is,
  // így senki nem írhat más felhasználó ai-jobs mappájába.
  const auth = event.headers.authorization ?? event.headers.Authorization ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) {
    console.error('[ai-music] Hiányzó Authorization token a háttér-függvényben')
    return accepted
  }

  const anon = createClient(supabaseUrl, anonKey)
  const { data: userData, error: userError } = await anon.auth.getUser(accessToken)
  if (userError || !userData.user) {
    console.error('[ai-music] Hitelesítés sikertelen a háttér-függvényben:', userError?.message ?? '')
    return accepted
  }
  const userId = userData.user.id

  const admin = createClient(supabaseUrl, serviceKey)
  const resultPath = `ai-jobs/${userId}/${jobId}.mp3`
  const errorPath = `ai-jobs/${userId}/${jobId}.error.json`

  const fail = async (message: string) => {
    const { error: failUploadError } = await admin.storage
      .from(BUCKET)
      .upload(errorPath, Buffer.from(JSON.stringify({ error: message }), 'utf-8'), {
        contentType: 'application/json',
        upsert: true,
      })
    if (failUploadError) {
      console.error('[ai-music] error.json feltöltési hiba:', failUploadError.message)
    }
  }

  type MusicResult = {
    ok: boolean
    audio: Buffer | null
    status: number
    code: string
    message: string
  }

  // Egy ElevenLabs Music hívás; hiba esetén naplózza a státuszt/kódot/
  // üzenetet (kulcsot soha), hogy a Netlify function logban látszódjon az ok.
  const composeWith = async (model: string): Promise<MusicResult> => {
    const res = await fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify({
        prompt,
        music_length_ms: lengthMs,
        force_instrumental: instrumental,
        model_id: model,
      }),
    })
    const contentType = res.headers.get('content-type') ?? ''
    if (!res.ok || contentType.includes('application/json')) {
      const data = (await res.json().catch(() => null)) as {
        detail?: { status?: string; message?: string } | string
        error?: { code?: string; message?: string }
        message?: string
      } | null
      const detail = typeof data?.detail === 'object' ? data.detail : undefined
      const code = detail?.status ?? data?.error?.code ?? ''
      const message =
        detail?.message ??
        (typeof data?.detail === 'string' ? data.detail : '') ??
        data?.error?.message ??
        data?.message ??
        ''
      console.error(
        `[ai-music] ElevenLabs hiba (${model}): status=${res.status} code=${code} message=${message}`,
      )
      return { ok: false, audio: null, status: res.status, code, message }
    }
    const audio = Buffer.from(await res.arrayBuffer())
    if (audio.length === 0) {
      console.error(`[ai-music] ElevenLabs üres válasz (${model}): status=${res.status}`)
      return { ok: false, audio: null, status: res.status, code: 'empty_response', message: '' }
    }
    return { ok: true, audio, status: res.status, code: '', message: '' }
  }

  // Csak modell-hibánál lépünk tovább a következő modellre (ilyenkor
  // generálás nem történt, nincs dupla költség). A music_v1 2027. jan. 31-én
  // megszűnik, ezért az újabb modellek vannak elöl.
  const isModelError = (r: MusicResult) =>
    !r.ok && /model/i.test(`${r.code} ${r.message}`) && r.status !== 401 && r.status !== 403

  try {
    const envModel = readEnv('ELEVENLABS_MUSIC_MODEL')
    const models = [
      ...new Set(
        [envModel, 'music_v2_5', 'music_v2', 'music_v1'].filter((m): m is string => Boolean(m)),
      ),
    ]

    let result: MusicResult = { ok: false, audio: null, status: 0, code: '', message: '' }
    for (const model of models) {
      result = await composeWith(model)
      if (result.ok || !isModelError(result)) break
    }

    if (!result.ok || !result.audio) {
      // A részletes hiba a logba kerül; a tagnak csak az ok kategóriája.
      const err = result
      if (
        err.status === 402 ||
        /insufficient|quota|credit|balance|payment/i.test(`${err.code} ${err.message}`)
      ) {
        await fail('Az ElevenLabs egyenleg elfogyott vagy nincs fizetős csomag. Szólj az adminnak!')
      } else if (err.status === 401 || err.status === 403) {
        await fail(
          'A zenekészítés kulcsa nem érvényes vagy nincs hozzá engedély. Szólj az adminnak!',
        )
      } else if (/moderation|content|policy|safety/i.test(`${err.code} ${err.message}`)) {
        await fail('Ezt a zenét az AI nem készítheti el, próbálj más leírást.')
      } else {
        await fail('A zenekészítés nem sikerült. Próbáld újra később, vagy szólj az adminnak.')
      }
      return accepted
    }

    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(resultPath, result.audio, {
        contentType: 'audio/mpeg',
        cacheControl: '604800',
        upsert: true,
      })
    if (uploadError) {
      console.error('[ai-music] Supabase feltöltési hiba:', uploadError.message)
      await fail('A kész zenét nem sikerült elmenteni, próbáld újra.')
    }
  } catch (err) {
    console.error(
      '[ai-music] Váratlan hiba:',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    )
    await fail('A zenekészítés most nem elérhető, próbáld újra kicsit később.')
  }

  return accepted
}
