import { getSupabase } from './database'
import type { Database } from '../../supabase/types'

export type Profile = Database['public']['Tables']['profiles']['Row']
export type Post = Database['public']['Tables']['posts']['Row']
export type Group = Database['public']['Tables']['groups']['Row']

export interface PostWithAuthor extends Post {
  author: Profile | null
  group: Pick<Group, 'id' | 'name' | 'slug'> | null
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

export function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('hu-HU', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

// A tulajdonos kérésére elrejtett, korábban feltöltött VYBE-zenék:
// nem törlődnek, csak nem jelennek meg a felületeken.
function hideVybeMusic(posts: PostWithAuthor[]): PostWithAuthor[] {
  return posts.filter(
    (post) => !(post.media_type === 'audio' && /^VYBE\s*[–-]/.test(post.content ?? '')),
  )
}

const POST_SELECT =
  '*, author:profiles!posts_author_id_fkey(*), group:groups!posts_group_id_fkey(id, name, slug)'

export async function fetchFeed(limit = 50): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .is('group_id', null)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('Hírfolyam betöltése nem sikerült:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

export async function fetchPostsByAuthor(authorId: string): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .eq('author_id', authorId)
    .order('created_at', { ascending: false })
  if (error) {
    console.error('Bejegyzések betöltése nem sikerült:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

export async function fetchPostsByGroup(groupId: string): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .eq('group_id', groupId)
    .order('created_at', { ascending: false })
  if (error) {
    console.error('Csoport bejegyzései nem tölthetők be:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

export async function fetchProfileByUsername(username: string): Promise<Profile | null> {
  const supabase = getSupabase()
  if (!supabase) return null
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('username', username.toLowerCase())
    .single()
  if (error) return null
  return data
}

export async function fetchProfileById(id: string): Promise<Profile | null> {
  const supabase = getSupabase()
  if (!supabase) return null
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).single()
  if (error) return null
  return data
}

export async function fetchFollowCounts(userId: string): Promise<{ followers: number; following: number }> {
  const supabase = getSupabase()
  if (!supabase) return { followers: 0, following: 0 }
  const [followers, following] = await Promise.all([
    supabase.from('follows').select('follower_id', { count: 'exact', head: true }).eq('following_id', userId),
    supabase.from('follows').select('following_id', { count: 'exact', head: true }).eq('follower_id', userId),
  ])
  return { followers: followers.count ?? 0, following: following.count ?? 0 }
}

export async function fetchGroups(): Promise<Group[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('groups')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) {
    console.error('Csoportok betöltése nem sikerült:', error)
    return []
  }
  return data ?? []
}

export async function fetchGroupBySlug(slug: string): Promise<Group | null> {
  const supabase = getSupabase()
  if (!supabase) return null
  const { data, error } = await supabase.from('groups').select('*').eq('slug', slug).single()
  if (error) return null
  return data
}

export async function fetchGroupMemberCount(groupId: string): Promise<number> {
  const supabase = getSupabase()
  if (!supabase) return 0
  const { count } = await supabase
    .from('group_members')
    .select('user_id', { count: 'exact', head: true })
    .eq('group_id', groupId)
  return count ?? 0
}

/** Csak egy adott médiatípusú bejegyzések (videó / hang), legújabb elöl. */
export async function fetchPostsByMediaType(mediaType: 'video' | 'audio' | 'image', limit = 50): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .eq('media_type', mediaType)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('Média-bejegyzések betöltése nem sikerült:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

/**
 * Média-bejegyzések feltöltött fájllal VAGY megosztott linkkel
 * (pl. Zene: hangfájl vagy YouTube-link; Videók: videófájl vagy TikTok-link).
 */
export async function fetchPostsByMediaTypeOrLink(
  mediaType: 'video' | 'audio',
  linkDomains: string[],
  limit = 50,
): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const conditions = [
    `media_type.eq.${mediaType}`,
    ...linkDomains.map((domain) => `content.ilike.*${domain}*`),
  ]
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .or(conditions.join(','))
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('Média-bejegyzések betöltése nem sikerült:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

/** Trendek: a legkedveltebb bejegyzések elöl. */
export async function fetchTrendingPosts(limit = 50): Promise<PostWithAuthor[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT)
    .order('likes_count', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('Trendek betöltése nem sikerült:', error)
    return []
  }
  return hideVybeMusic((data ?? []) as unknown as PostWithAuthor[])
}

/** Közösség: az összes tag profilja. */
export async function fetchMembers(): Promise<Profile[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('created_at', { ascending: true })
  if (error) {
    console.error('Taglista betöltése nem sikerült:', error)
    return []
  }
  return data ?? []
}

export interface MemberPoints {
  profile: Profile
  postCount: number
  likesReceived: number
  points: number
}

/**
 * VYBE pontok: belső pontrendszer valódi adatokból.
 * Saját bejegyzés = 10 pont, kapott kedvelés = 1 pont.
 * Nem kriptó, nem vásárolható.
 */
export async function fetchPointsLeaderboard(): Promise<MemberPoints[]> {
  const supabase = getSupabase()
  if (!supabase) return []
  const [profilesRes, postsRes] = await Promise.all([
    supabase.from('profiles').select('*'),
    supabase.from('posts').select('author_id, likes_count'),
  ])
  if (profilesRes.error || postsRes.error) {
    console.error('Pontok számítása nem sikerült:', profilesRes.error ?? postsRes.error)
    return []
  }
  const stats = new Map<string, { postCount: number; likesReceived: number }>()
  for (const post of postsRes.data ?? []) {
    const entry = stats.get(post.author_id) ?? { postCount: 0, likesReceived: 0 }
    entry.postCount += 1
    entry.likesReceived += post.likes_count ?? 0
    stats.set(post.author_id, entry)
  }
  return (profilesRes.data ?? [])
    .map((profile) => {
      const entry = stats.get(profile.id) ?? { postCount: 0, likesReceived: 0 }
      return {
        profile,
        postCount: entry.postCount,
        likesReceived: entry.likesReceived,
        points: entry.postCount * 10 + entry.likesReceived,
      }
    })
    .sort((a, b) => b.points - a.points)
}
