import { useEffect, useMemo, useRef, useState } from 'react'
import {
  checkReasons,
  cleanReadings,
  countStates,
  filmRowFor,
  newRow,
  readingsFromText,
  rowState,
  searchPlan,
  searchTermFor,
  shelfCheck,
} from '../lib/bulkAdd.js'
import { newId } from '../lib/ids.js'
import { MAX_PHOTOS, readShelfPhotos } from '../lib/readShelf.js'
import { duplicateLabel } from '../lib/search.js'
import { lockScroll } from '../lib/scrollLock.js'
import { lookupTmdb, searchTmdb } from '../lib/tmdb.js'
import { useBackToClose } from './useBackToClose.js'

// ⚠ Draft wording throughout — Stacia words it (2026-11-29). Flow designed
// with Dana: photos (or typed titles) → a check-off list where nothing starts
// ticked → one button adds only the ticked rows.

/** How many TMDB searches run at once. Gentle on the function, quick enough. */
const PARALLEL = 3

export default function BulkAdd({ films, options, onAdd, onClose, onOpenFilm }) {
  const [step, setStep] = useState('start') // start · reading · list · saving · done
  const [format, setFormat] = useState('')
  const [photos, setPhotos] = useState([])
  const [typed, setTyped] = useState('')
  const [startError, setStartError] = useState(null)
  const [rows, setRows] = useState([])
  const [unreadable, setUnreadable] = useState(0)
  const [added, setAdded] = useState([])

  const busy = step === 'reading' || step === 'saving'
  useBackToClose(onClose, { id: 'bulk-add', enabled: !busy })
  const latestClose = useRef(onClose)
  latestClose.current = busy ? null : onClose
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') latestClose.current?.()
    }
    document.addEventListener('keydown', onKeyDown)
    const release = lockScroll()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      release()
    }
  }, [])

  const shelf = films ?? []
  const formats = options?.format ?? []
  const types = options?.type ?? []
  const genreOptions = options?.genre ?? null

  function patchRow(key, patch) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r)))
  }

  // --- step 1: photos or typed titles → readings -----------------------------

  async function start() {
    setStartError(null)
    let readings = readingsFromText(typed)
    let missed = 0
    if (photos.length > 0) {
      setStep('reading')
      const result = await readShelfPhotos(photos)
      if (result.error) {
        setStep('start')
        setStartError(result.error)
        return
      }
      readings = cleanReadings([...result.titles, ...readings])
      missed = result.unreadable
    }
    if (readings.length === 0) {
      setStep('start')
      setStartError(photos.length > 0 ? 'No titles could be read in that photo.' : 'Add a photo or type some titles first.')
      return
    }
    const fresh = readings.map((r, i) => newRow(r, `r${i}-${Date.now()}`, { formats }))
    setRows(fresh)
    setUnreadable(missed)
    setStep('list')
    findMatches(fresh)
  }

  // --- step 2: TMDB's best guesses, a few at a time ---------------------------

  async function findOne(row) {
    const plan = searchPlan({ kind: row.kind, season: row.seasonHint })
    if (plan.search.length === 0) {
      patchRow(row.key, { candidates: [] })
      return
    }
    patchRow(row.key, { searching: true, error: null })
    const term = searchTermFor(row.title)
    for (const type of plan.search) {
      // A year printed on the spine narrows the search (remakes); the
      // function tries again without it when that finds nothing.
      const result = await searchTmdb({ title: term, year: row.readYear ?? undefined, type })
      if (result.error) {
        patchRow(row.key, { searching: false, error: result.error, candidates: [] })
        return
      }
      if (result.candidates.length > 0) {
        patchRow(row.key, { searching: false, candidates: result.candidates, match: result.candidates[0] })
        return
      }
    }
    patchRow(row.key, { searching: false, candidates: [], match: null })
  }

  async function findMatches(list) {
    const queue = [...list]
    const worker = async () => {
      while (queue.length > 0) await findOne(queue.shift())
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  }

  // --- step 3: add the ticked rows -------------------------------------------

  const counts = useMemo(() => countStates(rows, shelf), [rows, shelf])

  async function addTicked() {
    setStep('saving')
    const done = []
    for (const row of rows) {
      if (row.saved || rowState(row, shelf) !== 'ready') continue
      const film = filmRowFor(row, { id: newId(), format, genreOptions })
      const result = await onAdd(film)
      if (result.error) {
        patchRow(row.key, { saveError: result.error })
      } else {
        patchRow(row.key, { saved: true, saveError: null })
        done.push(result.film)
      }
    }
    setAdded((prev) => [...prev, ...done])
    setStep('done')
  }

  // --- rendering --------------------------------------------------------------

  const active = rows.filter((r) => !r.saved && !['owned', 'skipped'].includes(rowState(r, shelf)))
  const owned = rows.filter((r) => !r.saved && rowState(r, shelf) === 'owned')
  const skipped = rows.filter((r) => !r.saved && rowState(r, shelf) === 'skipped')
  const failed = rows.filter((r) => r.saveError && !r.saved)
  const toCheck = active.filter((r) => checkReasons(r).length > 0).length

  return (
    <div className="detail-overlay" role="presentation" onClick={busy ? undefined : onClose}>
      <div
        className="detail-panel bulk-add"
        role="dialog"
        aria-modal="true"
        aria-label="Add a whole shelf"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-head">
          <h2 className="detail-title">Add a whole shelf</h2>
          <div className="detail-head-actions">
            <button type="button" className="detail-close" onClick={onClose} disabled={busy} aria-label="Close">
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </div>

        <div className="bulk-body">
          {(step === 'start' || step === 'reading') && (
            <StartStep
              photos={photos}
              setPhotos={setPhotos}
              typed={typed}
              setTyped={setTyped}
              formats={formats}
              format={format}
              setFormat={setFormat}
              reading={step === 'reading'}
              error={startError}
              onStart={start}
              onCancel={onClose}
            />
          )}

          {(step === 'list' || step === 'saving') && (
            <>
              <p className="bulk-lede">
                Tick each one that’s right. Nothing is added until you press the button at the bottom.
              </p>
              {toCheck > 0 && (
                <p className="form-hint bulk-check-count">
                  {toCheck === 1 ? '1 title is' : `${toCheck} titles are`} marked “Check this one”. Look at
                  {toCheck === 1 ? ' it' : ' those'} closely before you tick.
                </p>
              )}
              {unreadable > 0 && (
                <p className="form-hint bulk-unreadable">
                  {unreadable === 1 ? '1 spine' : `${unreadable} spines`} couldn’t be read. Add{' '}
                  {unreadable === 1 ? 'it' : 'them'} with Add film afterwards.
                </p>
              )}

              <ul className="bulk-list">
                {active.map((row) => (
                  <BulkRow
                    key={row.key}
                    row={row}
                    state={rowState(row, shelf)}
                    shelf={shelf}
                    formats={formats}
                    batchFormat={format}
                    types={types}
                    disabled={busy}
                    onPatch={(patch) => patchRow(row.key, patch)}
                  />
                ))}
              </ul>
              {active.length === 0 && <p className="form-hint muted">Nothing left to check.</p>}

              {owned.length > 0 && (
                <details className="bulk-fold">
                  <summary>Already on your shelf ({owned.length}) — skipped</summary>
                  <ul className="bulk-fold-list">
                    {owned.map((row) => {
                      const { owned: film } = shelfCheck(
                        { match: row.match, season: row.seasonChosen ? row.season?.season_number ?? null : row.seasonHint ?? undefined },
                        shelf,
                      )
                      return (
                        <li key={row.key}>
                          <span>{film ? duplicateLabel(film) : row.title}</span>
                          <button
                            type="button"
                            className="link-button"
                            disabled={busy}
                            onClick={() => patchRow(row.key, { extraCopy: true })}
                          >
                            Add another copy
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </details>
              )}

              {skipped.length > 0 && (
                <details className="bulk-fold">
                  <summary>Skipped ({skipped.length})</summary>
                  <ul className="bulk-fold-list">
                    {skipped.map((row) => (
                      <li key={row.key}>
                        <span>{row.title}</span>
                        <button
                          type="button"
                          className="link-button"
                          disabled={busy}
                          onClick={() => patchRow(row.key, { skipped: false })}
                        >
                          Put back
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}

          {step === 'done' && (
            <div className="bulk-done">
              <p className="bulk-lede">
                {added.length === 0
                  ? 'Nothing was added.'
                  : `Added ${added.length === 1 ? '1 title' : `${added.length} titles`} to your shelf.`}
              </p>
              {added.length > 0 && (
                <ul className="bulk-fold-list">
                  {added.map((film) => (
                    <li key={film.id}>
                      <span>{duplicateLabel(film)}</span>
                      <button type="button" className="link-button" onClick={() => onOpenFilm(film.id)}>
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {failed.length > 0 && (
                <p className="error" role="alert">
                  {failed.length === 1 ? '1 title was' : `${failed.length} titles were`} not saved:{' '}
                  {failed.map((r) => `${r.match?.title ?? r.title} (${r.saveError})`).join('; ')}. They’re still
                  in the list.
                </p>
              )}
              <p className="form-hint muted">Covers can be added later from each film’s Edit.</p>
              <div className="bulk-actions">
                {(failed.length > 0 || active.length > 0) && (
                  <button type="button" className="ghost form-action" onClick={() => setStep('list')}>
                    Back to the list
                  </button>
                )}
                <button type="button" className="form-action" onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          )}
        </div>

        {(step === 'list' || step === 'saving') && (
          <div className="bulk-foot">
            <p className="bulk-count">
              {[
                counts.ready && `${counts.ready} ticked`,
                counts.season && `${counts.season} need${counts.season === 1 ? 's' : ''} a season`,
                counts.type && `${counts.type} need${counts.type === 1 ? 's' : ''} “What is it?”`,
              ]
                .filter(Boolean)
                .join(' · ') || 'Nothing ticked yet'}
            </p>
            <button type="button" className="form-action" onClick={addTicked} disabled={busy || counts.ready === 0}>
              {step === 'saving'
                ? 'Adding…'
                : counts.ready === 0
                  ? 'Add titles'
                  : counts.ready === 1
                  ? 'Add 1 title'
                  : `Add ${counts.ready} titles`}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function StartStep({ photos, setPhotos, typed, setTyped, formats, format, setFormat, reading, error, onStart, onCancel }) {
  const inputRef = useRef(null)
  return (
    <div className="bulk-start">
      <p className="bulk-lede">
        Take a photo of one shelf at a time. Straighten the cases, hold the phone level, and fit the whole
        shelf in the photo.
      </p>

      <div className="bulk-photos">
        <button
          type="button"
          className="form-action"
          onClick={() => inputRef.current?.click()}
          disabled={reading || photos.length >= MAX_PHOTOS}
        >
          {photos.length === 0 ? 'Take or choose a photo' : 'Add another photo'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            setPhotos((current) => [...current, ...picked].slice(0, MAX_PHOTOS))
            e.target.value = ''
          }}
        />
        {photos.length > 0 && (
          <ul className="bulk-photo-list">
            {photos.map((file, i) => (
              <li key={`${file.name}-${i}`}>
                <span>Photo {i + 1}</span>
                <button
                  type="button"
                  className="link-button"
                  disabled={reading}
                  onClick={() => setPhotos((current) => current.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="form-hint muted">Up to {MAX_PHOTOS} photos at a time.</p>
      </div>

      <label htmlFor="bulk-typed" className="bulk-typed">
        Or type titles, one per line
        <textarea
          id="bulk-typed"
          rows={4}
          value={typed}
          disabled={reading}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>

      <fieldset className="bulk-format" disabled={reading}>
        <legend>What’s on this shelf?</legend>
        <div className="bulk-chips">
          {formats.map((f) => (
            <button
              type="button"
              key={f}
              className={'chip' + (format === f ? ' chip-on' : '')}
              aria-pressed={format === f}
              onClick={() => setFormat(format === f ? '' : f)}
            >
              {f}
            </button>
          ))}
        </div>
        <p className="form-hint muted">You can change it on any title. Leave it blank if it’s a mix.</p>
      </fieldset>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="bulk-actions">
        <button type="button" className="ghost form-action" onClick={onCancel} disabled={reading}>
          Cancel
        </button>
        <button
          type="button"
          className="form-action"
          onClick={onStart}
          disabled={reading || (photos.length === 0 && typed.trim() === '')}
        >
          {reading ? 'Reading the spines…' : 'Find these titles'}
        </button>
      </div>
    </div>
  )
}

function BulkRow({ row, state, shelf, formats, batchFormat, types, disabled, onPatch }) {
  const [mode, setMode] = useState(null) // null · 'others' · 'search' · 'nomatch'
  const [query, setQuery] = useState(searchTermFor(row.title))
  const [queryType, setQueryType] = useState(row.match?.kind === 'tv' ? 'Series' : 'Movie')
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState(null)
  const [seasons, setSeasons] = useState(null)
  const [seasonError, setSeasonError] = useState(null)

  const match = row.match
  const isTv = match?.kind === 'tv'
  const id = `bulk-${row.key}`

  // Seasons are fetched once a person has said which show it is — the same
  // rule as Add film: listing seasons for a show nobody chose is choosing.
  useEffect(() => {
    let cancelled = false
    setSeasons(null)
    setSeasonError(null)
    if (!isTv || !row.ticked) return undefined
    lookupTmdb({ tmdb_id: match.tmdb_id, kind: 'tv' }).then((res) => {
      if (cancelled) return
      if (res.error) setSeasonError(res.error)
      else setSeasons(res.details?.seasons ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [isTv, row.ticked, match?.tmdb_id])

  const notes = useMemo(() => {
    if (!match && !row.title) return []
    const { lookalikes } = shelfCheck(
      { match, season: row.seasonChosen ? row.season?.season_number ?? null : undefined, readTitle: match ? '' : row.title },
      shelf,
    )
    return lookalikes
  }, [match, row.title, row.seasonChosen, row.season, shelf])

  function choose(candidate) {
    onPatch({ match: candidate, matchChosen: true, ticked: true, seasonChosen: false, season: null })
    setMode(null)
  }

  async function runSearch() {
    setSearchError(null)
    setSearching(true)
    const result = await searchTmdb({ title: query, type: queryType })
    setSearching(false)
    if (result.error) {
      setSearchError(result.error)
      return
    }
    onPatch({ candidates: result.candidates, match: result.candidates[0] ?? null, ticked: false, seasonChosen: false, season: null })
    setMode(result.candidates.length > 0 ? 'others' : 'search')
    if (result.candidates.length === 0) setSearchError(`Nothing matched “${query}”.`)
  }

  const others = (row.candidates ?? []).filter((c) => c !== match)
  const rowFormat = row.format ?? batchFormat
  const reasons = checkReasons(row)

  return (
    <li className={'bulk-row' + (row.ticked ? ' bulk-row-on' : '') + (reasons.length > 0 ? ' bulk-row-check' : '')}>
      <div className="bulk-row-main">
        <input
          id={id}
          type="checkbox"
          className="bulk-tick"
          checked={row.ticked}
          disabled={disabled || row.searching}
          onChange={(e) => onPatch({ ticked: e.target.checked })}
        />
        <label htmlFor={id} className="bulk-row-what">
          {match ? (
            <>
              {match.poster_url ? (
                <img src={match.poster_url} alt="" loading="lazy" className="bulk-art" />
              ) : (
                <span className="tmdb-noart bulk-art" aria-hidden="true" />
              )}
              <span className="bulk-row-text">
                <strong>
                  {match.title}
                  {match.year ? ` (${match.year})` : ''}
                </strong>
                <span className="form-hint muted">
                  {isTv ? 'Television' : 'Film'} · read as “{row.read}”
                  {row.edition ? ` · ${row.edition}` : ''}
                </span>
              </span>
            </>
          ) : (
            <span className="bulk-row-text">
              <strong>{row.title}</strong>
              <span className="form-hint muted">
                {row.searching
                  ? 'Looking it up…'
                  : row.error
                    ? `Could not reach TMDB: ${row.error}`
                    : row.kind === 'box_set'
                      ? 'Box set — sets aren’t matched'
                      : row.candidates === null
                        ? 'Waiting…'
                        : 'No match found'}
              </span>
            </span>
          )}
        </label>
      </div>

      {reasons.length > 0 && (
        <div className="bulk-check" role="note">
          <strong>Check this one</strong>
          <ul>
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {notes.map((film) => (
        <p key={film.id} className="form-hint duplicate-note">
          You have {duplicateLabel(film)}.{' '}
          {match && !(film.tmdb_verified && Number(film.tmdb_id) === Number(match.tmdb_id))
            ? 'This is a different title.'
            : ''}
        </p>
      ))}

      {isTv && row.ticked && (
        <div className="bulk-season">
          {seasonError && <p className="form-hint muted">Could not load the seasons: {seasonError}</p>}
          {!seasonError && seasons === null && <p className="form-hint muted">Looking for seasons…</p>}
          {seasons && (
            <label htmlFor={`${id}-season`}>
              Which season is this?
              {row.seasonHint != null && <span className="label-aside"> The spine says season {row.seasonHint}.</span>}
              <select
                id={`${id}-season`}
                disabled={disabled}
                value={row.seasonChosen ? (row.season ? String(row.season.season_number) : 'whole') : ''}
                onChange={(e) => {
                  const v = e.target.value
                  if (v === '') onPatch({ seasonChosen: false, season: null })
                  else if (v === 'whole') onPatch({ seasonChosen: true, season: null })
                  else onPatch({ seasonChosen: true, season: seasons.find((s) => String(s.season_number) === v) ?? null })
                }}
              >
                <option value="">— choose —</option>
                <option value="whole">Not a single season</option>
                {seasons.map((s) => (
                  <option key={s.season_number} value={s.season_number}>
                    {s.name || `Season ${s.season_number}`}
                    {s.year ? ` — ${s.year}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {!match && row.ticked && (
        <div className="bulk-nomatch">
          <label htmlFor={`${id}-title`}>
            Title
            <input
              id={`${id}-title`}
              type="text"
              value={row.title}
              disabled={disabled}
              onChange={(e) => onPatch({ title: e.target.value })}
            />
          </label>
          <label htmlFor={`${id}-type`}>
            What is it?
            <select
              id={`${id}-type`}
              value={row.type}
              disabled={disabled}
              onChange={(e) => onPatch({ type: e.target.value })}
            >
              <option value="">— choose —</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {row.ticked && (
        <label htmlFor={`${id}-format`} className="bulk-row-format">
          Format
          <select
            id={`${id}-format`}
            value={rowFormat}
            disabled={disabled}
            onChange={(e) => onPatch({ format: e.target.value })}
          >
            <option value="">Not recorded</option>
            {formats.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      )}

      {row.ticked && (
        <label htmlFor={`${id}-edition`} className="bulk-row-format">
          Edition
          <input
            id={`${id}-edition`}
            type="text"
            value={row.edition ?? ''}
            placeholder="e.g. Special Edition"
            disabled={disabled}
            onChange={(e) => onPatch({ edition: e.target.value })}
          />
        </label>
      )}

      {row.saveError && (
        <p className="error" role="alert">
          Not saved: {row.saveError}
        </p>
      )}

      <div className="bulk-row-actions">
        {others.length > 0 && (
          <button type="button" className="link-button" disabled={disabled} onClick={() => setMode(mode === 'others' ? null : 'others')}>
            {mode === 'others' ? 'Hide other matches' : `Other matches (${others.length})`}
          </button>
        )}
        <button type="button" className="link-button" disabled={disabled} onClick={() => setMode(mode === 'search' ? null : 'search')}>
          Search again
        </button>
        {match && (
          <button
            type="button"
            className="link-button"
            disabled={disabled}
            onClick={() => {
              onPatch({ match: null, ticked: true, seasonChosen: false, season: null })
              setMode(null)
            }}
          >
            No match
          </button>
        )}
        <button type="button" className="link-button" disabled={disabled} onClick={() => onPatch({ skipped: true, ticked: false })}>
          Skip
        </button>
      </div>

      {mode === 'others' && others.length > 0 && (
        <ul className="tmdb-results bulk-others">
          {others.map((c) => (
            <li key={`${c.kind}-${c.tmdb_id}`}>
              <button type="button" className="tmdb-candidate" disabled={disabled} onClick={() => choose(c)}>
                {c.poster_url ? <img src={c.poster_url} alt="" loading="lazy" /> : <span className="tmdb-noart" aria-hidden="true" />}
                <span className="tmdb-candidate-text">
                  <span className="tmdb-candidate-title">
                    {c.title}
                    {c.year ? ` (${c.year})` : ''}
                  </span>
                  <span className="tmdb-candidate-blurb">{c.kind === 'tv' ? 'Television' : 'Film'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {mode === 'search' && (
        <div className="bulk-search">
          <input
            type="text"
            aria-label="Title to search for"
            value={query}
            disabled={disabled || searching}
            enterKeyHint="search"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                runSearch()
              }
            }}
          />
          <select aria-label="Film or show" value={queryType} disabled={disabled || searching} onChange={(e) => setQueryType(e.target.value)}>
            <option value="Movie">Film</option>
            <option value="Series">Show</option>
          </select>
          <button type="button" className="form-action" disabled={disabled || searching || query.trim() === ''} onClick={runSearch}>
            {searching ? 'Searching…' : 'Search'}
          </button>
          {searchError && <p className="form-hint muted">{searchError}</p>}
        </div>
      )}
    </li>
  )
}
