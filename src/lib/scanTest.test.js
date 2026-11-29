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
