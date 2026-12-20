import { isTmdbPlaceholder } from '../lib/poster.js'
import { useEffect, useRef } from 'react'
import { useBackToClose } from './useBackToClose.js'
import {
  contentsList,
  displayTitle,
  displayYear,
  filmGain,
  lastWatched,
  money,
} from '../lib/collection.js'
import { lockScroll } from '../lib/scrollLock.js'
import FilmReviews from './FilmReviews.jsx'
import FilmTriggers from './FilmTriggers.jsx'

function formatClass(format) {
  const key = String(format).toLowerCase()
  if (key === '4k' || key === 'uhd') return 'fmt-4k'
  if (key === 'blu-ray') return 'fmt-bluray'
  if (key === 'dvd') return 'fmt-dvd'
  if (key === 'vhs') return 'fmt-vhs'
  return 'fmt-digital'
}

function statusClass(status) {
  const key = String(status).toLowerCase()
  if (key === 'keep') return 'status-tag keep'
  if (key.includes('sell')) return 'status-tag sell'
  return 'status-tag'
}

function Detail({ label, children }) {
  return (
    <div className="detail">
      <dt>{label}</dt>
      <dd>{children ?? <span className="muted">—</span>}</dd>
    </div>
  )
}

/**
 * One film, on its own, in a bounded panel over the shelf.
 *
 * Deliberately a modal rather than an in-place expansion: reading a film's
 * detail while its neighbours crowd the edges of the screen is noisy, and on a
 * phone the expansion pushed everything else around. Here the rest of the
 * collection stays put and comes back untouched when the panel closes.
 */
