import { createClient } from '@supabase/supabase-js'

/**
 * VYBE AI Segéd képkészítés / képátalakítás — Netlify Background Function.
 *
 * A "-background" utótag miatt a Netlify háttérben futtatja (max 15 perc),
 * így nem ütközik a szinkron function 10 másodperces korlátjába, amit a
 * képkészítés rendszeresen túllépne. A hívó azonnal 202 választ kap.
 *
 * Indítás: src/pages/api/ai-image.ts (hitelesítés + jobId után ide POST-ol).
 * Body JSON: { jobId, prompt, imageBase64?, imageType? }
 * Header: Authorization: Bearer <Supabase session token>
 *
 * Eredmény a Supabase Storage 'post-media' bucketbe kerül:
 *   siker: ai-jobs/<userId>/<jobId>.png
 *   hiba:  ai-jobs/<userId>/<jobId>.error.json  { error: 'magyar üzenet' }
 * Az ai-seged oldal ezeket a publikus URL-eket pollozza.
 *
 * Kulcsok kizárólag Netlify env-ből: OPENAI_API_KEY,
 * PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 */

const MAX_PROMPT_CHARS = 1000
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']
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
  imageBase64?: unknown
  imageType?: unknown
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
  } catch {
    return accepted
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId : ''
  const prompt =
    typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : ''
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !prompt) return accepted

  const supabaseUrl = readEnv('PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'SUPABASE_DATABASE_URL')
  const anonKey = readEnv('PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY')
  const serviceKey = readEnv('SUPABASE_SERVICE_ROLE_KEY')
  const apiKey = readEnv('OPENAI_API_KEY')
  if (!supabaseUrl || !anonKey || !serviceKey || !apiKey) return accepted

  // Hitelesítés: a token tulajdonosa határozza meg a célmappát is,
  // így senki nem írhat más felhasználó ai-jobs mappájába.
  const auth = event.headers.authorization ?? event.headers.Authorization ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return accepted

  const anon = createClient(supabaseUrl, anonKey)
  const { data: userData, error: userError } = await anon.auth.getUser(accessToken)
  if (userError || !userData.user) return accepted
  const userId = userData.user.id

  const admin = createClient(supabaseUrl, serviceKey)
  const resultPath = `ai-jobs/${userId}/${jobId}.png`
  const errorPath = `ai-jobs/${userId}/${jobId}.error.json`

  const fail = async (message: string) => {
    await admin.storage
      .from(BUCKET)
      .upload(errorPath, Buffer.from(JSON.stringify({ error: message }), 'utf-8'), {
        contentType: 'application/json',
        upsert: true,
      })
      .catch(() => undefined)
  }

  try {
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : ''
    const imageType = typeof body.imageType === 'string' ? body.imageType : ''
    const model = readEnv('OPENAI_IMAGE_MODEL') ?? 'gpt-image-1'

    let res: Response
    if (imageBase64) {
      if (!ALLOWED_TYPES.includes(imageType)) {
        await fail('Csak PNG, JPG vagy WEBP képet tudok átalakítani.')
        return accepted
      }
      const bytes = Buffer.from(imageBase64, 'base64')
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
        await fail('A kép túl nagy: legfeljebb 10 MB lehet.')
        return accepted
      }
      const upstream = new FormData()
      upstream.append('model', model)
      upstream.append(
        'image[]',
        new Blob([new Uint8Array(bytes)], { type: imageType }),
        imageType === 'image/png' ? 'kep.png' : imageType === 'image/webp' ? 'kep.webp' : 'kep.jpg',
      )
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

    const data = (await res.json().catch(() => null)) as {
      data?: { b64_json?: string }[]
      error?: { code?: string; message?: string }
    } | null

    if (!res.ok) {
      // A részletes hiba (kulcs, egyenleg) nem tartozik a tagra,
      // csak a tartalom-moderációt jelezzük általánosan.
      const code = data?.error?.code ?? ''
      const message = data?.error?.message ?? ''
      if (code === 'moderation_blocked' || /moderation|safety system/i.test(message)) {
        await fail('Ezt a képet az AI nem készítheti el, próbálj más leírást.')
      } else {
        await fail('A képkészítés nem sikerült. Próbáld újra később, vagy szólj az adminnak.')
      }
      return accepted
    }

    const b64 = data?.data?.[0]?.b64_json
    if (!b64) {
      await fail('Az AI nem adott vissza képet, próbáld újra.')
      return accepted
    }

    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(resultPath, Buffer.from(b64, 'base64'), {
        contentType: 'image/png',
        cacheControl: '604800',
        upsert: true,
      })
    if (uploadError) {
      await fail('A kész képet nem sikerült elmenteni, próbáld újra.')
    }
  } catch {
    await fail('A képkészítés most nem elérhető, próbáld újra kicsit később.')
  }

  return accepted
}
