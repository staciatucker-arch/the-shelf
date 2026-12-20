import { posterColumns } from './poster.js'
import { genresToAdd } from './tmdbGenres.js'

// Pure helpers for the add/edit form (§6b step 6) — no React, no Supabase.
//
// The form's job is to turn one film row into editable strings and back into a
// patch. Both directions live here so the rules can be reasoned about without
// mounting a component: what counts as empty, what counts as changed, and what
// is refused before it ever reaches the database.

/** Columns this form owns. Deliberately NOT the whole row — see below. */
export const EDITABLE_FIELDS = [
  'title',
  'release_year',
  'season',
  'edition',
  'universe',
  'genres',
  'formats',
  'cost',
  'market_value',
  'acquired_on',
  'vendor',
  'status',
  'type',
  'last_watched_on',
  'never_watched',
  'occasions',
]

// What this form must never write, and why it is absent rather than disabled:
//
//   poster_url, poster_source, poster_storage_path — a poster comes from the
//   poster control (§6b step 7) by way of `posterColumns` in lib/poster.js,
//   which writes all three together or throws. `changedFields` must never
//   carry them: an edit form that could set poster_url alone would be able to
//   leave a row claiming an uploaded poster with no file behind it. The
//   poster joins the same single write at the call site, exactly as a
//   deliberately changed TMDB match does.
//
//   tmdb_id, tmdb_verified — identity is decided by a human confirming a
//   candidate, never as a side effect of editing something else. That coupling
//   is exactly what produced 213 unverified ids in the old app (HANDOFF,
//   "Adding a title"). The confirm step sets these, and nothing else does.

/** Turns a film row into the form's own string-shaped state. */
export function filmToForm(film) {
  const text = (v) => (v == null ? '' : String(v))
  return {
    title: text(film.title),
    // Both edited as text so that clearing a box means "unknown" rather than
    // snapping back to a stale value.
    release_year: film.release_year == null ? '' : String(film.release_year),
    season: text(film.season),
    edition: text(film.edition),
    universe: text(film.universe),
    genres: [...(film.genres ?? [])],
    formats: [...(film.formats ?? [])],
    // Money arrives as a number and is edited as text, so that clearing the
    // box means "unknown" rather than snapping back to a stale figure.
    cost: film.cost == null ? '' : String(film.cost),
    market_value: film.market_value == null ? '' : String(film.market_value),
    acquired_on: text(film.acquired_on),
    vendor: text(film.vendor),
    status: text(film.status),
    type: text(film.type),
    last_watched_on: text(film.last_watched_on),
    never_watched: Boolean(film.never_watched),
    occasions: [...(film.occasions ?? [])],
  }
}

/** Blank optional text is stored as null, never as an empty string. */
function textOrNull(value) {
  const trimmed = String(value ?? '').trim()
  return trimmed === '' ? null : trimmed
}

