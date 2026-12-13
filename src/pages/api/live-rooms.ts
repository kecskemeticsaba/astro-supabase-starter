import type { APIRoute } from 'astro'
import { listLiveRooms } from '../../utils/livekit'

export const prerender = false

/** Aktív élő adások és párbajok listája. */
export const GET: APIRoute = async () => {
  const rooms = await listLiveRooms()
  if (rooms === null) {
    return new Response(JSON.stringify({ error: 'Az élő adás még nincs beállítva a szerveren.', rooms: [] }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return new Response(JSON.stringify({ rooms }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
