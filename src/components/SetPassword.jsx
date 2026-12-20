import { useState } from 'react'
import { supabase } from '../lib/supabase.js'

// Shown after a Forgot password link opens the app (2026-12-20). The link has
// already signed the person in, for this one purpose; this saves the new
// password and then lets them into their shelf. ⚠ Draft wording.
const MIN_LENGTH = 8

export default function SetPassword({ onDone }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (password.length < MIN_LENGTH) {
      setError(`Use at least ${MIN_LENGTH} characters.`)
      return
    }
    if (password !== again) {
      setError('The two passwords don’t match.')
      return
    }
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) {
      setError(`Not saved: ${error.message}`)
      return
    }
    onDone()
  }

  return (
    <div className="centre">
      <form className="card login" onSubmit={handleSubmit}>
        <h1>The Shelf</h1>
        <p className="muted">Choose a new password.</p>

        <label htmlFor="new-password">New password</label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        <label htmlFor="new-password-again">The same again</label>
        <input
          id="new-password-again"
          type="password"
          autoComplete="new-password"
          required
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />

        {error && <p className="error" role="alert">{error}</p>}

        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </div>
  )
}
