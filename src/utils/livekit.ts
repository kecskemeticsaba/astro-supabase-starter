/**
 * LiveKit szerveroldali segédfüggvények (csak szerveren fut!).
 * A kulcsok Netlify környezeti változókból jönnek:
 * LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET.
 * A titok soha nem kerül a böngészőbe — csak aláírt tokenek.
 */
import { createHmac } from 'node:crypto'

function readEnv(name: string): string | undefined {
  const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined
  const fromMeta = (import.meta.env as Record<string, string | undefined>)?.[name]
  const v = fromProcess ?? fromMeta
  return v && v.trim() !== '' ? v.trim() : undefined
}

export function liveKitConfig(): { url: string; apiKey: string; apiSecret: string } | null {
  const url = readEnv('LIVEKIT_URL')
  const apiKey = readEnv('LIVEKIT_API_KEY')
  const apiSecret = readEnv('LIVEKIT_API_SECRET')
  if (!url || !apiKey || !apiSecret) return null
  return { url, apiKey, apiSecret }
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = base64url(JSON.stringify(payload))
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${signature}`
}

export interface TokenOptions {
  identity: string
  name: string
  room: string
  canPublish: boolean
}

/** Rövid életű belépőtoken egy LiveKit szobába. */
export function createAccessToken(opts: TokenOptions): string | null {
  const cfg = liveKitConfig()
  if (!cfg) return null
  const now = Math.floor(Date.now() / 1000)
  return signJwt(
    {
      iss: cfg.apiKey,
      sub: opts.identity,
      name: opts.name,
      nbf: now - 10,
      exp: now + 2 * 60 * 60,
      video: {
        room: opts.room,
        roomJoin: true,
        canPublish: opts.canPublish,
        canSubscribe: true,
        canPublishData: true,
      },
    },
    cfg.apiSecret,
  )
}

export interface LiveRoom {
  room: string
  host: string
  kind: 'elo' | 'parbaj'
  participants: number
  publishers: number
}

/** Aktív VYBE élő szobák listája a LiveKit RoomService API-n keresztül. */
export async function listLiveRooms(): Promise<LiveRoom[] | null> {
  const cfg = liveKitConfig()
  if (!cfg) return null
  const now = Math.floor(Date.now() / 1000)
  const token = signJwt(
    { iss: cfg.apiKey, sub: 'vybe-server', nbf: now - 10, exp: now + 60, video: { roomList: true } },
    cfg.apiSecret,
  )
  const host = cfg.url.replace(/^wss?:\/\//, '')
  const res = await fetch(`https://${host}/twirp/livekit.RoomService/ListRooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  })
  if (!res.ok) {
    console.error('LiveKit ListRooms hiba:', res.status)
    return null
  }
  const data = (await res.json()) as {
    rooms?: Array<{ name: string; num_participants?: number; num_publishers?: number }>
  }
  return (data.rooms ?? [])
    .filter((r) => r.name.startsWith('vybe-') || r.name.startsWith('parbaj-'))
    .map((r) => ({
      room: r.name,
      kind: r.name.startsWith('parbaj-') ? ('parbaj' as const) : ('elo' as const),
      host: r.name.replace(/^(vybe|parbaj)-/, '').split('--')[0],
      participants: r.num_participants ?? 0,
      publishers: r.num_publishers ?? 0,
    }))
    .filter((r) => r.publishers > 0)
}
