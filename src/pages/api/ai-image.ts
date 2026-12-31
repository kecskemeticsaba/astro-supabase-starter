import type { APIRoute } from 'astro'
import { createClient } from '@supabase/supabase-js'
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
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']

/**
 * VYBE AI Segéd képkészítés / képátalakítás — indító végpont.
 *
 * A képkészítés tovább tart, mint a Netlify szinkron function 10 mp-es
 * korlátja, ezért itt csak hitelesítünk és elindítjuk a háttér-függvényt
 * (netlify/functions/ai-image-background.ts), ami az eredményt a Supabase
 * Storage 'post-media' bucketbe menti:
 *   ai-jobs/<userId>/<jobId>.png  vagy  .error.json
 * Az oldal a visszaadott resultPath publikus URL-jét pollozza.
 *
 * Body: JSON { prompt, inputPath? } — átalakításhoz a kliens a képet
 * közvetlenül a tárhelyre tölti fel (<userId>/ai-jobs/input-….png), és
 * csak az útvonal utazik; base64 nem megy át a kéréseken (túl nagy volt).
 * Régi multipart/form-data (prompt + image fájl) is működik: ilyenkor az
 * indító tölti fel a képet service-role klienssel a tárhelyre, és a
 * háttér-függvénynek csak az útvonal megy (base64 továbbítása 413-at adott).
 * Válasz: { jobId, resultPath, errorPath }
 */
export const POST: APIRoute = async ({ request }) => {
  if (!readEnv('OPENAI_API_KEY')) {
    console.error('[ai-image] Indítás hiba: OPENAI_API_KEY nincs beállítva')
    return json({ error: 'Az AI segéd még nincs bekapcsolva.', notConfigured: true }, 503)
  }

  const auth = request.headers.get('authorization') ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return json({ error: 'Jelentkezz be az AI segéd használatához.' }, 401)

  const supabase = getSupabase()
  if (!supabase) {
    console.error('[ai-image] Indítás hiba: Supabase kliens nem elérhető')
    return json({ error: 'A bejelentkezés nem ellenőrizhető.' }, 503)
  }

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken)
  if (userError || !userData.user) {
    console.error('[ai-image] Indítás hiba: hitelesítés sikertelen', userError?.message ?? '')
    return json({ error: 'A bejelentkezés lejárt, lépj be újra.' }, 401)
  }
  const userId = userData.user.id

  let prompt = ''
  let inputPath: string | undefined

  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    let body: { prompt?: unknown; inputPath?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch (err) {
      console.error(
        '[ai-image] Indítás hiba: érvénytelen JSON',
        err instanceof Error ? err.message : String(err),
      )
      return json({ error: 'Érvénytelen kérés.' }, 400)
    }
    prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : ''
    if (typeof body.inputPath === 'string' && body.inputPath) {
      inputPath = body.inputPath
    }
  } else {
    // Régi multipart út: a képet itt töltjük fel a tárhelyre, hogy a
    // háttér-függvénynek csak az útvonal menjen (base64 = 413).
    let form: FormData
    try {
      form = await request.formData()
    } catch (err) {
      console.error(
        '[ai-image] Indítás hiba: érvénytelen form-data',
        err instanceof Error ? err.message : String(err),
      )
      return json({ error: 'Érvénytelen kérés.' }, 400)
    }
    const promptRaw = form.get('prompt')
    prompt = typeof promptRaw === 'string' ? promptRaw.trim().slice(0, MAX_PROMPT_CHARS) : ''
    const imageRaw = form.get('image')
    const image = imageRaw instanceof File && imageRaw.size > 0 ? imageRaw : null
    if (image) {
      if (!ALLOWED_TYPES.includes(image.type)) {
        return json({ error: 'Csak PNG, JPG vagy WEBP képet tudok átalakítani.' }, 400)
      }
      if (image.size > MAX_IMAGE_BYTES) {
        return json({ error: 'A kép túl nagy: legfeljebb 10 MB lehet.' }, 400)
      }
      const supabaseUrl = readEnv('PUBLIC_SUPABASE_URL')
      const serviceKey = readEnv('SUPABASE_SERVICE_ROLE_KEY')
      if (!supabaseUrl || !serviceKey) {
        console.error(
          '[ai-image] Indítás hiba: hiányzó env a képfeltöltéshez:',
          [!supabaseUrl && 'PUBLIC_SUPABASE_URL', !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY']
            .filter(Boolean)
            .join(', '),
        )
        return json({ error: 'A kép feltöltése nem sikerült, próbáld újra.' }, 503)
      }
      const ext = image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg'
      const uploadPath = `${userId}/ai-jobs/input-${Date.now()}.${ext}`
      const admin = createClient(supabaseUrl, serviceKey)
      const { error: uploadError } = await admin.storage
        .from('post-media')
        .upload(uploadPath, Buffer.from(await image.arrayBuffer()), {
          contentType: image.type,
          upsert: true,
        })
      if (uploadError) {
        console.error(
          '[ai-image] Bemeneti kép feltöltése sikertelen:',
          uploadError.message,
          `path=${uploadPath}`,
        )
        return json({ error: 'A kép feltöltése nem sikerült, próbáld újra.' }, 502)
      }
      inputPath = uploadPath
    }
  }

  if (!prompt) return json({ error: 'Írd le, milyen képet készítsek.' }, 400)

  if (inputPath) {
    // Csak a hívó saját mappájából olvashat a háttér-függvény.
    const ownPrefixes = [`${userId}/`, `ai-jobs/${userId}/`]
    if (
      inputPath.length > 300 ||
      inputPath.includes('..') ||
      !ownPrefixes.some((prefix) => inputPath!.startsWith(prefix))
    ) {
      console.error('[ai-image] Indítás hiba: érvénytelen inputPath', inputPath)
      return json({ error: 'Érvénytelen képútvonal.' }, 400)
    }
  }

  const jobId = crypto.randomUUID()
  const resultPath = `ai-jobs/${userId}/${jobId}.png`
  const errorPath = `ai-jobs/${userId}/${jobId}.error.json`

  // A háttér-függvény azonnal 202-vel válaszol, a munka utána fut.
  const origin = new URL(request.url).origin
  let startRes: Response
  try {
    startRes = await fetch(`${origin}/.netlify/functions/ai-image-background`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ jobId, prompt, inputPath }),
    })
  } catch (err) {
    console.error(
      '[ai-image] Háttér-függvény indítása sikertelen (hálózat):',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    )
    return json({ error: 'A képkészítés most nem elérhető, próbáld újra kicsit később.' }, 502)
  }
  if (!startRes.ok) {
    const detail = await startRes.text().catch(() => '')
    console.error(
      `[ai-image] Háttér-függvény indítása sikertelen: status=${startRes.status} body=${detail.slice(0, 300)}`,
    )
    return json({ error: 'A képkészítés nem indult el, próbáld újra kicsit később.' }, 502)
  }

  return json({ jobId, resultPath, errorPath })
}

/** Az oldal ezzel ellenőrzi, be van-e kapcsolva az AI segéd. */
export const GET: APIRoute = async () => {
  return json({ configured: Boolean(readEnv('OPENAI_API_KEY')) })
}
