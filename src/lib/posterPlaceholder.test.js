import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeholderPosterWrite, tmdbPlaceholderColumns, isTmdbPlaceholder, ownedObjectPath } from './poster.js'

const URL = 'https://image.tmdb.org/t/p/w342/abc.jpg'
const match = { tmdb_id: 1, poster_url: URL }

test('a match with a TMDB poster gives the three columns, no storage path', () => {
  assert.deepEqual(tmdbPlaceholderColumns(match), { poster_url: URL, poster_source: 'tmdb', poster_storage_path: null })
})

test('a match with no poster, or a poster from elsewhere, gives nothing', () => {
  assert.equal(tmdbPlaceholderColumns({ tmdb_id: 1 }), null)
  assert.equal(tmdbPlaceholderColumns({ poster_url: 'https://evil.example/x.jpg' }), null)
  assert.equal(tmdbPlaceholderColumns(null), null)
})

test('adding a matched film with no photo gets the placeholder', () => {
  assert.equal(placeholderPosterWrite({ match, matchTouched: true }).poster_source, 'tmdb')
})

test('a chosen photo always wins', () => {
  assert.equal(placeholderPosterWrite({ match, matchTouched: true, coverTouched: true }), null)
})

test('an untouched match changes nothing', () => {
  assert.equal(placeholderPosterWrite({ film: { poster_url: null }, match, matchTouched: false }), null)
})

test('a photo or an old-app cover is never replaced', () => {
  for (const source of ['upload', 'github', 'url']) {
    const film = { poster_url: 'https://x/y.jpg', poster_source: source }
    assert.equal(placeholderPosterWrite({ film, match, matchTouched: true }), null, source)
  }
})

test('a placeholder follows its match, and goes when the match goes', () => {
  const film = { poster_url: 'https://image.tmdb.org/t/p/w342/old.jpg', poster_source: 'tmdb' }
  assert.equal(placeholderPosterWrite({ film, match, matchTouched: true }).poster_url, URL)
  assert.deepEqual(placeholderPosterWrite({ film, match: null, matchTouched: true }), {
    poster_url: null, poster_source: null, poster_storage_path: null,
  })
})

test('a coverless film losing its match stays coverless', () => {
  assert.equal(placeholderPosterWrite({ film: { poster_url: null }, match: null, matchTouched: true }), null)
})

test('a placeholder is recognised, and is never treated as our file to delete', () => {
  const film = { poster_url: URL, poster_source: 'tmdb', poster_storage_path: null }
  assert.equal(isTmdbPlaceholder(film), true)
  assert.equal(ownedObjectPath(film), null)
  assert.equal(isTmdbPlaceholder({ poster_url: URL, poster_source: 'upload' }), false)
})
