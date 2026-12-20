import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkReasons, cleanReadings, formatFor, countStates, filmRowFor, newRow, readingsFromText, rowState, searchPlan, searchTermFor, shelfCheck } from './bulkAdd.js'

// The shelf the 2026-11-29 photo test ran against, cut down.
const films = [
  { id: 'g', title: 'The Grudge', tmdb_id: 1970, tmdb_kind: 'movie', tmdb_verified: true, type: 'Movie' },
  { id: 'mm', title: 'Mad Max', tmdb_id: 9659, tmdb_kind: 'movie', tmdb_verified: true, type: 'Movie' },
  { id: 's1', title: 'Supernatural S1', tmdb_id: 1622, tmdb_kind: 'tv', tmdb_verified: true, type: 'Series', season_number: 1 },
  { id: 'sc', title: 'Scream', tmdb_id: 4232, tmdb_kind: 'movie', tmdb_verified: true, type: 'Movie' },
  { id: 'u', title: 'Unchecked Film', tmdb_id: 4232, tmdb_kind: 'movie', tmdb_verified: false, type: 'Movie' },
]

const fly = { tmdb_id: 9426, kind: 'movie', title: 'The Fly', year: 1986, genres: ['Horror'] }
const juon = { tmdb_id: 11838, kind: 'movie', title: 'Ju-on: The Grudge', year: 2002 }
const scream = { tmdb_id: 4232, kind: 'movie', title: 'Scream', year: 1996 }
const supernatural = { tmdb_id: 1622, kind: 'tv', title: 'Supernatural', year: 2005 }

const basics = (list) => list.map(({ title, season, kind }) => ({ title, season, kind }))

test('cleanReadings drops blanks and the same spine read twice', () => {
  assert.deepEqual(
    basics(cleanReadings(['The Fly', '  ', { title: 'Supernatural', season: 1 }, 'the fly', { title: 'Supernatural', season: '2' }])),
    [
      { title: 'The Fly', season: null, kind: 'unsure' },
      { title: 'Supernatural', season: 1, kind: 'unsure' },
      { title: 'Supernatural', season: 2, kind: 'unsure' },
    ],
  )
})

test('readingsFromText takes one title a line and strips list markers', () => {
  assert.deepEqual(basics(readingsFromText('1. The Fly\n- The Road Warrior\n\n• synnack init.system')), [
    { title: 'The Fly', season: null, kind: 'unsure' },
    { title: 'The Road Warrior', season: null, kind: 'unsure' },
    { title: 'synnack init.system', season: null, kind: 'unsure' },
  ])
})

test('a confirmed film with the same record is owned; an unconfirmed id is not', () => {
  assert.equal(shelfCheck({ match: scream }, films).owned?.id, 'sc')
  const onlyUnchecked = films.filter((f) => f.id === 'u')
  assert.equal(shelfCheck({ match: scream }, onlyUnchecked).owned, null)
})

test('Ju-on is not The Grudge — a lookalike note, never a skip', () => {
  const { owned, lookalikes } = shelfCheck({ match: juon, readTitle: '呪怨' }, films)
  assert.equal(owned, null)
  assert.deepEqual(lookalikes.map((f) => f.id), ['g'])
})

test('a show is owned only for the same season', () => {
  assert.equal(shelfCheck({ match: supernatural, season: 1 }, films).owned?.id, 's1')
  const s4 = shelfCheck({ match: supernatural, season: 4 }, films)
  assert.equal(s4.owned, null)
  assert.deepEqual(s4.lookalikes.map((f) => f.id), ['s1'])
  assert.equal(shelfCheck({ match: supernatural }, films).owned, null, 'season unknown: cannot tell')
})

test('short titles do not count as contained ("Max" is not Mad Max)', () => {
  assert.deepEqual(shelfCheck({ readTitle: 'Max' }, films).lookalikes, [])
})

test('rowState walks a row from open to ready', () => {
  assert.equal(rowState({ title: 'The Fly', match: fly }, films), 'open')
  assert.equal(rowState({ title: 'The Fly', match: fly, ticked: true }, films), 'ready')
  assert.equal(rowState({ title: 'The Fly', match: fly, ticked: true, skipped: true }, films), 'skipped')
  assert.equal(rowState({ title: 'Scream', match: scream }, films), 'owned')
})

test('a ticked show needs its season chosen; "not a single season" counts as chosen', () => {
  const row = { title: 'Supernatural', match: supernatural, ticked: true }
  assert.equal(rowState(row, films), 'season')
  assert.equal(rowState({ ...row, seasonChosen: true, season: null }, films), 'ready')
  assert.equal(rowState({ ...row, seasonChosen: true, season: { season_number: 1 } }, films), 'owned')
})

test('a season read off the spine can skip a row it already owns', () => {
  assert.equal(rowState({ title: 'Supernatural', match: supernatural, seasonHint: 1 }, films), 'owned')
  assert.equal(rowState({ title: 'Supernatural', match: supernatural, seasonHint: 4 }, films), 'open')
})

