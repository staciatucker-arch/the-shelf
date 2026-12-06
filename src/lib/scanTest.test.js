import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanProductTitle, normaliseCode, summarise, toCsv } from './scanTest.js'

test('normaliseCode keeps UPC and EAN lengths only', () => {
  assert.equal(normaliseCode('0 12345 67890 5'), '012345678905')
  assert.equal(normaliseCode('5051892123456'), '5051892123456')
  assert.equal(normaliseCode('12345'), null)
  assert.equal(normaliseCode(''), null)
})

test('cleanProductTitle strips retail format words', () => {
  const r = cleanProductTitle('The Matrix (4K Ultra HD + Blu-ray + Digital)')
  assert.equal(r.query, 'The Matrix')
  assert.deepEqual(r.formats, ['4K', 'Blu-ray', 'Digital'])
  assert.equal(r.series, false)
})

test('cleanProductTitle handles square brackets and trailing format words', () => {
  assert.equal(cleanProductTitle('Jaws [Blu-ray]').query, 'Jaws')
  assert.equal(cleanProductTitle('Alien DVD Widescreen').query, 'Alien')
  assert.equal(cleanProductTitle('Halloween (Collector\'s Edition) Blu-ray').query, 'Halloween')
})

test('cleanProductTitle flags television', () => {
  const r = cleanProductTitle('Buffy the Vampire Slayer: The Complete Second Season (DVD)')
  assert.equal(r.series, true)
  assert.deepEqual(r.formats, ['DVD'])
})

test('cleanProductTitle never returns an empty query', () => {
  assert.equal(cleanProductTitle('Blu-ray').query, 'Blu-ray')
})

test('summarise counts successes and leaves skips out', () => {
  const s = summarise([
    { outcome: 'first' },
    { outcome: 'listed' },
    { outcome: 'edited' },
    { outcome: 'wrong' },
    { outcome: 'noProduct' },
    { outcome: 'skipped' },
  ])
  assert.equal(s.total, 5)
  assert.equal(s.success, 3)
  assert.equal(s.successRate, 60)
  assert.equal(s.productRate, 80)
  assert.equal(s.tmdbRate, 75)
  assert.equal(s.firstRate, 20)
})

test('summarise of an empty log has no rates', () => {
  assert.equal(summarise([]).successRate, null)
})

test('toCsv quotes commas and quotes', () => {
  const csv = toCsv([{ code: '1', productTitle: 'Dune, Part "Two"', outcome: 'first', formats: ['4K'] }])
  assert.match(csv, /"Dune, Part ""Two"""/)
  assert.match(csv, /Right film, top result/)
})

test('cleanProductTitle cuts sales copy after a bracket (Nano, 2026-11-29)', () => {
  const r = cleanProductTitle('Torn Curtain [DVD] Feature Modern Classic Action Mystery Thriller Suspense Mystery Suspense Action Thriller Sus')
  assert.equal(r.query, 'Torn Curtain')
  assert.deepEqual(r.formats, ['DVD'])
})

test('cleanProductTitle cuts at a format word and its abbreviations', () => {
  assert.equal(cleanProductTitle('The Fifth Element BLU-RAY Rmst').query, 'The Fifth Element')
  assert.equal(cleanProductTitle('Labyrinth Blu-ray').query, 'Labyrinth')
  assert.equal(cleanProductTitle('Blu-ray: Labyrinth').query, 'Labyrinth')
  assert.equal(cleanProductTitle('Aliens - Special Edition').query, 'Aliens')
})

test('cleanProductTitle offers shorter fallbacks', () => {
  const r = cleanProductTitle('Star Wars: The Empire Strikes Back Widescreen')
  assert.equal(r.query, 'Star Wars: The Empire Strikes Back')
  assert.equal(r.fallbacks[0], 'Star Wars')
  assert.ok(r.fallbacks.includes('Star Wars: The Empire Strikes'))
})

test('cleanProductTitle keeps a title that starts with brackets of its own', () => {
  assert.equal(cleanProductTitle('(500) Days of Summer [Blu-ray]').query, '(500) Days of Summer')
  assert.equal(cleanProductTitle('[DVD] Alien').query, 'Alien')
  assert.equal(cleanProductTitle('Mission: Impossible - Fallout 4K').query, 'Mission: Impossible - Fallout')
})

test('summarise counts product photos and usable covers', () => {
  const s = summarise([
    { outcome: 'first', imageCount: 2, coverUsable: true },
    { outcome: 'first', imageCount: 1, coverUsable: false },
    { outcome: 'listed', imageCount: 1 },
    { outcome: 'wrong', imageCount: 0 },
    { outcome: 'noProduct', imageCount: 0 },
    { outcome: 'first' },
  ])
  assert.equal(s.photoChecked, 4)
  assert.equal(s.photoCount, 3)
  assert.equal(s.photoRate, 75)
  assert.equal(s.coverJudged, 2)
  assert.equal(s.coverUsable, 1)
  assert.equal(s.coverRate, 50)
})

test('toCsv writes image count and cover answer', () => {
  const csv = toCsv([{ code: '1', outcome: 'first', imageCount: 2, coverUsable: true }])
  assert.match(csv.split('\n')[0], /image_count,cover_usable/)
  assert.match(csv.split('\n')[1], /,2,yes,/)
})
