import { displayTitle, titleSortKey } from './collection.js'
import { applyMatch, blankForm, newFilmRow } from './filmForm.js'
import { tmdbPlaceholderColumns } from './poster.js'
import { kindOf } from './wishlist.js'

// Adding a whole shelf at once — pure rules, no React, no Supabase.
//
// The flow (Stacia, 2026-11-29, after the shelf-photo test with Marc and
// Dana): photos of a shelf are read for titles, each title gets TMDB's best
// guesses, and a person ticks the ones that are right. Nothing is added that
// nobody ticked. The rules that make that safe live here, where they can be
// tested:
//
//   * A reading is only a search term. It is never a match, and it is never
//     what ends up on the shelf unless nobody can match it and a person
//     chooses to add it as it was read (synnack's init.system has no TMDB
//     record at all).
//   * "Already on your shelf" means the same TMDB record a person confirmed
//     before — and, for a show, the same season. A similar title alone is a
//     note, never a skip: Ju-on (2002) is not The Grudge (2004).
//   * A show is added only once someone has chosen its season from TMDB's
//     list, or chosen "not a single season". A season read off a spine is a
//     hint for the search, never a number on the row: the number is what
//     trigger lookups read, and only a person may set it (review B1).

/**
 * Turn what the photo reader returned into one entry per spine.
 *
 * Accepts strings or `{ title, season, kind, format, year, edition, sure,
 * doubt }` (kind is the reader's guess: film, series, box_set, music or
 * unsure; format is what the spine shows: DVD, Blu-ray, 4K or unknown; year
 * and edition only when printed on the spine; sure is false when any part of
 * the title was a guess, and doubt says why). Blank titles go. Overlapping
 * photos (left half, right half) read the same spine twice, so a repeat of
 * the same title and season is dropped, keeping the first, unless the first
 * was unsure and the repeat is sure.
 */
export function cleanReadings(readings) {
  const seen = new Map()
  const out = []
  for (const raw of readings ?? []) {
    const obj = typeof raw === 'string' ? {} : raw ?? {}
    const title = displayTitle(typeof raw === 'string' ? raw : obj.title).replace(/\s+/g, ' ')
    if (title === '') continue
    const season = seasonHint(obj.season)
    const kind = KINDS.has(obj.kind) ? obj.kind : 'unsure'
    const reading = {
      title,
      season,
      kind,
      format: FORMATS.has(obj.format) ? obj.format : null,
      year: yearHint(obj.year),
      edition: textOrNull(obj.edition),
      // Typed titles are what a person meant, so they count as sure.
      sure: obj.sure !== false,
      doubt: obj.sure === false ? textOrNull(obj.doubt) : null,
    }
    // A title in another script has no sort key (it keeps only a-z and 0-9),
    // so it is compared as written instead, or every one would collide.
    const key = `${titleSortKey(title) || title.toLowerCase()}|${season ?? ''}`
    if (seen.has(key)) {
      const i = seen.get(key)
      if (!out[i].sure && reading.sure) out[i] = reading
      continue
    }
    seen.set(key, out.length)
    out.push(reading)
  }
  return out
}

const FORMATS = new Set(['DVD', 'Blu-ray', '4K'])

function yearHint(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1880 && n <= 2100 ? n : null
}

function textOrNull(value) {
  const text = String(value ?? '').trim()
  return text === '' ? null : text
}

const KINDS = new Set(['film', 'series', 'box_set', 'music', 'unsure'])

function seasonHint(value) {
  const n = Number(value)
  return value != null && value !== '' && Number.isInteger(n) && n >= 0 ? n : null
}

/** Every title in a list of lines, as the paste box and tests feed them in. */
export function readingsFromText(text) {
  return cleanReadings(
    String(text ?? '')
      .split('\n')
      .map((line) => line.replace(/^\s*[-*•\d.)]+\s+/, '').trim()),
  )
}

const MIN_WORDS_KEY = 4

/**
 * What the shelf already holds that this entry might be.
 *
 * Returns `{ owned, lookalikes }`:
 *
 *   owned       a film confirmed against the same TMDB record (same list,
 *               film or TV). For a show, only when the season chosen here is
 *               the season that film has — Supernatural season 4 is new even
 *               though season 1 is on the shelf. A show with no season chosen
 *               yet is never "owned": we cannot tell.
 *   lookalikes  films whose title reads like this one, by the same rule the
 *               shelf's search uses (articles and punctuation ignored), or
 *               whose title contains this one as whole words, or the other way
 *               round ("The Grudge" inside "Ju-on: The Grudge"). Only ever a
 *               note — The Thing (1982) and (2011) look alike and are two
 *               films.
 */