function numberOrNull(value) {
  const trimmed = String(value ?? '').trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * A release year, or null.
 *
 * Refuses anything that is not four digits rather than coercing it. "199" and
 * "nineteen ninety" are mistakes, and storing 199 would put a film two
 * millennia in the past while looking like a real answer. `validateForm`
 * reports the mistake; this just declines to invent a number from it.
 */
function yearOrNull(value) {
  const trimmed = String(value ?? '').trim()
  return /^\d{4}$/.test(trimmed) ? Number(trimmed) : null
}

/**
 * What the form is asking the row to become — every editable column, resolved
 * to the types the database expects.
 */
export function formToRow(form) {
  return {
    // Multi-line titles are real: four box sets carry their contents list in
    // this column (four others carry it in `season`). Trimmed at the ends
    // only, so the lines survive.
    title: String(form.title ?? '').trim(),
    release_year: yearOrNull(form.release_year),
    // Written by the TMDB season picker, not typed.
    season: textOrNull(form.season),
    // Free text, multi-line on purpose: "Volume 1", "Part 1 (2021)", or a box
    // set's list of what is in it.
    edition: textOrNull(form.edition),
    universe: textOrNull(form.universe),
    genres: [...form.genres],
    formats: [...form.formats],
    cost: numberOrNull(form.cost),
    market_value: numberOrNull(form.market_value),
    acquired_on: textOrNull(form.acquired_on),
    vendor: textOrNull(form.vendor),
    status: textOrNull(form.status),
    type: textOrNull(form.type),
    last_watched_on: textOrNull(form.last_watched_on),
    // A date wins: the database refuses a film that is both never watched
    // and watched on a day, so a stray tick is dropped rather than refused.
    never_watched: Boolean(form.never_watched) && textOrNull(form.last_watched_on) === null,
    occasions: [...(form.occasions ?? [])],
  }
}

/**
 * Everything wrong with the form, keyed by field.
 *
 * These duplicate the table's own `check` constraints on purpose. The database
 * is still the authority — it will refuse a bad row whatever this says — but a
 * constraint violation surfaces as Postgres error text, which is not an
 * explanation anybody should have to read.
 */
export function validateForm(form, { requireType = false } = {}) {
  const errors = {}

  // Required when adding (Stacia, 2026-10-25); see TypeChooser.
  if (requireType && String(form.type ?? '').trim() === '') {
    errors.type = 'Choose what it is.'
  }

  if (String(form.title ?? '').trim() === '') {
    errors.title = 'A title is required.'
  }

  // A year is four digits or nothing. Refusing "199" matters because
  // yearOrNull would otherwise store null silently and the box would appear
  // to have been accepted; saying so is the difference between a blank
  // meaning "unknown" and a blank meaning "your typing was discarded".
  const year = String(form.release_year ?? '').trim()
  if (year !== '' && !/^\d{4}$/.test(year)) {
    errors.release_year = 'A year is four digits, like 1999 — or leave it blank.'
  }

  for (const [field, label] of [['cost', 'Spent'], ['market_value', 'Market value']]) {
    const raw = String(form[field] ?? '').trim()
    if (raw === '') continue
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) errors[field] = `${label} must be a number, or left blank.`
    else if (parsed < 0) errors[field] = `${label} cannot be negative.`
    // numeric(10, 2) — ten digits total, two after the point.
    else if (parsed > 99999999.99) errors[field] = `${label} is larger than this field can hold.`
  }

  for (const [field, label] of [
    ['acquired_on', 'Acquired'],
    ['last_watched_on', 'Last watched'],
  ]) {
    const raw = String(form[field] ?? '').trim()
    if (raw === '') continue
    // <input type="date"> yields YYYY-MM-DD or nothing, but a browser that
    // falls back to a text box can yield anything at all.
    //
    // Parsing is not enough to prove a date is real: Date.parse("2021-02-30")
    // succeeds, because JavaScript quietly rolls the surplus day over into
    // March. Postgres does not, so the row would be refused with error text
    // nobody should have to read. Requiring the parsed date to spell itself
    // back out unchanged is what actually catches the 30th of February.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || new Date(raw + 'T00:00:00Z').toISOString().slice(0, 10) !== raw) {
      errors[field] = `${label} must be a real date, or left blank.`
    }
  }

  return errors
}

function sameArray(a, b) {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((value, i) => value === right[i])
}

/**
 * Only the columns that actually changed.
 *
 * The update deliberately carries a patch rather than the whole row. Sending
 * every column would mean each save rewrites twelve fields with whatever this
 * browser happened to be holding — so if Ingrid records a cost on her phone
 * while this panel sits open, saving a title here would quietly put the old
 * cost back. That is the old app's defining bug, in miniature: writing state
 * from a stale in-memory copy. A patch touches only what was edited.
 *
 * Returns null when nothing changed, so an unmodified save is no write at all.
 */
export function changedFields(film, form) {
  const next = formToRow(form)
  const patch = {}

  for (const field of EDITABLE_FIELDS) {
    // A row loaded before 2026-10-25 has no never_watched at all, which means
    // false, not a change waiting to be written.
    const before = field === 'never_watched' ? Boolean(film[field]) : film[field] ?? null
    const after = next[field]

    if (Array.isArray(after)) {
      if (!sameArray(before ?? [], after)) patch[field] = after
      continue
    }
    if (before !== after) patch[field] = after
  }

  return Object.keys(patch).length === 0 ? null : patch
}

