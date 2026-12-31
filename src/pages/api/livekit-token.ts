import type { APIRoute } from 'astro'
import { getSupabase } from '../../utils/database'
import { createAccessToken, liveKitConfig } from '../../utils/livekit'
import { publicDisplayName } from '../../utils/privacy'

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

  // Adatvédelem: profil nélküli usernél sem az e-mailből képezzük a nevet.
  const username = profile?.username ?? `vybe_${userData.user.id.slice(0, 8)}`
  const displayName = publicDisplayName(profile?.display_name, username)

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

  // Közvetíteni csak a saját szobádban lehet; párbajba ellenfélként
  // csak kölcsönös követők léphetnek be egymáshoz.
  if (publish) {
    if (room.startsWith('vybe-') && room !== `vybe-${username}`) {
      // Multi-guest: vendégként csak kölcsönös követő közvetíthet a
      // házigazda élő adásában (ugyanaz a szabály, mint a párbajnál).
      const hostUsername = room.slice('vybe-'.length)
      const { data: host } = await supabase
        .from('profiles')
        .select('id, username')
        .eq('username', hostUsername)
        .single()
      if (!host) return json({ error: 'Az élő adás házigazdája nem található.' }, 404)
      const { data: followRows } = await supabase
        .from('follows')
        .select('follower_id, following_id')
        .or(
          `and(follower_id.eq.${userData.user.id},following_id.eq.${host.id}),` +
            `and(follower_id.eq.${host.id},following_id.eq.${userData.user.id})`,
        )
      const mutual =
        (followRows ?? []).some(
          (r) => r.follower_id === userData.user.id && r.following_id === host.id,
        ) &&
        (followRows ?? []).some(
          (r) => r.follower_id === host.id && r.following_id === userData.user.id,
        )
      if (!mutual) {
        return json(
          {
            error: `Vendégként csak kölcsönös követők csatlakozhatnak az élő adáshoz. Kövessétek be egymást @${hostUsername} felhasználóval!`,
          },
          403,
        )
      }
    }
    if (room.startsWith('parbaj-')) {
      const hostPart = room.slice('parbaj-'.length)
      const hostUsername = hostPart.includes('--')
        ? hostPart.slice(0, hostPart.lastIndexOf('--'))
        : hostPart
      if (hostUsername !== username) {
        const { data: host } = await supabase
          .from('profiles')
          .select('id, username')
          .eq('username', hostUsername)
          .single()
        if (!host) return json({ error: 'A párbaj házigazdája nem található.' }, 404)

        const { data: followRows } = await supabase
          .from('follows')
          .select('follower_id, following_id')
          .or(
            `and(follower_id.eq.${userData.user.id},following_id.eq.${host.id}),` +
              `and(follower_id.eq.${host.id},following_id.eq.${userData.user.id})`,
          )
        const iFollowHost = (followRows ?? []).some(
          (r) => r.follower_id === userData.user.id && r.following_id === host.id,
        )
        const hostFollowsMe = (followRows ?? []).some(
          (r) => r.follower_id === host.id && r.following_id === userData.user.id,
        )
        if (!iFollowHost) {
          return json(
            {
              error: `Csak követők párbajozhatnak egymással. Előbb kövesd be: @${hostUsername} (Közösség menü vagy a profilja), utána csatlakozhatsz.`,
            },
            403,
          )
        }
        if (!hostFollowsMe) {
          return json(
            {
              error: `Csak kölcsönös követők párbajozhatnak. @${hostUsername} még nem követ vissza – kérd meg, hogy kövessen be téged is.`,
            },
            403,
          )
        }
      }
    }
  }

  const token = createAccessToken({ identity: username, name: displayName, room, canPublish: publish })
  if (!token) return json({ error: 'Az élő adás még nincs beállítva a szerveren.' }, 503)

  return json({ token, url: cfg.url, room, identity: username, name: displayName, publish })
}