export function shelfCheck({ match = null, season = undefined, readTitle = '' } = {}, films = []) {
  let owned = null
  const lookalikes = []
  const keys = new Set([titleSortKey(match?.title), titleSortKey(readTitle)].filter(Boolean))
  const kind = match ? (match.kind === 'tv' ? 'tv' : 'movie') : null
  const chosenSeason = season === undefined ? undefined : season == null ? null : Number(season)

  for (const film of films ?? []) {
    const confirmed = Boolean(film.tmdb_verified && film.tmdb_id != null)
    const sameRecord =
      match != null && confirmed && Number(film.tmdb_id) === Number(match.tmdb_id) && kindOf(film) === kind

    if (sameRecord) {
      if (kind !== 'tv') {
        owned ??= film
        continue
      }
      const filmSeason = film.season_number == null ? null : Number(film.season_number)
      if (chosenSeason !== undefined && filmSeason === chosenSeason) {
        owned ??= film
        continue
      }
      // Another season of the same show: worth saying, not a reason to skip.
      lookalikes.push(film)
      continue
    }

    const key = titleSortKey(film.title)
    if (key === '') continue
    if ([...keys].some((k) => k === key || containsWords(k, key) || containsWords(key, k))) {
      lookalikes.push(film)
    }
  }
  return { owned, lookalikes }
}

/** True when `small` appears in `big` as whole words, and is not trivially short. */
function containsWords(big, small) {
  if (small.length < MIN_WORDS_KEY || big === small) return false
  return ` ${big} `.includes(` ${small} `)
}

/**
 * Where one row of the check-off list stands.
 *
 *   'owned'     the same record is on the shelf already: skipped, unless a
 *               person said it is another copy (another format)
 *   'season'    ticked, but a show still needs its season chosen
 *   'type'      ticked with no match, and nobody has said what it is
 *   'ready'     ticked and complete — this one will be added
 *   'open'      not ticked: nothing will happen to it
 *   'skipped'   a person said to leave it out
 */
export function rowState(row, films) {
  if (row.skipped) return 'skipped'
  // "Add another copy" — Raw on Blu-ray beside Raw on DVD is two discs.
  if (!row.extraCopy && row.match && shelfCheck({ match: row.match, season: seasonOf(row), readTitle: row.title }, films).owned) {
    return 'owned'
  }
  if (!row.ticked) return 'open'
  if (row.match) {
    if (row.match.kind === 'tv' && row.seasonChosen !== true) return 'season'
    return 'ready'
  }
  return String(row.type ?? '').trim() === '' ? 'type' : 'ready'
}

/**
 * The season for the shelf check: a chosen one; else the season read off the
 * spine, which may *skip* a row (Supernatural season 1, already on the shelf)
 * but is never written to one; else "not known yet".
 */
function seasonOf(row) {
  if (row.match?.kind !== 'tv') return undefined
  if (row.seasonChosen === true) return row.season?.season_number ?? null
  return row.seasonHint == null ? undefined : row.seasonHint
}

/** How many rows each state holds, for the summary line and the button. */
export function countStates(rows, films) {
  const counts = { owned: 0, season: 0, type: 0, ready: 0, open: 0, skipped: 0 }
  for (const row of rows ?? []) counts[rowState(row, films)] += 1
  return counts
}

/**
 * The complete film row for one ticked entry — the same shape Add film
 * writes, through the same helpers, so a film added from a photo cannot
 * differ from one added by hand.
 *
 * With a match: TMDB's title and year, genres the shelf has words for, Type
 * from the list TMDB keeps it in, and the season a person picked.
 * Without one: the title as read (or as corrected) and the Type a person
 * chose. Either way, the row's format (the spine's, or the batch's), the
 * edition printed on the spine, and, for a match, TMDB's poster as a
 * placeholder cover (Nano, 2026-12-20), exactly as Add film saves one.
 */
export function filmRowFor(row, { id, format = '', genreOptions = null } = {}) {
  const match = row.match ?? null
  const season = match?.kind === 'tv' && row.seasonChosen ? row.season ?? null : null

  let form = { ...blankForm(), title: String(row.title ?? '').trim() }
  if (match) {
    form = applyMatch(form, match, { season, genreOptions })
    form.type = match.kind === 'tv' ? 'Series' : 'Movie'
  } else {
    form.type = String(row.type ?? '').trim()
  }
  const chosenFormat = String(row.format ?? format ?? '').trim()
  form.formats = chosenFormat ? [chosenFormat] : []
  if (row.edition) form.edition = String(row.edition).trim()

  const placeholder = match ? tmdbPlaceholderColumns(match) : null
  return newFilmRow(form, { id, match, season, placeholder })
}

