import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { displayTitle } from '../lib/collection.js'
import {
  applyMatch,
  blankForm,
  changedFields,
  isPickerWrittenLabel,
  seasonNumberPatch,
  describeFill,
  filmToForm,
  matchPatch,
  newFilmRow,
  validateForm,
  withCurrent,
} from '../lib/filmForm.js'
import { newId } from '../lib/ids.js'
import { clearedPosterColumns, ownedObjectPath, placeholderPosterWrite } from '../lib/poster.js'
import { useBackToClose } from './useBackToClose.js'
import { removePoster, uploadPoster } from '../lib/posterStorage.js'
import { mapTmdbGenres } from '../lib/tmdbGenres.js'
import PosterPicker from './PosterPicker.jsx'
import TmdbMatch from './TmdbMatch.jsx'
import { enterClosesKeyboard, FieldError, TokenPicker, TypeChooser } from './formControls.jsx'
import { lockScroll } from '../lib/scrollLock.js'
import { duplicateLabel, shelfDuplicates } from '../lib/search.js'
import DuplicateAsk from './DuplicateAsk.jsx'

/** A single-value pick list that can still show a value the list has dropped. */
function PickList({ label, id, value, offered, onChange }) {
  const choices = withCurrent(offered, value ? [value] : [])
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— none —</option>
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    </label>
  )
}

/** A multi-value pick list, matching the filter panel's checkbox idiom. */
function CheckList({ label, selected, offered, onChange, note }) {
  const choices = withCurrent(offered, selected)

  function toggle(choice) {
    onChange(
      selected.includes(choice)
        ? selected.filter((v) => v !== choice)
        : [...selected, choice],
    )
  }

  return (
    <fieldset className="form-fieldset">
      <legend>{label}</legend>
      {choices.length === 0 ? (
        <p className="muted form-hint">No values on the list yet.</p>
      ) : (
        <div className="check-grid">
          {choices.map((choice) => (
            <label className="check-item" key={choice}>
              <input
                type="checkbox"
                checked={selected.includes(choice)}
                onChange={() => toggle(choice)}
              />
              {choice}
            </label>
          ))}
        </div>
      )}
      {note && <p className="form-hint muted">{note}</p>}
    </fieldset>
  )
}

/**
 * One film's details — a new one, or one that already exists.
 *
 * Both halves share this form because they are the same twelve columns and the
 * same rules; what differs is what leaves at the end. Editing sends a patch of
 * only what changed and waits for the database to confirm it. Adding sends one
 * complete row, id and all, so a film is never briefly half-written.
 *
 * The poster travels with that same single write, and only when somebody
 * actually chose one — see `PosterPicker` and the ordering note on
 * `onSubmit`. The form's own field list still cannot touch a poster column;
 * see `lib/filmForm.js`.
 *
 * **The shape of the add screen**, rewritten for somebody who has never opened
 * the app: one bordered card at the top holding the three things the search
 * actually uses — the title, what it is, and an optional year — with the
 * button right there beside them. Then a divider saying the rest is optional,
 * because only the title is required and fifteen controls in a flat scroll
 * make them all look equally expected. Before this, the button that does the
 * useful work was the sixth control down, below fields the search exists to
 * fill in.
 */
/* What the form says when saving fails in a way nobody planned for — not a
   refusal from the database, which has its own message, but something
   breaking part-way. Like SAVE_UNKNOWN in App.jsx it must never say the save
   worked or that it did not: a write can be in flight at that moment, so it
   sends the person to look.
   Both sentences are Stacia's wording, 2026-10-11: one for adding, one for
   editing, where nothing is being "added". */
const SAVE_INTERRUPTED_ADDING =
  'Something went wrong. Close this form and see if your film was added.'
const SAVE_INTERRUPTED_EDITING =
  'Something went wrong. Close this form and see if your changes were saved.'

