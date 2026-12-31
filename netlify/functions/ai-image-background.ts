import { createClient } from '@supabase/supabase-js'

/**
 * VYBE AI Segéd képkészítés / képátalakítás — Netlify Background Function.
 *
 * A "-background" utótag miatt a Netlify háttérben futtatja (max 15 perc),
 * így nem ütközik a szinkron function 10 másodperces korlátjába, amit a
 * képkészítés rendszeresen túllépne. A hívó azonnal 202 választ kap.
 *
 * Indítás: src/pages/api/ai-image.ts (hitelesítés + jobId után ide POST-ol).
 * Body JSON: { jobId, prompt, inputPath?, imageBase64?, imageType? }
 * Átalakításhoz a kliens a képet a tárhelyre tölti fel
 * (<userId>/ai-jobs/input-….png), itt service-role klienssel töltjük le —
 * base64 nem utazik a kéréseken át. Az imageBase64 régi tartalék út.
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
  inputPath?: unknown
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
  } catch (err) {
    console.error(
      '[ai-image] Érvénytelen JSON a háttér-függvényben:',
      err instanceof Error ? err.message : String(err),
    )
    return accepted
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId : ''
  const prompt =
    typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS) : ''
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !prompt) {
    console.error('[ai-image] Érvénytelen jobId vagy üres prompt')
    return accepted
  }

  const supabaseUrl = readEnv('PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'SUPABASE_DATABASE_URL')
  const anonKey = readEnv('PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY')
  const serviceKey = readEnv('SUPABASE_SERVICE_ROLE_KEY')
  const apiKey = readEnv('OPENAI_API_KEY')
  if (!supabaseUrl || !anonKey || !serviceKey || !apiKey) {
    console.error(
      '[ai-image] Hiányzó env változó:',
      [
        !supabaseUrl && 'PUBLIC_SUPABASE_URL',
        !anonKey && 'PUBLIC_SUPABASE_ANON_KEY',
        !serviceKey && 'SUPABASE_SERVICE_ROLE_KEY',
        !apiKey && 'OPENAI_API_KEY',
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
    console.error('[ai-image] Hiányzó Authorization token a háttér-függvényben')
    return accepted
  }

  const anon = createClient(supabaseUrl, anonKey)
  const { data: userData, error: userError } = await anon.auth.getUser(accessToken)
  if (userError || !userData.user) {
    console.error('[ai-image] Hitelesítés sikertelen a háttér-függvényben:', userError?.message ?? '')
    return accepted
  }
  const userId = userData.user.id

  const admin = createClient(supabaseUrl, serviceKey)
  const resultPath = `ai-jobs/${userId}/${jobId}.png`
  const errorPath = `ai-jobs/${userId}/${jobId}.error.json`

  const fail = async (message: string) => {
    const { error: failUploadError } = await admin.storage
      .from(BUCKET)
      .upload(errorPath, Buffer.from(JSON.stringify({ error: message }), 'utf-8'), {
        contentType: 'application/json',
        upsert: true,
      })
    if (failUploadError) {
      console.error('[ai-image] error.json feltöltési hiba:', failUploadError.message)
    }
  }

  type OpenAiResult = {
    ok: boolean
    b64: string
    status: number
    code: string
    message: string
  }

  // Egy OpenAI Images hívás; hiba esetén naplózza a státuszt/kódot/üzenetet
  // (kulcsot soha), hogy a Netlify function logban látszódjon az ok.
  const callOpenAi = async (
    label: string,
    url: string,
    init: RequestInit,
  ): Promise<OpenAiResult> => {
    const res = await fetch(url, init)
    const data = (await res.json().catch(() => null)) as {
      data?: { b64_json?: string; url?: string }[]
      error?: { code?: string; message?: string }
    } | null
    if (!res.ok) {
      const code = data?.error?.code ?? ''
      const message = data?.error?.message ?? ''
      console.error(
        `[ai-image] OpenAI hiba (${label}): status=${res.status} code=${code} message=${message}`,
      )
      return { ok: false, b64: '', status: res.status, code, message }
    }
    let b64 = data?.data?.[0]?.b64_json ?? ''
    if (!b64 && data?.data?.[0]?.url) {
      // Egyes modellek (pl. dall-e-2 edits) csak URL-t adnak vissza;
      // letöltjük a képet, hogy ugyanúgy a bucketbe kerülhessen.
      try {
        const imgRes = await fetch(data.data[0].url)
        if (!imgRes.ok) {
          console.error(
            `[ai-image] Kép letöltési hiba (${label}): status=${imgRes.status}`,
          )
          return {
            ok: false,
            b64: '',
            status: imgRes.status,
            code: 'image_download_failed',
            message: '',
          }
        }
        b64 = Buffer.from(await imgRes.arrayBuffer()).toString('base64')
      } catch (err) {
        console.error(
          `[ai-image] Kép letöltési hiba (${label}):`,
          err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        )
        return { ok: false, b64: '', status: res.status, code: 'image_download_failed', message: '' }
      }
    }
    if (!b64) {
      console.error(`[ai-image] OpenAI üres válasz (${label}): status=${res.status}`)
      return { ok: false, b64: '', status: res.status, code: 'empty_response', message: '' }
    }
    return { ok: true, b64, status: res.status, code: '', message: '' }
  }

  const isModeration = (r: OpenAiResult) =>
    !r.ok && (r.code === 'moderation_blocked' || /moderation|safety system/i.test(r.message))

  // A quality paramétert elutasító hiba (pl. unknown_parameter /
  // invalid_value a quality mezőre): ilyenkor ugyanaz a modell
  // quality nélkül is megpróbálandó, mielőtt tovább lépnénk.
  const isQualityError = (r: OpenAiResult) =>
    !r.ok && /quality/i.test(r.message)

  try {
    // Próbálkozási sorrend az ellenőrzött OpenAI fiókban elérhető
    // képmodellekre (gpt-image-1 és dall-e-2/3 „does not exist” hibát ad).
    // Az OPENAI_IMAGE_MODEL env, ha be van állítva, elsőként fut.
    const envModel = readEnv('OPENAI_IMAGE_MODEL')
    const models = [
      ...new Set(
        [
          envModel,
          'gpt-image-2',
          'chatgpt-image-latest',
          'gpt-image-1.5',
          'gpt-image-1',
        ].filter((m): m is string => Boolean(m)),
      ),
    ]

    // Bemeneti kép átalakításhoz: elsődlegesen a tárhelyről töltjük le
    // (inputPath), a régi imageBase64 csak tartalék.
    let bytes: Buffer | null = null
    let imageType = ''
    const inputPath = typeof body.inputPath === 'string' ? body.inputPath : ''
    if (inputPath) {
      const ownPrefixes = [`${userId}/`, `ai-jobs/${userId}/`]
      if (
        inputPath.length > 300 ||
        inputPath.includes('..') ||
        !ownPrefixes.some((prefix) => inputPath.startsWith(prefix))
      ) {
        console.error('[ai-image] Érvénytelen inputPath:', inputPath)
        await fail('Érvénytelen képútvonal.')
        return accepted
      }
      const { data: downloaded, error: downloadError } = await admin.storage
        .from(BUCKET)
        .download(inputPath)
      if (downloadError || !downloaded) {
        console.error(
          '[ai-image] Bemeneti kép letöltési hiba:',
          downloadError?.message ?? 'üres válasz',
          inputPath,
        )
        await fail('A feltöltött képet nem sikerült beolvasni, próbáld újra.')
        return accepted
      }
      bytes = Buffer.from(await downloaded.arrayBuffer())
      const ext = inputPath.split('.').pop()?.toLowerCase() ?? ''
      imageType =
        ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'jpg' || ext === 'jpeg'
              ? 'image/jpeg'
              : downloaded.type
    } else if (typeof body.imageBase64 === 'string' && body.imageBase64) {
      bytes = Buffer.from(body.imageBase64, 'base64')
      imageType = typeof body.imageType === 'string' ? body.imageType : ''
    }

    let result: OpenAiResult
    if (bytes) {
      if (!ALLOWED_TYPES.includes(imageType)) {
        console.error('[ai-image] Nem támogatott képtípus:', imageType)
        await fail('Csak PNG, JPG vagy WEBP képet tudok átalakítani.')
        return accepted
      }
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
        console.error('[ai-image] Bemeneti kép mérete érvénytelen:', bytes.length)
        await fail('A kép túl nagy: legfeljebb 10 MB lehet.')
        return accepted
      }
      const inputBytes = bytes
      const fileName =
        imageType === 'image/png' ? 'kep.png' : imageType === 'image/webp' ? 'kep.webp' : 'kep.jpg'
      // Erős átalakítási utasítás: a nyers (gyakran magyar, rövid) prompttal
      // a modell hajlamos szinte változatlanul visszaadni a képet, túl erős
      // háttér-utasítással viszont a személy tűnhet el róla. Ezért a
      // személy-megőrzés a legerősebb szabály, és csak a háttér változik.
      const editPrompt =
        'Edit this photo. The person in the photo MUST remain in the image, ' +
        'in the foreground, with the same face, pose and clothing, clearly ' +
        'visible and recognizable. Only change the background/scene around ' +
        `the person as instructed: ${prompt}. ` +
        'Do not remove the person. Do not return only the background or ' +
        'only the requested object. Photorealistic, high quality, natural ' +
        'lighting matching the new background.'
      const editWith = (editModel: string, withQuality: boolean) => {
        const upstream = new FormData()
        upstream.append('model', editModel)
        upstream.append(
          'image[]',
          new Blob([new Uint8Array(inputBytes)], { type: imageType }),
          fileName,
        )
        upstream.append('prompt', editPrompt)
        upstream.append('size', '1024x1024')
        if (withQuality) upstream.append('quality', 'high')
        return callOpenAi(
          `edits/${editModel}${withQuality ? '' : ' (quality nélkül)'}`,
          'https://api.openai.com/v1/images/edits',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: upstream,
          },
        )
      }
      result = { ok: false, b64: '', status: 0, code: '', message: '' }
      for (const editModel of models) {
        result = await editWith(editModel, true)
        if (!result.ok && !isModeration(result) && isQualityError(result)) {
          result = await editWith(editModel, false)
        }
        if (result.ok || isModeration(result)) break
      }
    } else {
      const generateWith = (genModel: string, withQuality: boolean) =>
        callOpenAi(
          `generations/${genModel}${withQuality ? '' : ' (quality nélkül)'}`,
          'https://api.openai.com/v1/images/generations',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: genModel,
              prompt,
              size: '1024x1024',
              n: 1,
              ...(withQuality ? { quality: 'medium' } : {}),
            }),
          },
        )
      result = { ok: false, b64: '', status: 0, code: '', message: '' }
      for (const genModel of models) {
        result = await generateWith(genModel, true)
        if (!result.ok && !isModeration(result) && isQualityError(result)) {
          result = await generateWith(genModel, false)
        }
        if (result.ok || isModeration(result)) break
      }
    }

    if (!result.ok) {
      // A részletes hiba a logba kerül; a tagnak csak az ok kategóriája.
      const err = result
      if (isModeration(err)) {
        await fail('Ezt a képet az AI nem készítheti el, próbálj más leírást.')
      } else if (/verif/i.test(err.message)) {
        await fail(
          'A képkészítéshez az adminnak ellenőriznie kell az OpenAI fiókját (szervezeti ellenőrzés). Szólj az adminnak!',
        )
      } else if (
        err.code === 'insufficient_quota' ||
        /insufficient_quota|billing/i.test(err.message)
      ) {
        await fail('Az AI egyenleg elfogyott, szólj az adminnak!')
      } else {
        await fail('A képkészítés nem sikerült. Próbáld újra később, vagy szólj az adminnak.')
      }
      return accepted
    }

    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(resultPath, Buffer.from(result.b64, 'base64'), {
        contentType: 'image/png',
        cacheControl: '604800',
        upsert: true,
      })
    if (uploadError) {
      console.error('[ai-image] Supabase feltöltési hiba:', uploadError.message)
      await fail('A kész képet nem sikerült elmenteni, próbáld újra.')
    }
  } catch (err) {
    console.error(
      '[ai-image] Váratlan hiba:',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    )
    await fail('A képkészítés most nem elérhető, próbáld újra kicsit később.')
  }

  return accepted
}