/**
 * What to search TMDB for. The reader gives a foreign title as printed with
 * the English one in brackets — "呪怨 (Ju-on: The Grudge)" — and TMDB finds
 * the English one; a bracket after an ordinary title is left alone.
 */
export function searchTermFor(title) {
  const text = String(title ?? '').trim()
  const m = text.match(/^(.*?)\s*\(([^()]+)\)\s*$/)
  if (m && /[^\u0000-\u024f]/.test(m[1])) return m[2].trim()
  return text
}

/**
 * Which TMDB list to look in first, from what the reader said. Box sets and
 * music are not looked up at all: sets are recorded, not matched (settled
 * 2026-09-14), and music videos are rarely on TMDB.
 */
export function searchPlan({ kind = 'unsure', season = null } = {}) {
  if (kind === 'box_set') return { search: [], type: 'Box set' }
  if (kind === 'music') return { search: [], type: 'Music' }
  if (kind === 'series' || season != null) return { search: ['Series', 'Movie'], type: '' }
  return { search: ['Movie', 'Series'], type: '' }
}

/**
 * The format a row starts with: what the spine showed, spelled the way the
 * shelf's own Format list spells it; else null, meaning "the batch's".
 */
export function formatFor(reading, formats = []) {
  const read = String(reading?.format ?? '').toLowerCase()
  if (read === '') return null
  return (formats ?? []).find((f) => String(f).toLowerCase() === read) ?? null
}

/** A new row for the check-off list, from one reading. Nothing ticked. */
export function newRow(reading, key, { formats = [] } = {}) {
  return {
    key,
    read: reading.title,
    title: reading.title,
    seasonHint: reading.season ?? null,
    kind: reading.kind ?? 'unsure',
    candidates: null,
    match: null,
    ticked: false,
    skipped: false,
    extraCopy: false,
    seasonChosen: false,
    season: null,
    type: searchPlan(reading).type,
    format: formatFor(reading, formats),
    readYear: reading.year ?? null,
    edition: reading.edition ?? null,
    sure: reading.sure !== false,
    doubt: reading.doubt ?? null,
    matchChosen: false,
    error: null,
    saved: false,
  }
}

/**
 * Why a row deserves a closer look before it is ticked, in plain words, or
 * an empty list when nothing stands out (Nano, 2026-12-20: "flag a fuzzy or
 * questionable match so the user will know to pay close attention").
 *
 * Two kinds of doubt:
 *   * the reading: the photo reader said part of the title was a guess
 *   * the match: TMDB's best guess has a different title from the spine, a
 *     different year from one printed on it, or shares its title with
 *     another film (a remake: Clash of the Titans 1981 and 2010)
 *
 * Doubts about the match go away once a person picks a match themselves.
 * A doubt about the reading stays: it is about the words on the spine.
 */
export function checkReasons(row) {
  const reasons = []
  if (row?.sure === false) {
    reasons.push(row.doubt ? `Hard to read: ${row.doubt}` : 'The spine was hard to read')
  }
  const match = row?.match
  if (!match || row.matchChosen) return reasons

  const readKey = titleSortKey(searchTermFor(row.title))
  const matchKeys = [match.title, match.original_title].map(titleSortKey).filter(Boolean)
  const titleFits =
    readKey === '' ||
    matchKeys.some((k) => k === readKey || containsWords(k, readKey) || containsWords(readKey, k))
  if (!titleFits) reasons.push(`TMDB's closest title is "${match.title}"`)

  const matchYear = Number(match.year)
  if (row.readYear && matchYear && Math.abs(matchYear - row.readYear) > 1) {
    reasons.push(`The spine says ${row.readYear}, this match is ${matchYear}`)
  } else if (!row.readYear && matchKeys.length > 0) {
    const sameTitle = (row.candidates ?? []).filter(
      (c) =>
        c !== match &&
        Number(c.tmdb_id) !== Number(match.tmdb_id) &&
        c.kind === match.kind &&
        titleSortKey(c.title) === titleSortKey(match.title),
    )
    if (sameTitle.length > 0) {
      const years = [match, ...sameTitle].map((c) => c.year).filter(Boolean)
      reasons.push(
        years.length > 1
          ? `More than one film has this title (${[...new Set(years)].sort().join(', ')}). Check the year`
          : 'More than one film has this title. Check the year',
      )
    }
  }
  return reasons
}
