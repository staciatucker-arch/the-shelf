import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBackToClose } from './useBackToClose.js'
import { supabase } from '../lib/supabase.js'
import StatsBar from './StatsBar.jsx'

/**
 * What the person icon opens (Stacia, 2026-11-14): who is signed in, the
 * money line, and Sign out. Trigger-warning settings will live here too once
 * step 9 is built — they are each person's own.
 *
 * Closes on a tap outside it or Escape.
 */
export default function UserMenu({
  email,
  stats,
  triggerCount = null,
  onTriggers,
  shareSettings = null,
  otherNames = [],
  onShareSettings,
  onSignOut,
  onClose,
}) {
  const ref = useRef(null)

  useEffect(() => {
    function onPointer(e) {
      // The icon that opened it toggles it itself; ignore taps on it here.
      if (e.target.closest?.('.user-button')) return
      // The feedback sheet is drawn outside the menu but belongs to it.
      if (e.target.closest?.('.feedback-sheet')) return
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    function onKey(e) {
      if (e.key === 'Escape' && !document.querySelector('.feedback-sheet')) onClose()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div className="user-menu" ref={ref} role="dialog" aria-label="Account">
      <p className="muted user-email">{email}</p>
      {/* Section labels: Stacia's wording, 2026-11-21. */}
      {stats && (
        <>
          <h3 className="group-label menu-label">Collection Value</h3>
          <StatsBar stats={stats} />
        </>
      )}
      {onTriggers && <h3 className="group-label menu-label">Trigger Warnings</h3>}
      {/* ⚠ Draft wording (2026-11-15). */}
      {onTriggers && (
        <button type="button" className="ghost menu-triggers" onClick={onTriggers}>
          <span>Your triggers</span>
          <span className="muted">
            {triggerCount == null ? '' : `${triggerCount} chosen`} ›
          </span>
        </button>
      )}
      {/* Whose ratings a share carries (Stacia, 2026-11-21): mine on and
          the others' off to start, each person's own choice, remembered on
          this phone. ⚠ Draft wording. */}
      {shareSettings && onShareSettings && (
        <>
          <h3 className="group-label menu-label">Sharing</h3>
          <label className="check-item menu-check">
            <input
              type="checkbox"
              checked={shareSettings.includeMine}
              onChange={(e) => onShareSettings({ ...shareSettings, includeMine: e.target.checked })}
            />
            Include my rating
          </label>
          {otherNames.length > 0 && (
            <label className="check-item menu-check">
              <input
                type="checkbox"
                checked={shareSettings.includeOthers}
                onChange={(e) => onShareSettings({ ...shareSettings, includeOthers: e.target.checked })}
              />
              Include {otherNames.join(' and ')}’s {otherNames.length > 1 ? 'ratings' : 'rating'}
            </label>
          )}
        </>
      )}
      <FeedbackBox />
      <button type="button" className="ghost" onClick={onSignOut}>
        Sign out
      </button>
    </div>
  )
}

/**
 * Send feedback (beta, 2026-12-20). Saved to the `feedback` table, never
 * emailed: this is public code and no address belongs in it. The build stamp
 * goes with it, so a report can be matched to the version that was open.
 *
 * A full-screen sheet, not a box inside the menu (Nano, 2026-12-20): inside
 * the menu, the phone keyboard left about two lines to type in. Cancel and
 * Send sit at the top, where the keyboard can't cover them. ⚠ Draft wording.
 */
function FeedbackBox() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="ghost" onClick={() => setOpen(true)}>
        Send feedback
      </button>
      {open && createPortal(<FeedbackSheet onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function FeedbackSheet({ onClose }) {
  const [text, setText] = useState('')
  const [state, setState] = useState('idle') // idle | sending | sent | error
  const [error, setError] = useState('')
  useBackToClose(onClose, { id: 'feedback', enabled: state !== 'sending' })

  async function send() {
    const message = text.trim()
    if (!message) return
    setState('sending')
    const { error } = await supabase
      .from('feedback')
      .insert({ message: message.slice(0, 4000), build: String(__BUILD_STAMP__).slice(0, 100) })
    if (error) {
      setError(error.message)
      setState('error')
      return
    }
    setText('')
    setState('sent')
  }

  return (
    <div className="feedback-sheet" role="dialog" aria-label="Send feedback">
      <div className="feedback-top">
        <button type="button" className="ghost" onClick={onClose} disabled={state === 'sending'}>
          {state === 'sent' ? 'Close' : 'Cancel'}
        </button>
        <h2 className="feedback-title">Send feedback</h2>
        {state === 'sent' ? (
          <span className="feedback-spacer" />
        ) : (
          <button type="button" onClick={send} disabled={state === 'sending' || !text.trim()}>
            {state === 'sending' ? 'Sending…' : 'Send'}
          </button>
        )}
      </div>
      {state === 'sent' ? (
        <p className="feedback-done">✓ Sent. Thank you!</p>
      ) : (
        <>
          {state === 'error' && (
            <p className="error" role="alert">
              Not sent: {error} Your note is still here, so try again.
            </p>
          )}
          <textarea
            autoFocus
            maxLength={4000}
            value={text}
            placeholder="What worked, what didn’t, what you expected…"
            onChange={(e) => setText(e.target.value)}
          />
        </>
      )}
    </div>
  )
}
