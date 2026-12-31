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
 * VYBE AI Segéd képkészítés / képátalakítás: OpenAI Images hívás
 * szerveroldalról. Csak bejelentkezett VYBE-tagnak (Supabase session
 * tokennel). A kulcs kizárólag az OPENAI_API_KEY környezeti változóból
 * jön (Netlify env), soha nem kerül a kódba.
 * Body: multipart/form-data — prompt (szöveg), image (opcionális fájl).
 * Kép nélkül új kép készül (generations), képpel átalakítás (edits).
 * Válasz: { image: 'data:image/png;base64,...' }
 */
export const POST: APIRoute = async ({ request }) => {
  const apiKey = readEnv('OPENAI_API_KEY')
  if (!apiKey) {
    return json({ error: 'Az AI segéd még nincs bekapcsolva.', notConfigured: true }, 503)
  }

  const auth = request.headers.get('authorization') ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return json({ error: 'Jelentkezz be az AI segéd használatához.' }, 401)

  const supabase = getSupabase()
  if (!supabase) return json({ error: 'A bejelentkezés nem ellenőrizhető.' }, 503)

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken)
  if (userError || !userData.user) return json({ error: 'A bejelentkezés lejárt, lépj be újra.' }, 401)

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
  if (image) {
    if (!ALLOWED_TYPES.includes(image.type)) {
      return json({ error: 'Csak PNG, JPG vagy WEBP képet tudok átalakítani.' }, 400)
    }
    if (image.size > MAX_IMAGE_BYTES) {
      return json({ error: 'A kép túl nagy: legfeljebb 10 MB lehet.' }, 400)
    }
  }

  const model = readEnv('OPENAI_IMAGE_MODEL') ?? 'gpt-image-1'

  let res: Response
  try {
    if (image) {
      const upstream = new FormData()
      upstream.append('model', model)
      upstream.append('image[]', image, image.name || 'kep.png')
      upstream.append('prompt', prompt)
      upstream.append('size', '1024x1024')
      upstream.append('quality', 'medium')
      res = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: upstream,
      })
    } else {
      res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          prompt,
          size: '1024x1024',
          quality: 'medium',
          n: 1,
        }),
      })
    }
  } catch {
    return json({ error: 'A képkészítés most nem elérhető, próbáld újra kicsit később.' }, 502)
  }

  const data = (await res.json().catch(() => null)) as {
    data?: { b64_json?: string }[]
    error?: { code?: string; message?: string; type?: string }
  } | null

  if (!res.ok) {
    // A részletes hiba (kulcs, egyenleg) nem tartozik a tagra,
    // csak a tartalom-moderációt jelezzük általánosan.
    const code = data?.error?.code ?? ''
    const message = data?.error?.message ?? ''
    if (code === 'moderation_blocked' || /moderation|safety system/i.test(message)) {
      return json({ error: 'Ezt a képet az AI nem készítheti el, próbálj más leírást.' }, 400)
    }
    return json(
      { error: 'A képkészítés nem sikerült. Próbáld újra később, vagy szólj az adminnak.' },
      502,
    )
  }

  const b64 = data?.data?.[0]?.b64_json
  if (!b64) return json({ error: 'Az AI nem adott vissza képet, próbáld újra.' }, 502)

  return json({ image: `data:image/png;base64,${b64}` })
}

/** Az oldal ezzel ellenőrzi, be van-e kapcsolva az AI segéd. */
export const GET: APIRoute = async () => {
  return json({ configured: Boolean(readEnv('OPENAI_API_KEY')) })
}
