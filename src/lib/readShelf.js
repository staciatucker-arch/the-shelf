import { supabase } from './supabase.js'

// Talking to the `read-shelf` Edge Function, which asks Claude to read the
// spines in photos of a shelf. The key lives only on the function.
//
// Each photo is sent as two overlapping halves. The photo reader scales every
// image down to roughly 1,500 pixels on its long side, so a whole shelf of
// thirty thin Blu-ray spines in one image loses the small print; two halves
// give each spine about twice the detail (photo test, 2026-11-29).

/** Longest side of each half, in pixels. Larger is scaled down anyway. */
const LONG_SIDE = 1568
/** How much of the width each half covers. 0.55 + 0.55 leaves a 10% overlap. */
const HALF = 0.55

export const MAX_PHOTOS = 4

async function loadImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      // Phone photos carry their rotation in EXIF; this applies it.
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch (_) {
      // Some browsers refuse the options object; fall through.
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function crop(image, sx, sw) {
  const sh = image.height
  const scale = Math.min(1, LONG_SIDE / Math.max(sw, sh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(sw * scale)
  canvas.height = Math.round(sh * scale)
  canvas.getContext('2d').drawImage(image, sx, 0, sw, sh, 0, 0, canvas.width, canvas.height)
  // JPEG at 0.85: small enough to send quickly, sharp enough for spine text.
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
  return { media_type: 'image/jpeg', data: dataUrl.slice(dataUrl.indexOf(',') + 1) }
}

/** One photo as two overlapping halves, ready to send. */
export async function photoHalves(file) {
  const image = await loadImage(file)
  const w = image.width
  const half = Math.round(w * HALF)
  return [crop(image, 0, half), crop(image, w - half, half)]
}

/**
 * Read the titles in up to four photos.
 *
 * Returns `{ titles, unreadable, error }`: `titles` is `[{ title, season,
 * kind }]` exactly as read — search terms, never matches.
 */
export async function readShelfPhotos(files) {
  const list = [...(files ?? [])].slice(0, MAX_PHOTOS)
  if (list.length === 0) return { titles: [], unreadable: 0, error: 'Choose a photo first.' }

  let photos
  try {
    photos = (await Promise.all(list.map(photoHalves))).flat()
  } catch (e) {
    return { titles: [], unreadable: 0, error: `That photo couldn’t be opened: ${e?.message ?? e}` }
  }

  const { data, error } = await supabase.functions.invoke('read-shelf', { body: { photos } })
  if (error) {
    // The function's own message, when it sent one, says what to do.
    let detail = error.message
    try {
      const body = await error.context?.json?.()
      if (body?.error) detail = body.error
    } catch (_) {
      // Not JSON — keep the generic message.
    }
    return { titles: [], unreadable: 0, error: detail }
  }
  if (data?.error) return { titles: [], unreadable: 0, error: String(data.error) }
  return {
    titles: Array.isArray(data?.titles) ? data.titles : [],
    unreadable: Number.isInteger(data?.unreadable) ? data.unreadable : 0,
    error: null,
  }
}
