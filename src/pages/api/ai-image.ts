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
 * Body: multipart/form-data — prompt (szöveg), image (opcionális fájl).
 * Válasz: { jobId, resultPath, errorPath }
 */
export const POST: APIRoute = async ({ request }) => {
  if (!readEnv('OPENAI_API_KEY')) {
    return json({ error: 'Az AI segéd még nincs bekapcsolva.', notConfigured: true }, 503)
  }

  const auth = request.headers.get('authorization') ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return json({ error: 'Jelentkezz be az AI segéd használatához.' }, 401)

  const supabase = getSupabase()
  if (!supabase) return json({ error: 'A bejelentkezés nem ellenőrizhető.' }, 503)

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken)
  if (userError || !userData.user) return json({ error: 'A bejelentkezés lejárt, lépj be újra.' }, 401)
  const userId = userData.user.id

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return json({ error: 'Érvénytelen kérés.' }, 400)
  }

  const promptRaw = form.get('prompt')
  const prompt = typeof promptRaw === 'string' ? promptRaw.trim().slice(0, MAX_PROMPT_CHARS) : ''
  if (!prompt) return json({ error: 'Írd le, milyen képet készítsek.' }, 400)

  const imageRaw = form.get('image')
  const image = imageRaw instanceof File && imageRaw.size > 0 ? imageRaw : null
  let imageBase64: string | undefined
  let imageType: string | undefined
  if (image) {
    if (!ALLOWED_TYPES.includes(image.type)) {
      return json({ error: 'Csak PNG, JPG vagy WEBP képet tudok átalakítani.' }, 400)
    }
    if (image.size > MAX_IMAGE_BYTES) {
      return json({ error: 'A kép túl nagy: legfeljebb 10 MB lehet.' }, 400)
    }
    imageBase64 = Buffer.from(await image.arrayBuffer()).toString('base64')
    imageType = image.type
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
      body: JSON.stringify({ jobId, prompt, imageBase64, imageType }),
    })
  } catch {
    return json({ error: 'A képkészítés most nem elérhető, próbáld újra kicsit később.' }, 502)
  }
  if (!startRes.ok) {
    return json({ error: 'A képkészítés nem indult el, próbáld újra kicsit később.' }, 502)
  }

  return json({ jobId, resultPath, errorPath })
}

/** Az oldal ezzel ellenőrzi, be van-e kapcsolva az AI segéd. */
export const GET: APIRoute = async () => {
  return json({ configured: Boolean(readEnv('OPENAI_API_KEY')) })
}
