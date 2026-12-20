import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  // Fail loudly at startup rather than showing an empty shelf later. A blank
  // collection and a missing configuration must never look the same.
  throw new Error(
    'Supabase configuration is missing. VITE_SUPABASE_URL and ' +
      'VITE_SUPABASE_ANON_KEY must be set at build time (see .env).',
  )
}

// Read before the client clears the address: did this page open from a
// Forgot password link? The PASSWORD_RECOVERY event can fire before the app
// has started listening, so App also starts from this.
export const openedFromRecoveryLink =
  typeof window !== 'undefined' && /(^|[#&])type=recovery(&|$)/.test(window.location.hash)

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // On since 2026-12-20, for Forgot password: the emailed link opens the
    // app with a one-time sign-in in the address, which the library reads
    // and announces as PASSWORD_RECOVERY (App then asks for a new password).
    detectSessionInUrl: true,
  },
})
