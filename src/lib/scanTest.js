// Pure helpers for the barcode scan test (scan-test.html) — no React, no
// network, no DOM.
//
// The scan test exists to answer one question before anything is built for
// real: what share of the discs on the shelf go from a barcode to the right
// TMDB film? It never writes to the shelf. Its log lives on the device and
// leaves only as a CSV the person chooses to download.

/** A UPC-A (12), EAN-13 (13) or EAN-8 (8) code, digits only. */
export function normaliseCode(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '')
  return [8, 12, 13].includes(digits.length) ? digits : null
}

// Words retail listings bolt onto a film's name. Removed before searching
// TMDB, and the format ones are reported so the person can see what was read.
const FORMAT_WORDS = [
  ['4K', /\b4k\b|\buhd\b|ultra\s*hd/i],
  ['Blu-ray', /blu[\s-]?ray|\bbd\b/i],
  ['DVD', /\bdvds?\b/i],
  ['Digital', /\bdigital\b/i],
]

// A format word, or a bracket, marks where the film's name ends and the
// listing's sales copy begins. Everything from there on is dropped: Nano's
// first scans came back as "Torn Curtain [DVD] Feature Modern Classic Action
// Mystery Thriller…" and "The Fifth Element BLU-RAY Rmst".
const FORMAT_CUT =
  /[[(]|\b(?:blu[\s-]?ray|dvds?|4k|uhd|ultra\s*hd|hd\s*dvd|vhs|digital\s*(?:copy|hd)?|widescreen|wide\s*screen|full\s*screen|fullscreen|steelbook|rmst|remastered|restored|special\s*edition|collector'?s\s*edition|limited\s*edition|deluxe\s*edition|anniversary\s*edition|director'?s\s*cut|unrated|combo\s*pack|\d+(?:-|\s)?discs?|\d+(?:-|\s)?pack|region\s*\w+|import|sealed|brand\s*new|new\s*(?:&|and)\s*sealed)\b/i

const LEADING_NOISE = /^(?:\s*(?:[[(][^\])]*\b(?:blu[\s-]?ray|dvds?|4k|uhd)\b[^\])]*[\])]|blu[\s-]?ray|dvds?|4k|uhd|ultra\s*hd)\s*[:\-–—]?\s*)+/i

function tidy(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–—:+&/|,.]+$/g, '')
    .replace(/^[\s\-–—:+&/|,.]+/g, '')
    .trim()
}

/**
 * Turns a retail product name into a TMDB search phrase.
 *
 * "The Matrix (4K Ultra HD + Blu-ray + Digital)" → { query: "The Matrix",
 * formats: ["4K", "Blu-ray", "Digital"], series: false }. It never guesses a
 * film; it only cuts away what TMDB would choke on. `fallbacks` are shorter
 * searches to try, in order, when the first finds nothing.
 */
export function cleanProductTitle(raw) {
  const original = String(raw ?? '').trim()
  const formats = FORMAT_WORDS.filter(([, re]) => re.test(original)).map(([name]) => name)
  const series = /\bseasons?\b|\bseries\b|complete\s+(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))/i.test(original)

  let text = original.replace(LEADING_NOISE, '')
  // The first cut point after the start: a title may open with its own
  // brackets, as "(500) Days of Summer" does.
  const cutRe = new RegExp(FORMAT_CUT.source, 'gi')
  const cut = [...text.matchAll(cutRe)].find((m) => m.index > 0)
  if (cut) text = text.slice(0, cut.index)
  let query = tidy(text.replace(/\bmovie\b$/i, ''))
  if (!query) query = original

  // Shorter tries for when TMDB finds nothing: the part before a colon (a
  // subtitle the listing added), then the words dropped one at a time from
  // the end, down to two.
  const fallbacks = []
  const add = (q) => {
    const t = tidy(q)
    if (t && t.toLowerCase() !== query.toLowerCase() && !fallbacks.some((f) => f.toLowerCase() === t.toLowerCase())) fallbacks.push(t)
  }
  if (query.includes(':')) add(query.split(':')[0])
  const words = query.split(' ')
  for (let n = words.length - 1; n >= 2 && fallbacks.length < 5; n--) add(words.slice(0, n).join(' '))

  return { query, formats, series, fallbacks }
}

/**
 * The outcomes a scan can end in. `first` and `listed` and `edited` are
 * successes; the rest are the misses the test is counting.
 */
export const OUTCOMES = {
  first: 'Right film, top result',
  listed: 'Right film, lower in the list',
  edited: 'Right film after editing the search',
  wrong: 'TMDB had no right answer',
  noProduct: 'Barcode not found',
  skipped: 'Skipped',
}

const SUCCESS = new Set(['first', 'listed', 'edited'])

/** Running totals for the log. Skipped scans are left out of every rate. */
export function summarise(log) {
  const counted = log.filter((e) => e.outcome && e.outcome !== 'skipped')
  const total = counted.length
  const by = Object.fromEntries(Object.keys(OUTCOMES).map((k) => [k, 0]))
  for (const e of log) if (e.outcome in by) by[e.outcome] += 1
  const success = counted.filter((e) => SUCCESS.has(e.outcome)).length
  const productFound = counted.filter((e) => e.outcome !== 'noProduct').length
  const pct = (n, d) => (d === 0 ? null : Math.round((n / d) * 1000) / 10)
  return {
    total,
    by,
    success,
    // The headline: of every disc scanned, how many reached the right film.
    successRate: pct(success, total),
    // Where the misses happen: at the barcode database, or at TMDB.
    productRate: pct(productFound, total),
    tmdbRate: pct(success, productFound),
    // How often a fully automatic "take the top result" would have been right.
    firstRate: pct(by.first, total),
    ...coverStats(counted, pct),
  }
}

// Product photos (2026-12-06, Nano): of the scans whose barcode was found,
// how many brought a photo, and of those judged, how many showed this exact
// edition's cover. Scans logged before photos were shown carry no
// imageCount and are left out of both.
function coverStats(counted, pct) {
  const withInfo = counted.filter((e) => e.outcome !== 'noProduct' && typeof e.imageCount === 'number')
  const withPhoto = withInfo.filter((e) => e.imageCount > 0)
  const judged = withPhoto.filter((e) => e.coverUsable === true || e.coverUsable === false)
  const usable = judged.filter((e) => e.coverUsable === true).length
  return {
    photoChecked: withInfo.length,
    photoCount: withPhoto.length,
    photoRate: pct(withPhoto.length, withInfo.length),
    coverJudged: judged.length,
    coverUsable: usable,
    coverRate: pct(usable, judged.length),
  }
}

function csvCell(value) {
  const s = value == null ? '' : String(value)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const CSV_COLUMNS = [
  'scanned_at',
  'code',
  'product_title',
  'search_query',
  'formats_read',
  'outcome',
  'outcome_label',
  'tmdb_id',
  'tmdb_title',
  'tmdb_year',
  'result_rank',
  'image_count',
  'cover_usable',
  'note',
]

export function toCsv(log) {
  const rows = log.map((e) =>
    [
      e.scannedAt,
      e.code,
      e.productTitle,
      e.query,
      (e.formats ?? []).join(' + '),
      e.outcome,
      OUTCOMES[e.outcome] ?? '',
      e.tmdbId,
      e.tmdbTitle,
      e.tmdbYear,
      e.rank,
      e.imageCount,
      e.coverUsable === true ? 'yes' : e.coverUsable === false ? 'no' : '',
      e.note,
    ]
      .map(csvCell)
      .join(','),
  )
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n'
}
