import type { APIRoute } from 'astro'
import { getSupabase } from '../../utils/database'
import { createAccessToken, liveKitConfig } from '../../utils/livekit'

export const prerender = false

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/**
 * Élő adás belépőtoken kérése.
 * Csak bejelentkezett VYBE-felhasználónak (Supabase session tokennel).
 * Body: { room?: string, publish?: boolean, battle?: boolean }
 */
export const POST: APIRoute = async ({ request }) => {
  const cfg = liveKitConfig()
  if (!cfg) return json({ error: 'Az élő adás még nincs beállítva a szerveren.' }, 503)

  const auth = request.headers.get('authorization') ?? ''
  const accessToken = auth.replace(/^Bearer\s+/i, '')
  if (!accessToken) return json({ error: 'Jelentkezz be az élő adáshoz.' }, 401)

  const supabase = getSupabase()
  if (!supabase) return json({ error: 'A bejelentkezés nem ellenőrizhető.' }, 503)

  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken)
  if (userError || !userData.user) return json({ error: 'A bejelentkezés lejárt, lépj be újra.' }, 401)

  const { data: profile } = await supabase
    .from('profiles')
    .select('username, display_name')
    .eq('id', userData.user.id)
    .single()

  const username =
    profile?.username ??
    (userData.user.email ?? 'felhasznalo').split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').toLowerCase()
  const displayName = profile?.display_name ?? username

  let body: { room?: string; publish?: boolean; battle?: boolean } = {}
  try {
    body = (await request.json()) as typeof body
  } catch {
    body = {}
  }

  const publish = body.publish === true
  let room = typeof body.room === 'string' ? body.room.trim() : ''
  if (!room) {
    room = body.battle
      ? `parbaj-${username}--${Math.random().toString(36).slice(2, 8)}`
      : `vybe-${username}`
  }
  if (!/^(vybe|parbaj)-[A-Za-z0-9_.-]+$/.test(room)) {
    return json({ error: 'Érvénytelen szobanév.' }, 400)
  }

  const token = createAccessToken({ identity: username, name: displayName, room, canPublish: publish })
  if (!token) return json({ error: 'Az élő adás még nincs beállítva a szerveren.' }, 503)

  return json({ token, url: cfg.url, room, identity: username, name: displayName, publish })
}
