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

const NOISE = [
  /\[[^\]]*\]/g, // "[Blu-ray]", "[4K UHD]"
  /\((?:[^()]*\b(?:blu[\s-]?ray|dvd|4k|uhd|digital|widescreen|full\s*screen|edition|region|steelbook|import|copy|disc|pack|set)\b[^()]*)\)/gi,
  /\b(?:blu[\s-]?ray|dvds?|4k|uhd|ultra\s*hd|digital(?:\s*copy|\s*hd)?|hd|widescreen|full\s*screen|fullscreen|ws|steelbook|combo\s*pack|special\s*edition|collector'?s\s*edition|limited\s*edition|anniversary\s*edition|\d+(?:-|\s)?disc|region\s*\w+|new|sealed)\b/gi,
  /\bmovie\b$/i,
]

/**
 * Turns a retail product name into a TMDB search phrase.
 *
 * "The Matrix (4K Ultra HD + Blu-ray + Digital)" → { query: "The Matrix",
 * formats: ["4K", "Blu-ray", "Digital"], series: false }. It never guesses a
 * film; it only strips what TMDB would choke on.
 */
export function cleanProductTitle(raw) {
  const original = String(raw ?? '').trim()
  const formats = FORMAT_WORDS.filter(([, re]) => re.test(original)).map(([name]) => name)
  const series = /\bseasons?\b|\bseries\b|complete\s+(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))/i.test(original)

  let query = original
  for (const re of NOISE) query = query.replace(re, ' ')
  query = query
    .replace(/[+&/|,:;]+\s*$/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s*[-–—:+&/|,]\s*$/g, '')
    .replace(/^\s*[-–—:+&/|,]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  // Strip a trailing separator left behind once the format words are gone.
  query = query.replace(/[\s\-–—:+&/|,]+$/g, '').trim()

  return { query: query || original, formats, series }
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
      e.note,
    ]
      .map(csvCell)
      .join(','),
  )
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n'
}