/**
 * The offered pick-list values, plus whatever this film already holds.
 *
 * A value can be on a film and absent from the list — it was archived, or the
 * old sheet held a spelling the pick list never had. Offering only the list
 * would mean a checkbox group silently dropping that value the moment anybody
 * saved anything else about the film, and a genre disappearing because someone
 * corrected a title is precisely the kind of quiet loss this rebuild exists to
 * stop. So current values are always shown, whatever the list says.
 */
export function withCurrent(offered, current) {
  const extras = (current ?? []).filter((value) => value && !offered.includes(value))
  return [...offered, ...extras.sort((a, b) => a.localeCompare(b))]
}

/* ---------------------------------------------------------------------------
   Adding a new film (§6b step 6, second part)
   ------------------------------------------------------------------------ */

/** A form holding nothing — the starting state for a new film. */
export function blankForm() {
  return filmToForm({})
}

/**
 * What a confirmed TMDB match is allowed to change about the form.
 *
 * Writes the accurate title, and either the chosen season or the year.
 *
 *   **The title is replaced.** What somebody types into the search box is a
 *   fragment meant to find the film — "battlestar", "2001 space" — not the
 *   name they want on the shelf. Leaving it as typed is how a card ended up
 *   reading "Battlestar" instead of "Battlestar Galactica". Getting the
 *   accurate title is half the reason for searching at all; it stays editable
 *   afterwards for the cases that need their own wording.
 *
 *   **A chosen season beats a year.** Picking season 3 is a deliberate act
 *   performed a moment ago, so it wins over whatever the box held. The year,
 *   by contrast, is only ever *offered*: it fills a blank and never replaces
 *   something a person typed, because a year already in the box is a human
 *   statement about a specific edition while TMDB's is a guess about which
 *   record matched.
 *
 *   **It never touches the poster.** Confirming "this is Alien (1979)" says
 *   what the film *is*; it says nothing about which picture belongs on the
 *   shelf, and a scan beats TMDB art permanently rather than until the next
 *   time somebody confirms a match (HANDOFF, "Identity and artwork").
 *
 *   **Genres are added, never removed.** TMDB's genres are broad and the
 *   shelf's are personal, so a match may only ever suggest: anything already
 *   ticked stays ticked, whatever TMDB thinks.
 *
 *   `genreOptions` is the shelf's **live** genre list, and passing it is what
 *   makes the mapping follow the list rather than a table in the source. Left
 *   out, nothing maps — which is the right answer for a caller that does not
 *   know what genres exist, and never a reason to fall back on a guess.
 */
export function applyMatch(form, match, { season = null, genreOptions = null } = {}) {
  if (!match) return form
  const next = { ...form }

  if (match.title) next.title = String(match.title)

  // The year is offered, never imposed: it fills a blank and leaves alone a
  // year somebody typed, which is a statement about a specific edition.
  if (match.year != null && String(form.release_year ?? '').trim() === '') {
    next.release_year = String(match.year)
  }

  // A season is a deliberate choice made a moment ago, so it wins outright.
  if (season != null) next.season = seasonLabel(season)

  // Only ever what TMDB actually sent, and only what this shelf has a word
  // for. `tmdb-search` omits `genres` entirely until it is redeployed to
  // include them, and an absent list has to add nothing rather than read as
  // "this film has no genres".
  const gained = genresToAdd(form.genres, match.genres, genreOptions)
  if (gained.length > 0) next.genres = [...(form.genres ?? []), ...gained]

  return next
}

/**
 * What a confirmed match just changed about the form, in words.
 *
 * Confirming rewrites the title, may fill the year, may set the season and may
 * tick genres — all at once, in fields that are either scrolled away or not
 * yet reached. Help that nobody can see reads as a glitch, and a field filled
 * in silently is one nobody thinks to check. So the form says what it did.
 *
 * Returns the changed things as phrases, in the order they appear on screen;
 * an empty array when the match changed nothing visible.
 */
export function describeFill(before, after) {
  const parts = []
  const text = (v) => String(v ?? '')

  if (text(after.title) !== text(before.title)) parts.push('the title')
  if (text(after.release_year) !== text(before.release_year)) parts.push('the year')
  if (text(after.season) !== text(before.season)) parts.push('the season')

  const gained = (after.genres ?? []).filter((g) => !(before.genres ?? []).includes(g))
  if (gained.length === 1) parts.push('one genre')
  else if (gained.length > 1) parts.push(`${gained.length} genres`)

  return parts
}