test('no match: ticked needs a Type before it is ready', () => {
  assert.equal(rowState({ title: 'synnack init.system', ticked: true }, films), 'type')
  assert.equal(rowState({ title: 'synnack init.system', ticked: true, type: 'Music' }, films), 'ready')
})

test('countStates adds up the list', () => {
  const rows = [
    { title: 'The Fly', match: fly, ticked: true },
    { title: 'Scream', match: scream },
    { title: 'x', ticked: true },
    { title: 'y' },
  ]
  assert.deepEqual(countStates(rows, films), { owned: 1, season: 0, type: 1, ready: 1, open: 1, skipped: 0 })
})

test('filmRowFor writes a confirmed match the way Add film does', () => {
  const row = filmRowFor({ title: 'THE FLY', match: fly, ticked: true }, { id: 'new-1', format: 'DVD', genreOptions: ['Horror'] })
  assert.equal(row.id, 'new-1')
  assert.equal(row.title, 'The Fly')
  assert.equal(row.release_year, 1986)
  assert.equal(row.type, 'Movie')
  assert.deepEqual(row.formats, ['DVD'])
  assert.deepEqual(row.genres, ['Horror'])
  assert.equal(row.tmdb_id, 9426)
  assert.equal(row.tmdb_kind, 'movie')
  assert.equal(row.tmdb_verified, true)
  assert.equal(row.season_number, null)
  assert.equal('poster_url' in row, false, 'no cover is ever written from a match')
})

test('filmRowFor stores a season number only when a person picked it', () => {
  const picked = filmRowFor(
    { title: 'Supernatural', match: supernatural, ticked: true, seasonChosen: true, season: { season_number: 4, name: 'Season 4' }, seasonHint: 4 },
    { id: 'n', format: 'DVD' },
  )
  assert.equal(picked.type, 'Series')
  assert.equal(picked.season, 'Season 4')
  assert.equal(picked.season_number, 4)

  const hintOnly = filmRowFor({ title: 'Supernatural', match: supernatural, ticked: true, seasonHint: 4 }, { id: 'n' })
  assert.equal(hintOnly.season_number, null)
  assert.equal(hintOnly.season, null)
})

test('filmRowFor without a match keeps the title as read and is unverified', () => {
  const row = filmRowFor({ title: 'synnack init.system', ticked: true, type: 'Music', format: 'DVD' }, { id: 'n', format: 'Blu-ray' })
  assert.equal(row.title, 'synnack init.system')
  assert.equal(row.type, 'Music')
  assert.deepEqual(row.formats, ['DVD'], 'a row’s own format beats the batch’s')
  assert.equal(row.tmdb_id, null)
  assert.equal(row.tmdb_verified, false)
})

test('another copy of a film already on the shelf can be added on purpose', () => {
  assert.equal(rowState({ title: 'Scream', match: scream, extraCopy: true }, films), 'open')
  assert.equal(rowState({ title: 'Scream', match: scream, extraCopy: true, ticked: true }, films), 'ready')
})

test('searchTermFor uses the English title in brackets only after a foreign one', () => {
  assert.equal(searchTermFor('呪怨 (Ju-on: The Grudge)'), 'Ju-on: The Grudge')
  assert.equal(searchTermFor('Flatliners (1990)'), 'Flatliners (1990)')
  assert.equal(searchTermFor('The Fly'), 'The Fly')
})

test('searchPlan: box sets and music are never searched; a season means TV first', () => {
  assert.deepEqual(searchPlan({ kind: 'box_set' }), { search: [], type: 'Box set' })
  assert.deepEqual(searchPlan({ kind: 'music' }), { search: [], type: 'Music' })
  assert.deepEqual(searchPlan({ kind: 'film', season: 2 }).search, ['Series', 'Movie'])
  assert.deepEqual(searchPlan({ kind: 'unsure' }).search, ['Movie', 'Series'])
})

test('newRow starts unticked, with the Type a box set or music needs', () => {
  const row = newRow({ title: 'Alien Quadrilogy', season: null, kind: 'box_set' }, 'k1')
  assert.equal(row.ticked, false)
  assert.equal(row.type, 'Box set')
  assert.equal(rowState({ ...row, ticked: true }, films), 'ready')
})

test('titles in another script are not all treated as one', () => {
  const out = cleanReadings([{ title: '呪怨', kind: 'film' }, { title: '劇場版', kind: 'film' }])
  assert.equal(out.length, 2)
  assert.equal(out[0].kind, 'film')
})

// --- Reading format, year and edition; flagging doubtful rows (2026-12-20) --

test('cleanReadings keeps the format, year and edition printed on the spine', () => {
  const [r] = cleanReadings([
    { title: "The Devil's Advocate", kind: 'film', format: 'DVD', year: 1997, edition: ' Special Edition ', sure: true },
  ])
  assert.deepEqual(r, {
    title: "The Devil's Advocate",
    season: null,
    kind: 'film',
    format: 'DVD',
    year: 1997,
    edition: 'Special Edition',
    sure: true,
    doubt: null,
  })
})

