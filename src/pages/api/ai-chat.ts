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

const MAX_MESSAGE_CHARS = 1000
const MAX_HISTORY = 10
const MAX_TOKENS = 500

type ChatMessage = { role: 'user' | 'assistant'; content: string }

/**
 * VYBE AI Segéd: OpenAI Chat Completions hívás szerveroldalról.
 * Csak bejelentkezett VYBE-tagnak (Supabase session tokennel).
 * A kulcs kizárólag az OPENAI_API_KEY környezeti változóból jön
 * (Netlify env), soha nem kerül a kódba.
 * Body: { messages: [{ role: 'user' | 'assistant', content: string }] }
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

  let body: { messages?: unknown } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    return json({ error: 'Érvénytelen kérés.' }, 400)
  }

  const raw = Array.isArray(body.messages) ? body.messages : []
  const history: ChatMessage[] = []
  for (const item of raw.slice(-MAX_HISTORY)) {
    if (!item || typeof item !== 'object') continue
    const { role, content } = item as { role?: unknown; content?: unknown }
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') continue
    const text = content.trim().slice(0, MAX_MESSAGE_CHARS)
    if (text) history.push({ role, content: text })
  }
  if (!history.length || history[history.length - 1].role !== 'user') {
    return json({ error: 'Írj egy üzenetet az AI segédnek.' }, 400)
  }

  const model = readEnv('OPENAI_MODEL') ?? 'gpt-4o-mini'

  let res: Response
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: MAX_TOKENS,
        messages: [
          {
            role: 'system',
            content:
              'Te vagy a VYBE AI Segéd, a VYBE közösségi platform barátságos segédje. ' +
              'Magyarul válaszolsz, röviden és érthetően, egyszerű szavakkal. ' +
              'Segítesz a tagoknak ötletekben, szövegekben, kérdésekben. ' +
              'Ha valamit nem tudsz, őszintén megmondod.',
          },
          ...history,
        ],
      }),
    })
  } catch {
    return json({ error: 'Az AI segéd most nem elérhető, próbáld újra kicsit később.' }, 502)
  }

  if (!res.ok) {
    // A részletes hiba (kulcs, egyenleg) nem tartozik a tagra.
    return json(
      { error: 'Az AI segéd most nem tud válaszolni. Próbáld újra később, vagy szólj az adminnak.' },
      502,
    )
  }

  const data = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[]
  } | null
  const reply = data?.choices?.[0]?.message?.content?.trim()
  if (!reply) return json({ error: 'Az AI segéd üres választ adott, próbáld újra.' }, 502)

  return json({ reply })
}

/** Az oldal ezzel ellenőrzi, be van-e kapcsolva az AI segéd. */
export const GET: APIRoute = async () => {
  return json({ configured: Boolean(readEnv('OPENAI_API_KEY')) })
}
