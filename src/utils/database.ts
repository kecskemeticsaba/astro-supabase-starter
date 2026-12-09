import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../supabase/types'

// Env names: the starter used SUPABASE_DATABASE_URL for the project URL.
// We also accept the clearer SUPABASE_URL, and the PUBLIC_ variants so the
// same values work in the browser. Never crash when nothing is set.
function readEnv(name: string): string | undefined {
  const v = (import.meta.env as Record<string, string | undefined>)[name]
  return v && v.trim() !== '' ? v : undefined
}

export const supabaseUrl =
  readEnv('PUBLIC_SUPABASE_URL') ??
  readEnv('SUPABASE_URL') ??
  readEnv('SUPABASE_DATABASE_URL')

export const supabaseAnonKey =
  readEnv('PUBLIC_SUPABASE_ANON_KEY') ?? readEnv('SUPABASE_ANON_KEY')

export function isSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl && supabaseAnonKey)
}

let cached: SupabaseClient<Database> | null = null

export function getSupabase(): SupabaseClient<Database> | null {
  if (!supabaseUrl || !supabaseAnonKey) return null
  if (!cached) cached = createClient<Database>(supabaseUrl, supabaseAnonKey)
  return cached
}

// Backwards-compatible export used by the original starter pages.
// Null when Supabase is not configured — pages must check for that.
export const supabase: SupabaseClient<Database> | null = getSupabase()