/** "a", "a and b", "a, b and c" — how the shelf's copy lists things. */
export function joinPhrases(parts) {
  const list = (parts ?? []).filter(Boolean)
  if (list.length === 0) return ''
  if (list.length === 1) return list[0]
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

/**
 * How a season is written into `season`.
 *
 * TMDB names most seasons "Season 1" already, and names season 0 "Specials",
 * so its own label is used where there is one rather than inventing a format
 * that disagrees with the source. A bare number is accepted for convenience.
 */
export function seasonLabel(season) {
  if (season == null) return ''
  if (typeof season === 'number') return `Season ${season}`
  const name = String(season.name ?? '').trim()
  if (name) return name
  return season.season_number == null ? '' : `Season ${season.season_number}`
}

/**
 * The complete row for a brand-new film — written once, with everything on it.
 *
 * The id is minted here, in the browser, rather than left to the database's
 * default. That is what lets the insert be a single statement carrying the
 * title, the pick lists, the confirmed match and (later, §6b step 7) a poster
 * already uploaded against this id — instead of an insert followed by a patch.
 * A half-written film that exists for a moment with nothing on it is the
 * failure mode this shape rules out.
 *
 * `tmdb_verified` is true only when a human confirmed a candidate, and false
 * otherwise. It is never set as a side effect of anything else: that coupling
 * is what left 213 inherited ids unverified, roughly one in twelve of them
 * pointing at a different film.
 */
/**
 * The patch for a match that a person deliberately changed while editing.
 *
 * Kept out of `changedFields` on purpose: EDITABLE_FIELDS must never contain
 * `tmdb_id`, or an ordinary edit could move a film's identity as a side
 * effect of changing its vendor. This is the one, explicit route, and it is
 * only called when somebody confirmed or cleared a match by hand.
 *
 * **It always clears `dtdd_media_id`.** That column points at trigger data
 * cached for the film the OLD id named. Leaving it in place while the id
 * moves would show one title's content warnings under another title's name,
 * which is the exact failure the trigger design exists to prevent — and it
 * would appear silently, at step 9, long after the edit.
 */
/** 'movie' or 'tv' for a confirmed candidate. Every candidate carries one. */
function kindOfMatch(match) {
  return match?.kind === 'tv' ? 'tv' : 'movie'
}

export function matchPatch(match, { season = null } = {}) {
  if (!match) {
    // Cleared. "Not yet checked" is honest; a stale id is not.
    return { tmdb_id: null, tmdb_kind: null, tmdb_verified: false, dtdd_media_id: null, season_number: null }
  }
  return {
    tmdb_id: match.tmdb_id,
    // Which of TMDB's two lists the number came from, stored beside it so
    // the pair can never be re-read through a later change of Type (A2).
    tmdb_kind: kindOfMatch(match),
    // True because a human just confirmed this candidate, which is the only
    // thing that ever sets it.
    tmdb_verified: true,
    dtdd_media_id: null,
    season_number: seasonNumber(season),
  }
}

export function newFilmRow(form, { id, match = null, season = null, poster = null, placeholder = null } = {}) {
  const row = formToRow(form)

  // Poster columns are absent unless a poster was actually stored against
  // this id, and then they arrive as a complete set of three built by
  // `posterColumns` — the only thing that can make one, and which throws
  // rather than hand back a partial set. The form still cannot write a
  // poster; it can only carry one that has already been uploaded.
  return {
    ...row,
    // A TMDB placeholder only when no photo was stored (poster.js).
    ...(poster ? posterColumns(poster) : placeholder ?? {}),
    id,
    tmdb_id: match ? match.tmdb_id : null,
    tmdb_kind: match ? kindOfMatch(match) : null,
    tmdb_verified: Boolean(match),
    // Set only when a human picked the season from TMDB's list, so a number
    // here is known rather than parsed out of free text. Null makes trigger
    // warnings fall back to the whole series, which the badge must then say.
    // And only while the label still says what the picker wrote: a season
    // picked and then retyped is a typed season (review B1).
    season_number: seasonNumberForLabel(form.season, season),
  }
}

// --- keeping the season's label and its number in step (review B1) ----------
//
// A film carries its season twice: `season`, the words on the card, and
// `season_number`, which the trigger-warning lookup reads. Only the TMDB
// picker may set the number, so a number means "a person chose this season
// from TMDB's list". Until 2026-10-11 the two could drift apart three ways —
// retyping the label kept the old number; choosing "Not a single season" or
// re-matching dropped the number and kept the label. Either way a card could
// say "Season 3" above warnings for season 2, or for the whole run.
//
// The rule now: the number is stored only beside the exact label the picker
// wrote, and a label the picker wrote does not outlive its number.

/**
 * The number that may be stored beside `label`: the picked season's, and only
 * while the label is still the one the picker wrote for it.
 */
export function seasonNumberForLabel(label, picked) {
  if (picked == null) return null
  const typed = String(label ?? '').trim()
  return typed !== '' && typed === seasonLabel(picked) ? seasonNumber(picked) : null
}

/**
 * True when the label in the form was written by the TMDB picker rather than
 * typed — by a pick made in this session, or, failing that, by one stored
 * earlier (a film with a number, whose label has not been touched since).
 *
 * This is what decides whether clearing a season may also clear its label. A
 * typed label is somebody's own words and is never removed for them.
 */
export function isPickerWrittenLabel(label, { picked = null, film = null } = {}) {
  const typed = String(label ?? '').trim()
  if (typed === '') return false
  if (picked != null) return typed === seasonLabel(picked)
  return Boolean(film) && film.season_number != null && typed === String(film.season ?? '').trim()
}

/**
 * What an EDIT must write to `season_number`, as a patch fragment — `{}` when
 * the stored number is still right.
 *
 * Spread AFTER `matchPatch`, so it has the last word on this one column.
 */
export function seasonNumberPatch(film, form, { picked = null, matchTouched = false } = {}) {
  if (picked != null) return { season_number: seasonNumberForLabel(form.season, picked) }
  // The match was changed or cleared without a season being picked, so
  // whatever number the row has describes a choice that no longer stands.
  if (matchTouched) return { season_number: null }
  // Nothing about the match changed. The stored number survives exactly as
  // long as the label it was stored with.
  const label = String(form.season ?? '').trim()
  if (film?.season_number != null && label !== String(film.season ?? '').trim()) {
    return { season_number: null }
  }
  return {}
}

/** The number of a picked season, or null. Season 0 is "Specials" and real. */
export function seasonNumber(season) {
  if (season == null) return null
  if (typeof season === 'number') return Number.isInteger(season) ? season : null
  const n = season.season_number
  return Number.isInteger(n) ? n : null
}

// --- which face the match block shows ---------------------------------------
//
// Redesigned with Stacia on 2026-10-11. On the edit form the block used to be
// a green-bordered box reading "TMDB 603" — the most eye-catching thing on the
// screen, and a number that meant nothing to the person looking at it. Now it
// says what it is for, and shrinks to a line once there is nothing to do.
//
//   'confirmed' — a candidate was confirmed in THIS session: its title and
//                 year, the season picker, the receipt of what was filled in
//   'search'    — the search is on screen (always, while adding; while
//                 editing, once it has been asked for)
//   'matched'   — editing a film a person confirmed earlier: one quiet line
//   'boxset'    — editing a box set with no confirmed match: sets are not
//                 matched, so offering to confirm one would contradict that
//   'ask'       — editing anything else that is not confirmed: the
//                 explanation, and a button to confirm it now
//
// An id nobody confirmed counts as NOT matched. Roughly one inherited id in
// twelve named a different film, so an unchecked guess is not shown as a
// match — the same rule `dtdd-lookup` is specified to follow.
export function matchPanelState({
  editing = false,
  confirmedNow = false,
  searching = false,
  existingId = null,
  existingVerified = false,
  isBoxSet = false,
} = {}) {
  if (confirmedNow) return 'confirmed'
  if (!editing || searching) return 'search'
  if (existingId != null && existingVerified) return 'matched'
  return isBoxSet ? 'boxset' : 'ask'
}