export default function FilmForm({
  film,
  start = null,
  options,
  shelf = [],
  onOpenExisting,
  onCancel,
  onSaved,
  onDelete,
  countReviews,
  onBulk,
}) {
  const adding = !film

  // The film as it was when this form opened, kept for the life of the form.
  // "What changed" is measured against THIS, never against the live row: if
  // the other person saves the same film while this form is open, the live
  // row moves, and comparing against it would count every box they changed
  // as an edit made here — and this save would quietly put their old values
  // back (review A1, 2026-11-15). Only what was touched here is written.
  const opened = useRef(film).current

  // `start`, when adding: what a wish already knows ("Move to your Shelf") —
  // see filmStartFromWish in lib/wishlist.js. Its match was confirmed by a
  // person when the wish was added, so it arrives confirmed here too.
  const [form, setForm] = useState(() =>
    film ? filmToForm(film) : { ...blankForm(), ...(start?.form ?? {}) },
  )
  const [match, setMatch] = useState(() => (adding ? start?.match ?? null : null))
  // The season picked from TMDB's list, kept apart from the label in the form
  // so its NUMBER can be stored. A number here is known; a season typed by
  // hand is not, and trigger warnings must tell those two cases apart.
  const [season, setSeason] = useState(null)
  // Whether the match was deliberately changed in this editing session. Null
  // means untouched — and an untouched match must not appear in the patch at
  // all, or every ordinary save would rewrite the film's identity.
  const [matchTouched, setMatchTouched] = useState(false)
  // The cover chosen in this session, and nothing else. Three possible
  // values, and the difference between the last two matters:
  //   null                     the poster was not touched — it must not
  //                            appear in the write at all, or every ordinary
  //                            save would rewrite the film's artwork
  //   { blob, width, height }  a new picture, prepared but not yet uploaded
  //   { cleared: true }        "remove the cover", which is a real instruction
  //                            and not the same as having chosen nothing
  const [poster, setPoster] = useState(null)
  // What the last confirmed match filled in, as phrases, and which genres it
  // ticked. Both exist so the form can say what it did rather than do it
  // silently in fields nobody is looking at.
  const [filled, setFilled] = useState([])
  const [autoGenres, setAutoGenres] = useState([])
  const [unmappedGenres, setUnmappedGenres] = useState([])

  // Only a series has seasons. Anything else — Movie, Documentary, Box set —
  // does not, so the field is not offered.
  const isSeries = String(form.type ?? '').toLowerCase() === 'series'
  const [errors, setErrors] = useState({})
  const [saveError, setSaveError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)
  // How many ratings and comments the film carries, asked for when the
  // delete question opens. null until known, or if it could not be counted.
  const [reviewCount, setReviewCount] = useState(null)
  const titleRef = useRef(null)
  const formRef = useRef(null)
  // Title starts one line tall and grows with its text (Stacia, 2026-11-14),
  // as the comment box does — a box set's contents list shows in full.
  useLayoutEffect(() => {
    const box = titleRef.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight + 2}px` // + the 1px border, top and bottom
  }, [form.title])
  // The duplicate question (Stacia, 2026-11-14): asking, and — once Add
  // anyway is tapped — let the next submit through without asking again.
  const [askingDuplicate, setAskingDuplicate] = useState(false)
  const duplicateOk = useRef(false)

  // Minted once, here, and kept for the life of this form. The poster upload
  // (§6b step 7) will want the same id before the row exists, so that a cover
  // can be stored against the film it belongs to and arrive on the very first
  // insert rather than in a second write.
  // `newId`, not `crypto.randomUUID` — the latter is undefined on a plain-http
  // address, which is what `npm run dev --host` prints for testing on a phone,
  // and calling it here threw during render and blanked the screen. See
  // lib/ids.js.
  const draftId = useMemo(() => (adding ? newId() : null), [adding])

  // Anything in flight freezes the exits: closing a panel whose write is
  // still unanswered leaves nobody to hear whether it worked.
  const busy = saving || deleting

  // Back closes the form, exactly as Cancel and Escape do — and, like them,
  // it is refused mid-save, when the write is already on its way.
  useBackToClose(onCancel, { id: 'film-form', enabled: !busy })

  const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }))

  useEffect(() => {
    function onKeyDown(e) {
      // Escape abandons the form — but not mid-save, when the write is already
      // in flight and closing would leave nobody watching for its result.
      if (e.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    const releaseScroll = lockScroll()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      releaseScroll()
    }
  }, [onCancel, busy])

  // Adding: the cursor starts in Title, the first thing to type. Editing: no
  // field is focused, so a phone's keyboard opens only when a box is tapped
  // (Stacia, 2026-11-14). Once, on opening — not again after every save.
  useEffect(() => {
    if (!film) titleRef.current?.focus()
  }, [])

  const patch = useMemo(
    () => (opened ? changedFields(opened, form) : null),
    [opened, form],
  )
  const dirty = adding || patch !== null || matchTouched || poster !== null

  /**
   * Save everything about this film in one write, poster included.
   *
   * The ordering is the whole of §6b step 7 and it is deliberate in both
   * directions:
   *
   *   1. Upload the new image first, under a name nothing points at yet. If
   *      this fails, nothing has been written and the form still holds
   *      everything that was typed.
   *   2. Write the row — once — with the poster columns already on it. For a
   *      new film that is a single insert, so a film is never briefly on the
   *      shelf without the cover chosen for it.
   *   3. If that write failed, delete the file just uploaded. An orphaned
   *      image in a 1 GB bucket is harmless; a row pointing at a file that is
   *      not there, or a film half-created, is not.
   *   4. Only once the database has confirmed the write, delete the file the
   *      row no longer names. Deleting it any earlier would mean a failed
   *      write leaves the film showing a cover that has already gone.
   */
  async function onSubmit(e) {
    e.preventDefault()
    setSaveError(null)

    const found = validateForm(form, { requireType: adding })
    setErrors(found)
    if (Object.keys(found).length > 0) return

    // Adding something already on the shelf: ask first, never refuse.
    if (adding && duplicates.length > 0 && !duplicateOk.current) {
      setAskingDuplicate(true)
      return
    }

    // Editing, with nothing changed: closing is the honest outcome, and
    // writing a row to say so would only bump updated_at and invite a
    // pointless conflict.
    if (!adding && !patch && !matchTouched && !poster) {
      onCancel()
      return
    }

    setSaving(true)

    // Everything from here runs inside try/finally so the busy lock always
    // lets go (review B6). While `saving` is true, Cancel, Escape, the
    // backdrop and the back gesture are all refused; if anything below threw,
    // the form would be frozen with no way out, and the error boundary cannot
    // see a failure inside an event handler.
    try {
      // Step 1 — the upload, if there is one.
      let uploaded = null
      if (poster?.blob) {
        const result = await uploadPoster(adding ? draftId : film.id, poster.blob)
        if (result.error) {
          setSaveError(`The cover could not be uploaded, so nothing was saved: ${result.error}`)
          return
        }
        uploaded = result
      }

      // What the poster contributes to the write: the three new columns, three
      // nulls, or — when the cover was not touched — nothing at all.
      const posterWrite = uploaded
        ? uploaded.columns
        : poster?.cleared
          ? clearedPosterColumns()
          : null

      // No photo chosen: a matched film shows TMDB's poster as a placeholder
      // until one is (Nano, 2026-12-20). See placeholderPosterWrite.
      const placeholder = placeholderPosterWrite({
        film: adding ? null : film,
        match,
        matchTouched: adding || matchTouched,
        coverTouched: Boolean(poster),
      })

      // Step 2 — one write, whatever it carries.
      const result = await onSaved(
        adding
          ? newFilmRow(form, {
              id: draftId,
              match,
              season,
              poster: uploaded ? { publicUrl: uploaded.publicUrl, path: uploaded.path } : null,
              placeholder,
            })
          : {
              ...(patch ?? {}),
              ...(matchTouched ? matchPatch(match, { season }) : {}),
              // Last word on season_number: it is only ever stored beside the
              // label the picker wrote (review B1).
              ...seasonNumberPatch(opened, form, { picked: season, matchTouched }),
              ...(posterWrite ?? placeholder ?? {}),
            },
      )

      // Step 3 — the row did not land, so the image it would have named must go.
      if (result?.error) {
        if (uploaded) await removePoster(uploaded.path)
        // The panel stays open on failure, holding the entry, so a rejected save
        // never looks like a successful one and nobody loses their typing.
        setSaveError(result.error)
        return
      }

      // Step 4 — the row is written and confirmed. Now, and only now, the file
      // it used to point at can go. `ownedObjectPath` is what keeps this from
      // reaching for a GitHub or TMDB poster, which are not ours to delete.
      if (posterWrite) {
        const previous = ownedObjectPath(film)
        if (previous && previous !== uploaded?.path) await removePoster(previous)
      }
    } catch (thrown) {
      // Not a refused save — those are returned, not thrown, and are handled
      // above. This is something unexpected, at a point where a write may or
      // may not have gone through, so the message must not claim either.
      console.error('The film form failed while saving:', thrown)
      // The technical text rides along in brackets: on a phone there is no
      // console, and it is the one concrete thing to report afterwards.
      const said = adding ? SAVE_INTERRUPTED_ADDING : SAVE_INTERRUPTED_EDITING
      setSaveError(`${said} (${thrown?.message ?? String(thrown)})`)
    } finally {
      setSaving(false)
    }
  }

  const heading = adding ? 'Add to the Shelf' : `Edit “${displayTitle(film.title)}”`

  // The form with its season label removed, if and only if the TMDB picker
  // wrote that label. Used wherever the picked season is being dropped.
  function withoutPickedSeason(f) {
    return isPickerWrittenLabel(f.season, { picked: season, film: opened }) ? { ...f, season: '' } : f
  }

  // Confirming a match rewrites several fields at once. Computing the before
  // and after here — rather than inside a state updater, which React may run
  // twice — is what lets the panel name what changed.
  function confirmMatch(candidate) {
    // A new match resets the season, so a label the picker wrote for the old
    // one goes with it; a label somebody typed is theirs and stays.
    const cleared = withoutPickedSeason(form)
    const next = applyMatch(cleared, candidate, { genreOptions: options.genre })
    setMatch(candidate)
    setSeason(null)
    setMatchTouched(true)
    // Compared with `cleared`, not `form`: dropping the old season's label is
    // not something this match "filled in", and the receipt must not say so.
    setFilled(describeFill(cleared, next))
    setAutoGenres((next.genres ?? []).filter((g) => !(form.genres ?? []).includes(g)))
    // What TMDB called this film that the shelf has no word for. Reported
    // rather than dropped in silence: it is the moment somebody would actually
    // want to know their list is missing something, and adding the word under
    // Manage lists is all it takes to make it map from then on.
    setUnmappedGenres(mapTmdbGenres(candidate.genres, options.genre).unmatched)
    setForm(next)
  }

  // While adding: films already on the shelf this might be (Stacia,
  // 2026-11-14, from Dana's review). A quiet line, never a block — a second
  // copy on another format is often on purpose. See lib/search.js.
  const duplicates = useMemo(
    () =>
      adding
        ? shelfDuplicates(
            { title: form.title, type: form.type, match, seasonNumber: season?.season_number ?? null },
            shelf,
          ).slice(0, 3)
        : [],
    [adding, form.title, form.type, match, season, shelf],
  )

  // The duplicate notes (Stacia, 2026-11-14): green and bold. A sure match
  // (same TMDB record) sits under the matched box; a title-only lookalike
  // under the title.
  function duplicateNotes(list) {
    return list.map(({ film: existing, sameFilm }) => (
      <p key={existing.id} className="form-hint duplicate-note">
        {/* Stacia's wording, 2026-11-14. The "looks like" line is Dana's
            option for a title-only match: the app cannot be sure. */}
        {sameFilm ? 'Already on your shelf: ' : 'Looks like a film you have: '}
        {duplicateLabel(existing)}.{' '}
        {onOpenExisting && (
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => onOpenExisting(existing.id)}
          >
            Open it
          </button>
        )}
      </p>
    ))
  }

  const titleField = (
    <>
      <label htmlFor="film-title">
        Title
        {/* Adding: the one instruction sits under its heading (Stacia,
            2026-11-14). */}
        {adding && (
          <span className="find-lede">
            Start typing in the title, choose what it is, and find the title in the database.
          </span>
        )}
        {/* A textarea, not a text input: four box sets carry their contents
            list in this column across several lines, and an <input> silently
            collapses newlines. Editing the vendor would have destroyed the
            list. */}
        <textarea
          id="film-title"
          className="grow-box"
          ref={titleRef}
          // Editing: a box set's title can hold its contents, one per line.
          data-enter={adding ? undefined : 'newline'}
          enterKeyHint={adding ? 'done' : undefined}
          rows={1}
          value={form.title}
          onChange={(e) => set('title')(e.target.value)}
          aria-invalid={Boolean(errors.title)}
        />
      </label>
      <FieldError message={errors.title} />
      {/* A title-only lookalike sits under the title it matched on. */}
      {duplicateNotes(duplicates.filter((d) => !d.sameFilm))}
    </>
  )

  const typeField = (
    <TypeChooser
      id="film-type"
      value={form.type}
      offered={options.type}
      onChange={set('type')}
      required={adding}
      error={errors.type}
    />
  )

  const yearField = (
    <div className="year-field">
      <label htmlFor="film-year">
        Year <span className="label-aside">— optional, narrows the search</span>
        <input
          id="film-year"
          type="text"
          inputMode="numeric"
          value={form.release_year}
          onChange={(e) => set('release_year')(e.target.value)}
          aria-invalid={Boolean(errors.release_year)}
        />
      </label>
      <FieldError message={errors.release_year} />
    </div>
  )

  const matchBlock = (
    <TmdbMatch
      title={form.title}
      year={form.release_year}
      type={form.type}
      match={match}
      season={season}
      existingId={!adding && !matchTouched ? film.tmdb_id : null}
      existingVerified={!adding ? film.tmdb_verified : false}
      editing={!adding}
      afterConfirmed={duplicateNotes(duplicates.filter((d) => d.sameFilm))}
      // Only while adding: when editing, the year belongs with the other
      // details rather than tucked under a button that may not be shown.
      yearField={adding ? yearField : null}
      filled={filled}
      onConfirm={confirmMatch}
      onSeason={(picked) => {
        // "Not a single season" arrives here as null. The number goes, so
        // the label the picker wrote goes too — otherwise the card would
        // still say "Season 3" above warnings for the whole run.
        const base = picked == null ? withoutPickedSeason(form) : form
        setSeason(picked)
        setMatchTouched(true)
        setForm(applyMatch(base, match, { season: picked, genreOptions: options.genre }))
      }}
      onClear={() => {
        setForm(withoutPickedSeason(form))
        setMatch(null)
        setSeason(null)
        setMatchTouched(true)
        setFilled([])
        setAutoGenres([])
        setUnmappedGenres([])
      }}
    />
  )

  return (
    <div className="detail-overlay" role="presentation" onClick={() => !busy && onCancel()}>
      <div
        className="detail-panel"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        onClick={(e) => e.stopPropagation()}
      >
        {askingDuplicate && (
          <DuplicateAsk
            where="Shelf"
            onShelf={duplicates}
            onBack={() => setAskingDuplicate(false)}
            onAdd={() => {
              duplicateOk.current = true
              setAskingDuplicate(false)
              formRef.current?.requestSubmit()
            }}
          />
        )}
        <form className="form-shell" ref={formRef} onSubmit={onSubmit} onKeyDown={enterClosesKeyboard}>
          {/* The form wraps the header rather than starting below it, so Save
              can be an ordinary submit button while sitting up here. The
              fields scroll under it; the buttons never scroll away. There is
              no separate × — Cancel is the same action, said in a word. */}
          <div className="detail-head form-head">
            <h2 className={'detail-title' + (adding ? ' add-heading' : '')}>{heading}</h2>
            {/* Editing keeps Cancel and Save up here (Stacia, 2026-09-13).
                Adding has them at the end of the green card instead, after
                the match step (Stacia, 2026-11-14). */}
            {!adding && (
            <div className="detail-head-actions">
              <button
                type="button"
                className="ghost form-action"
                onClick={onCancel}
                disabled={busy}
              >
                Cancel
              </button>
              <button type="submit" className="form-action" disabled={busy || !dirty}>
                {saving ? 'Saving…' : dirty ? 'Save changes' : 'No changes'}
              </button>
            </div>
            )}
          </div>

          <div className="form-body">
            {saveError && (
              <p className="error" role="alert">
                Could not save: {saveError}
              </p>
            )}

            {adding ? (
              /* One card holding everything the search uses, with the button
                 inside it. The old layout put its instructions at the top and
                 the button five fields below them, so on a phone the last step
                 of a three-step instruction was off the screen. */
              /* Stacia's wording and order, 2026-11-14: one line of
                 instruction, the fields with bold labels, then Add to Shelf
                 and Cancel at the end of the card, after the match step. */
              <div className="find-card">
                {/* ⚠ Draft wording (2026-11-29). Dana's pick A1: the whole-
                    shelf route starts where adding already starts. */}
                {onBulk && (
                  <p className="find-card-bulk">
                    <button type="button" className="link-button" onClick={onBulk} disabled={busy}>
                      Add a whole shelf from photos
                    </button>
                  </p>
                )}
                {titleField}
                {typeField}
                {matchBlock}
                <div className="find-card-actions">
                  <button
                    type="button"
                    className="ghost form-action"
                    onClick={onCancel}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="form-action" disabled={busy || !dirty}>
                    {saving ? 'Saving…' : 'Add to Shelf'}
                  </button>
                </div>
                <p className="find-card-next">Add a cover and fill out optional details.</p>
              </div>
            ) : (
              <>
                {titleField}
                {typeField}
                {yearField}
                {matchBlock}
              </>
            )}

            {/* Only the title is required. Saying so outright is what stops
                the fourteen controls below reading as fourteen more questions
                that have to be answered before anything can be saved. */}
            {!adding && (
              <div className="form-divider">
                <strong>That’s the part that matters.</strong>
                Everything below is optional — add it now, or any time later.
              </div>
            )}

            {/* The cover comes first among the optional things because it is
                the one somebody can see from across the room, and because on
                a phone it is done standing at the shelf with the case in
                hand. Nothing is uploaded until Save. */}
            <p className="group-label">Cover</p>

            <PosterPicker
              film={film}
              chosen={poster}
              upcoming={placeholderPosterWrite({
                film: adding ? null : film,
                match,
                matchTouched: adding || matchTouched,
                coverTouched: Boolean(poster),
              })}
              onChoose={setPoster}
              // Backing out — of a new pick, or of a removal not yet saved.
              // Either way the poster becomes untouched again, which is what
              // keeps it out of the write entirely.
              onRevert={() => setPoster(null)}
              // Removing the cover the film actually has. A real instruction,
              // and it has to survive to the write as three explicit nulls.
              onRemove={() => setPoster({ cleared: true })}
              disabled={busy}
            />

            <p className="group-label">Your copy</p>

            <CheckList
              label="Formats"
              selected={form.formats}
              offered={options.format}
              onChange={set('formats')}
            />

            <label htmlFor="film-edition">
              Edition or contents
              {/* A textarea: four box sets list what is in them here, across
                  several lines, and an <input> silently collapses newlines. */}
              <textarea
                id="film-edition"
                data-enter="newline"
                rows={2}
                placeholder="optional — “Volume 1”, or what a box set contains"
                value={form.edition}
                onChange={(e) => set('edition')(e.target.value)}
              />
            </label>

            {/* Shown only for a series, because only a series has one. It is
                normally written by the TMDB picker above — a box set is not a
                season, and conflating the two is what sent "Volume 1" into
                this column in the first place. It stays typeable: when TMDB
                has no season list, or the lookup fails, the picker says to
                type it here, and a read-only box would make that a lie. */}
            {isSeries && (
              <label htmlFor="film-season">
                Season
                <input
                  id="film-season"
                  type="text"
                  placeholder={adding ? 'picked above, or type it' : 'optional'}
                  value={form.season}
                  onChange={(e) => set('season')(e.target.value)}
                />
              </label>
            )}

            <PickList
              label="Status"
              id="film-status"
              value={form.status}
              offered={options.status}
              onChange={set('status')}
            />
            <PickList
              label="Bought from"
              id="film-vendor"
              value={form.vendor}
              offered={options.vendor}
              onChange={set('vendor')}
            />

            <div className="form-pair">
              <div>
                <label htmlFor="film-cost">
                  Spent
                  <input
                    id="film-cost"
                    type="text"
                    inputMode="decimal"
                    placeholder="unknown"
                    value={form.cost}
                    onChange={(e) => set('cost')(e.target.value)}
                    aria-invalid={Boolean(errors.cost)}
                  />
                </label>
                <FieldError message={errors.cost} />
              </div>
              <div>
                <label htmlFor="film-market">
                  Market value
                  <input
                    id="film-market"
                    type="text"
                    inputMode="decimal"
                    placeholder="unknown"
                    value={form.market_value}
                    onChange={(e) => set('market_value')(e.target.value)}
                    aria-invalid={Boolean(errors.market_value)}
                  />
                </label>
                <FieldError message={errors.market_value} />
              </div>
            </div>
            <p className="form-hint muted">
              Leave either blank if you don’t know it. Blank means unknown, not
              zero — the totals count them separately.
            </p>

            <div className="form-pair">
              <div>
                <label htmlFor="film-acquired">
                  Acquired
                  <input
                    id="film-acquired"
                    type="date"
                    value={form.acquired_on}
                    onChange={(e) => set('acquired_on')(e.target.value)}
                    aria-invalid={Boolean(errors.acquired_on)}
                  />
                </label>
                <FieldError message={errors.acquired_on} />
              </div>
              <div>
                <label htmlFor="film-watched">
                  Last watched
                  <input
                    id="film-watched"
                    type="date"
                    value={form.last_watched_on}
                    onChange={(e) => {
                      setForm((f) => ({
                        ...f,
                        last_watched_on: e.target.value,
                        // A date and "never watched" cannot both be true.
                        never_watched: e.target.value ? false : f.never_watched,
                      }))
                    }}
                    aria-invalid={Boolean(errors.last_watched_on)}
                  />
                </label>
                <FieldError message={errors.last_watched_on} />
                <label className="check-item never-watched">
                  <input
                    type="checkbox"
                    checked={form.never_watched}
                    onChange={(e) => {
                      const never = e.target.checked
                      setForm((f) => ({
                        ...f,
                        never_watched: never,
                        last_watched_on: never ? '' : f.last_watched_on,
                      }))
                    }}
                  />
                  Never watched
                </label>
              </div>
            </div>

            <p className="group-label">Tags</p>

            <PickList
              label="Universe"
              id="film-universe"
              value={form.universe}
              offered={options.universe}
              onChange={set('universe')}
            />

            {/* Times of year (Stacia, 2026-10-25). Several per film, so
                boxes like Formats; a short list, so no search box. */}
            <CheckList
              label="Occasion"
              selected={form.occasions}
              offered={options.occasion}
              onChange={set('occasions')}
            />

            <TokenPicker
              id="film-genres"
              label="Genres"
              selected={form.genres}
              offered={options.genre}
              onChange={set('genres')}
              highlight={autoGenres}
              note={
                autoGenres.length > 0
                  ? 'The marked ones came from TMDB. Tap any to remove it.'
                  : null
              }
            />

            {/* A gap in the list, said where somebody would care about it.
                Silently dropping these is what made the old mapping drift:
                the genre list lives in the database and the translation lived
                in code, so a missing word stayed missing for ever. */}
            {unmappedGenres.length > 0 && (
              <p className="form-hint muted">
                TMDB also called this{' '}
                {unmappedGenres.map((name, i) => (
                  <span key={name}>
                    {i > 0 && (i === unmappedGenres.length - 1 ? ' and ' : ', ')}
                    <strong>{name}</strong>
                  </span>
                ))}
                {unmappedGenres.length === 1 ? ', which isn’t' : ', which aren’t'} on
                your list. Add {unmappedGenres.length === 1 ? 'it' : 'them'} under
                Manage lists and TMDB will tick {unmappedGenres.length === 1 ? 'it' : 'them'}{' '}
                from then on.
              </p>
            )}

            {!adding && onDelete && (
              <div className="form-danger">
                {deleteError && (
                  <p className="error" role="alert">
                    Could not delete: {deleteError}
                  </p>
                )}

                {confirmingDelete ? (
                  <>
                    {/* The title is spelled out rather than called "this film".
                        A confirmation that does not name what it is about is
                        not a confirmation; it is a second button. */}
                    <p className="form-danger-ask">
                      Permanently remove <strong>“{displayTitle(film.title)}”</strong>{' '}
                      from the shelf? This cannot be undone.
                    </p>
                    {/* Deleting a film deletes everyone's ratings and
                        comments on it, not only your own (review B4).
                        Wording approved by Stacia, 2026-11-15. */}
                    {reviewCount > 0 && (
                      <p className="form-danger-ask">
                        {reviewCount === 1
                          ? 'Its 1 rating or comment will be removed too.'
                          : `Its ${reviewCount} ratings and comments will be removed too.`}
                      </p>
                    )}
                    <div className="form-danger-actions">
                      <button
                        type="button"
                        className="ghost form-action"
                        onClick={() => setConfirmingDelete(false)}
                        disabled={deleting}
                      >
                        Keep it
                      </button>
                      <button
                        type="button"
                        className="danger form-action"
                        disabled={deleting}
                        onClick={async () => {
                          setDeleteError(null)
                          setDeleting(true)
                          // try/finally, as saving has: while `deleting` is
                          // true every way out of the form is refused, so it
                          // must always let go (review B6, 2026-11-15).
                          try {
                            const result = await onDelete()
                            // Same rule as saving: the panel stays put unless
                            // the database confirmed the row is gone.
                            if (result?.error) setDeleteError(result.error)
                          } catch (thrown) {
                            console.error('The film form failed while deleting:', thrown)
                            setDeleteError(
                              `Something went wrong. Close this form and see if the film is still there. (${thrown?.message ?? String(thrown)})`,
                            )
                          } finally {
                            setDeleting(false)
                          }
                        }}
                      >
                        {deleting ? 'Removing…' : 'Remove for good'}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ghost form-danger-open"
                    onClick={() => {
                      setConfirmingDelete(true)
                      setReviewCount(null)
                      countReviews?.().then(setReviewCount, () => setReviewCount(null))
                    }}
                    disabled={busy}
                  >
                    Remove this film from the shelf
                  </button>
                )}
              </div>
            )}

          </div>
        </form>
      </div>
    </div>
  )
}
