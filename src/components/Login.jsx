import { useState } from 'react'
import { supabase } from '../lib/supabase.js'

// Public signup is turned off, so this is a sign-in form only — there is
// deliberately no "create account" path. Accounts are made by hand.
//
// Forgot password (2026-12-20, for the beta): asks for the email and sends a
// link that opens the app, which then asks for a new password (SetPassword).
// The answer is the same whether or not the address has an account, so the
// form never tells a stranger who uses the app. ⚠ Draft wording.
//
// ⚠ Supabase's built-in email only reaches the project's own team. Until a
// custom email sender (SMTP) is set up in the dashboard, the link reaches
// nobody else — see HANDOFF.md in the-shelf-data.
export default function Login() {
  const [mode, setMode] = useState('signin') // 'signin' | 'forgot' | 'sent'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    // On success the auth listener in App swaps this screen out, so there is
    // nothing to do here but surface a failure honestly.
    if (error) {
      setError(error.message)
      setBusy(false)
    }
  }

  async function handleForgot(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}`,
    })
    setBusy(false)
    // Only a failure to send at all is shown (too many tries, no network).
    if (error) {
      setError(error.message)
      return
    }
    setMode('sent')
  }

  function switchTo(next) {
    setError(null)
    setMode(next)
  }

  if (mode === 'sent') {
    return (
      <div className="centre">
        <div className="card login">
          <h1>The Shelf</h1>
          <p>
            If {email.trim()} has an account, an email with a link to choose a new password is on
            its way. It can take a few minutes, and may land in spam.
          </p>
          <button type="button" onClick={() => switchTo('signin')}>
            Back to sign in
          </button>
        </div>
      </div>
    )
  }

  if (mode === 'forgot') {
    return (
      <div className="centre">
        <form className="card login" onSubmit={handleForgot}>
          <h1>The Shelf</h1>
          <p className="muted">Enter your email and we’ll send a link to choose a new password.</p>

          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          {error && <p className="error" role="alert">{error}</p>}

          <button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send the link'}
          </button>
          <button type="button" className="ghost" onClick={() => switchTo('signin')}>
            Back to sign in
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="centre">
      <form className="card login" onSubmit={handleSubmit}>
        <h1>The Shelf</h1>
        <p className="muted">Sign in to see the collection.</p>

        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />

        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        {error && <p className="error" role="alert">{error}</p>}

        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <button type="button" className="ghost" onClick={() => switchTo('forgot')}>
          Forgot password?
        </button>
      </form>
    </div>
  )
}