test('cleanReadings: unknown format, odd years and typed titles', () => {
  const [a, b] = cleanReadings([{ title: 'Joker', format: 'unknown', year: 'soon' }, 'Typed Title'])
  assert.equal(a.format, null)
  assert.equal(a.year, null)
  assert.equal(b.sure, true)
})

test('a repeat read sure replaces an unsure first read of the same spine', () => {
  const out = cleanReadings([
    { title: 'Constantine', sure: false, doubt: 'glare' },
    { title: 'Constantine', sure: true },
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0].sure, true)
})

test('formatFor spells the spine format the way the shelf list does', () => {
  assert.equal(formatFor({ format: 'Blu-ray' }, ['DVD', 'Blu-ray', '4K']), 'Blu-ray')
  assert.equal(formatFor({ format: 'blu-ray' }, ['DVD', 'Blu-ray']), 'Blu-ray')
  assert.equal(formatFor({ format: '4K' }, ['DVD', 'Blu-ray']), null)
  assert.equal(formatFor({ format: null }, ['DVD']), null)
})

test('a new row starts with the spine format, year, edition and doubt', () => {
  const row = newRow({ title: 'Joker', kind: 'film', format: 'Blu-ray', year: null, edition: null, sure: false, doubt: 'glare' }, 'k', {
    formats: ['DVD', 'Blu-ray'],
  })
  assert.equal(row.format, 'Blu-ray')
  assert.equal(row.sure, false)
  assert.equal(row.doubt, 'glare')
  assert.equal(row.matchChosen, false)
})

test('filmRowFor writes the edition and a TMDB placeholder cover', () => {
  const match = { ...fly, poster_url: 'https://image.tmdb.org/t/p/w342/fly.jpg' }
  const row = { ...newRow({ title: 'The Fly', kind: 'film', format: 'DVD', edition: 'Two-Disc' }, 'k', { formats: ['DVD'] }), match, ticked: true }
  const film = filmRowFor(row, { id: 'x', format: 'Blu-ray' })
  assert.equal(film.edition, 'Two-Disc')
  assert.deepEqual(film.formats, ['DVD'])
  assert.equal(film.poster_source, 'tmdb')
  assert.equal(film.poster_url, 'https://image.tmdb.org/t/p/w342/fly.jpg')
  assert.equal(film.poster_storage_path, null)
})

test('filmRowFor without a match saves no cover', () => {
  const row = { ...newRow({ title: 'synnack init.system', kind: 'music' }, 'k'), ticked: true }
  const film = filmRowFor(row, { id: 'y' })
  assert.ok(!film.poster_url)
})

test('checkReasons: a clean read and a fitting match need no check', () => {
  const row = { ...newRow({ title: 'The Fly' }, 'k'), match: fly, candidates: [fly] }
  assert.deepEqual(checkReasons(row), [])
})

test('checkReasons flags a hard-to-read spine, with the reason', () => {
  const row = { ...newRow({ title: 'Constantine', sure: false, doubt: 'glare over the title' }, 'k'), match: null }
  assert.deepEqual(checkReasons(row), ['Hard to read: glare over the title'])
})

test('checkReasons flags a match whose title differs from the spine', () => {
  const row = { ...newRow({ title: 'The Road Warrior' }, 'k'), match: { tmdb_id: 8810, kind: 'movie', title: 'Mad Max 2', year: 1981 } }
  assert.deepEqual(checkReasons(row), ['TMDB’s closest title is "Mad Max 2"'.replace('’', "'")])
})

test('checkReasons flags a remake when no year was read', () => {
  const old = { tmdb_id: 10331, kind: 'movie', title: 'Clash of the Titans', year: 1981 }
  const remake = { tmdb_id: 18823, kind: 'movie', title: 'Clash of the Titans', year: 2010 }
  const row = { ...newRow({ title: 'Clash of the Titans' }, 'k'), match: remake, candidates: [remake, old] }
  assert.deepEqual(checkReasons(row), ['More than one film has this title (1981, 2010). Check the year'])
})

test('checkReasons flags a year that disagrees with the spine', () => {
  const remake = { tmdb_id: 18823, kind: 'movie', title: 'Clash of the Titans', year: 2010 }
  const row = { ...newRow({ title: 'Clash of the Titans', year: 1981 }, 'k'), match: remake, candidates: [remake] }
  assert.deepEqual(checkReasons(row), ['The spine says 1981, this match is 2010'])
})

test('a match a person picked clears the match doubts but not the reading doubt', () => {
  const old = { tmdb_id: 10331, kind: 'movie', title: 'Clash of the Titans', year: 1981 }
  const remake = { tmdb_id: 18823, kind: 'movie', title: 'Clash of the Titans', year: 2010 }
  const row = {
    ...newRow({ title: 'Clash of the Titans', sure: false, doubt: null }, 'k'),
    match: old,
    candidates: [remake, old],
    matchChosen: true,
  }
  assert.deepEqual(checkReasons(row), ['The spine was hard to read'])
})

test('a foreign title matched by its English name is not flagged', () => {
  const row = { ...newRow({ title: '呪怨 (Ju-on: The Grudge)' }, 'k'), match: juon, candidates: [juon] }
  assert.deepEqual(checkReasons(row), [])
})
