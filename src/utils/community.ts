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
  return (data ?? []) as unknown as PostWithAuthor[]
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
  return (data ?? []) as unknown as PostWithAuthor[]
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
  return (data ?? []) as unknown as PostWithAuthor[]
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