export default function FilmDetail({ film, userId, triggers = null, onOpenTriggerSettings, onClose, onEdit, onShare, hidden = false }) {
  // The phone's back gesture closes this panel rather than leaving the app.
  // This is the panel it matters most for: its X is in the top corner, and
  // Android's back arrow is at the bottom of the screen under your thumb.
  useBackToClose(onClose, { id: 'film-detail' })
  const closeRef = useRef(null)

  // The latest onClose, read at the moment Escape is pressed. App.jsx passes a
  // new arrow function on every render, so naming `onClose` as a dependency
  // below re-ran the effect — and its focus() — whenever anything at all
  // re-rendered the app: the update banner appearing, a background refresh.
  // Focus jumped back to the X each time (review B5). Same pattern as
  // useBackToClose.
  const latestOnClose = useRef(onClose)
  latestOnClose.current = onClose

  useEffect(() => {
    // Escape closes, as it does in every other dialog anyone has used.
    function onKeyDown(e) {
      // Not while the edit form is over it: the form has its own Escape.
      if (e.key === 'Escape' && !hidden) latestOnClose.current?.()
    }
    document.addEventListener('keydown', onKeyDown)

    // Stop the shelf behind the panel scrolling under a finger or a wheel.
    const releaseScroll = lockScroll()

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      releaseScroll()
    }
  }, [hidden])

  // Focus the X when the panel opens, and again when the edit form over it
  // closes — the two moments this panel becomes the thing in front. Never
  // while it is hidden: the form on top has just focused its own first field.
  useEffect(() => {
    if (!hidden) closeRef.current?.focus()
  }, [hidden])

  if (!film) return null

  const title = displayTitle(film.title)
  const year = displayYear(film)
  const contents = contentsList(film)
  const watched = lastWatched(film)
  const gain = filmGain(film)

  return (
    <div
      className={`detail-overlay${hidden ? ' is-hidden' : ''}`}
      aria-hidden={hidden || undefined}
      // A click on the backdrop closes; a click inside the panel must not,
      // so the panel stops the event rather than the backdrop guessing.
      onClick={onClose}
      role="presentation"
    >
      <div
        className="detail-panel"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-head">
          <div>
            <h2 className="detail-title">{title}</h2>
            {year && <p className="detail-year muted">{year}</p>}
          </div>
          <div className="detail-head-actions">
            {/* ⚠ Draft wording (2026-11-21). */}
            {onShare && (
              <button type="button" className="ghost detail-edit" onClick={onShare}>
                Share
              </button>
            )}
            {onEdit && (
              <button type="button" className="ghost detail-edit" onClick={onEdit}>
                Edit
              </button>
            )}
            <button type="button" className="detail-close" onClick={onClose} ref={closeRef}>
              <span aria-hidden="true">×</span>
              <span className="sr-only">Close</span>
            </button>
          </div>
        </div>

        <div className="detail-body">
          <div className="detail-art">
            {film.poster_url ? (
              <img src={film.poster_url} alt={`Cover of ${title}`} />
            ) : (
              <div className="no-poster">no poster</div>
            )}
            {/* Under the cover, where the decision to swap it is made
                (Nano, 2026-12-20). Inside the cover's box, so the two-column
                layout on wider screens is untouched. */}
            {isTmdbPlaceholder(film) && (
              <p className="detail-art-note muted">Poster from TMDB · add your own photo</p>
            )}
          </div>

          <div className="detail-facts">
            {contents.length > 0 && (
              // Eight box sets record what they contain. Listed as a list —
              // the entries are the useful part, and running them together as
              // one wrapped paragraph is how four of these sets went unnoticed
              // for a week. The wording of each entry is left exactly as
              // recorded; tidying it is a human edit, not something to do
              // behind anyone's back.
              <div className="film-contents">
                <div className="film-contents-label">
                  Includes {contents.length} {contents.length === 1 ? 'title' : 'titles'}
                </div>
                <ul>
                  {contents.map((entry, i) => (
                    <li key={`${entry}-${i}`}>{entry}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="tag-row">
              {film.status && <span className={statusClass(film.status)}>{film.status}</span>}
              {film.type && <span className="meta-tag">{film.type}</span>}
              {film.universe && <span className="meta-tag universe-tag">{film.universe}</span>}
            </div>

            {film.formats.length > 0 && (
              <div className="tag-row">
                {film.formats.map((f) => (
                  <span key={f} className={'format-badge ' + formatClass(f)}>
                    {f}
                  </span>
                ))}
              </div>
            )}

            {film.occasions.length > 0 && (
              <div className="tag-row">
                {film.occasions.map((o) => (
                  <span key={o} className="meta-tag occasion-tag">
                    {o}
                  </span>
                ))}
              </div>
            )}

            {film.genres.length > 0 && (
              <div className="tag-row">
                {film.genres.map((g) => (
                  <span key={g} className="genre-chip">
                    {g}
                  </span>
                ))}
              </div>
            )}

            {/* Ratings and comments (2026-11-08), above the money and dates
                (Stacia: "ratings should be above $ info"). Keyed by film so
                moving to another film starts a fresh draft. */}
            {userId && <FilmReviews key={film.id} filmId={film.id} userId={userId} />}

            {/* Triggers, under Ratings (Stacia, 2026-11-16) — the only place
                they appear now that covers carry no trigger tags. */}
            {triggers && (
              <FilmTriggers film={film} triggers={triggers} onOpenSettings={onOpenTriggerSettings} />
            )}

            {/* Two rows, each one a theme: what it is worth and what we plan
                to do with it, then where it came from and its life since.
                Heading: Stacia's wording, 2026-11-21. */}
            <h3 className="group-label reviews-title">Title Value</h3>
            <dl className="detail-grid">
              <Detail label="Spent">{money(film.cost, { decimals: 2 })}</Detail>
              <Detail label="Market">{money(film.market_value, { decimals: 2 })}</Detail>
              <Detail label="Gain">
                {gain == null ? null : (
                  <span className={gain >= 0 ? 'up' : 'down'}>
                    {(gain < 0 ? '−' : '+') + money(Math.abs(gain), { decimals: 2 })}
                  </span>
                )}
              </Detail>
              <Detail label="Bought from">{film.vendor}</Detail>
              <Detail label="Acquired">{film.acquired_on}</Detail>
              <Detail label="Last watched">
                {watched &&
                  (watched.never ? (
                    // Not a date — styled so it never passes for one.
                    <span className="never">{watched.text}</span>
                  ) : (
                    watched.text
                  ))}
              </Detail>
            </dl>

            {/* Admin, not a browsing fact: the id number means nothing to a
                reader, and its real job is feeding trigger lookups. Kept
                visible but subordinate, because whether the match is confirmed
                decides whether trigger data can be trusted at all — roughly
                one inherited id in twelve points at a different film. */}
            <p className="detail-admin">
              {film.tmdb_id ? (
                <>
                  TMDB {film.tmdb_id} ·{' '}
                  <span className={film.tmdb_verified ? 'ok' : 'unverified'}>
                    {film.tmdb_verified ? 'match confirmed' : 'match not yet confirmed'}
                  </span>
                </>
              ) : (
                <span className="unverified">No TMDB match yet</span>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
