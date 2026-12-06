import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { searchTmdb } from '../lib/tmdb.js'
import { OUTCOMES, cleanProductTitle, normaliseCode, summarise, toCsv } from '../lib/scanTest.js'
import Login from '../components/Login.jsx'

// The barcode scan test (2026-11-29, Nano): scan the discs on the shelf and
// measure how many go from barcode to the right TMDB film.
//
// It NEVER writes to the shelf. The only network calls are a read from
// UPCitemdb's free trial endpoint and the existing read-only `tmdb-search`
// Edge Function. The log lives in this browser's storage and leaves only as a
// CSV the person downloads.

const LOG_KEY = 'shelf-scan-test-log-v1'
const FORMATS = ['ean_13', 'upc_a', 'upc_e', 'ean_8']

function loadLog() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveLog(log) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log))
    return true
  } catch {
    return false
  }
}

/** The ZXing WebAssembly reader, served from this site rather than a CDN. */
async function wasmDetector() {
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  prepareZXingModule({
    overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
  })
  return new BarcodeDetector({ formats: FORMATS })
}

/**
 * Native BarcodeDetector where the browser has one (Chrome on Android), else
 * ZXing in WebAssembly. Some browsers expose the native one but cannot run it
 * ("Barcode detection service unavailable"), and a scan loop that swallows
 * per-frame errors would then look like a camera that never reads. So the
 * first native failure that is not just an undecodable frame switches to
 * WebAssembly for good.
 */
async function makeDetector() {
  let native = null
  if ('BarcodeDetector' in window) {
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats()
      const wanted = FORMATS.filter((f) => supported.includes(f))
      if (wanted.length) native = new window.BarcodeDetector({ formats: wanted })
    } catch {
      native = null
    }
  }
  const state = { native: Boolean(native), detector: native ?? (await wasmDetector()) }
  return {
    get native() {
      return state.native
    },
    async detect(source) {
      try {
        return await state.detector.detect(source)
      } catch (e) {
        if (!state.native) throw e
        state.native = false
        state.detector = await wasmDetector()
        return state.detector.detect(source)
      }
    },
  }
}

// Through the `upc-lookup` Edge Function: UPCitemdb sends no CORS headers,
// so a browser cannot ask it directly (Nano's first scan, 2026-11-29).
async function lookupProduct(code) {
  const { data, error } = await supabase.functions.invoke('upc-lookup', { body: { code } })
  if (error) {
    const status = error.context?.status
    if (status === 429) {
      return { error: 'The barcode database says slow down: the free tier allows about 6 scans a minute and 100 a day. Wait a minute and tap Retry.' }
    }
    let detail = error.message
    try {
      detail = (await error.context?.json())?.error ?? detail
    } catch {
      // keep the generic message
    }
    return { error: `Couldn’t look up the barcode: ${detail}` }
  }
  return { title: data?.title ?? null, images: Array.isArray(data?.images) ? data.images : null }
}

function pct(v) {
  return v == null ? '–' : `${v}%`
}

function Stats({ log }) {
  const s = summarise(log)
  return (
    <section className="scan-stats" aria-label="Results so far">
      <div className="scan-headline">
        <span className="scan-big">{pct(s.successRate)}</span>
        <span className="muted">
          reached the right film · {s.success} of {s.total} scanned
        </span>
      </div>
      <dl className="scan-breakdown">
        <div><dt>Barcode found</dt><dd>{pct(s.productRate)}</dd></div>
        <div><dt>TMDB right</dt><dd>{pct(s.tmdbRate)}</dd></div>
        <div><dt>Top result</dt><dd>{pct(s.firstRate)}</dd></div>
      </dl>
      {s.photoChecked > 0 && (
        <p className="scan-cover-stat small">
          Photo came back {pct(s.photoRate)} · exact cover {s.coverJudged ? `${s.coverUsable} of ${s.coverJudged}` : '–'}
        </p>
      )}
    </section>
  )
}

function Camera({ onCode, paused }) {
  const videoRef = useRef(null)
  const photoRef = useRef(null)
  const [on, setOn] = useState(false)
  const [status, setStatus] = useState(null)
  const [caps, setCaps] = useState({})
  const [torch, setTorch] = useState(false)
  const [zoom, setZoom] = useState(null)
  const streamRef = useRef(null)
  const detectorRef = useRef(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const track = () => streamRef.current?.getVideoTracks()[0]

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setOn(false)
    setTorch(false)
  }, [])

  useEffect(() => stop, [stop])

  async function detector() {
    if (!detectorRef.current) detectorRef.current = await makeDetector()
    return detectorRef.current
  }

  // Each camera feature is asked for only when the camera says it has it, and
  // a refusal is ignored: a phone without a torch still scans.
  async function apply(constraints) {
    try {
      await track()?.applyConstraints({ advanced: [constraints] })
      return true
    } catch {
      return false
    }
  }

  async function start() {
    setStatus('Starting the camera…')
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('This browser can’t open a live camera here. Use “Take a photo instead”, or type the number.')
      return
    }
    let found
    try {
      found = await detector()
    } catch (e) {
      setStatus(`Couldn’t load the barcode reader: ${e.message}`)
      return
    }
    try {
      // Ask for a sharp picture. Barcode bars are thin, and the default
      // 640×480 stream blurs them into grey before autofocus even matters.
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
    } catch (e) {
      setStatus(`The camera didn’t open: ${e.message}. Try “Take a photo instead”.`)
      return
    }
    const video = videoRef.current
    video.srcObject = streamRef.current
    await video.play().catch(() => {})

    const c = track()?.getCapabilities?.() ?? {}
    setCaps(c)
    if (c.focusMode?.includes('continuous')) await apply({ focusMode: 'continuous' })
    // A little zoom lets the phone sit far enough back to focus. Most phones
    // cannot focus closer than about 10 cm, which is where people hold a disc.
    if (c.zoom) {
      const z = Math.min(c.zoom.max, Math.max(c.zoom.min, 2))
      if (await apply({ zoom: z })) setZoom(z)
    }
    setOn(true)
    setStatus(null)

    let last = ''
    let lastAt = 0
    const tick = async () => {
      if (!streamRef.current) return
      if (!pausedRef.current && video.readyState >= 2) {
        try {
          const codes = await found.detect(video)
          const code = normaliseCode(codes[0]?.rawValue)
          // The same code seen again within 3 seconds is the same disc still in view.
          if (code && !(code === last && Date.now() - lastAt < 3000)) {
            last = code
            lastAt = Date.now()
            navigator.vibrate?.(60)
            onCode(code)
          }
        } catch {
          // a frame that fails to decode is normal; try the next one
        }
      }
      setTimeout(tick, 200)
    }
    tick()
  }

  async function refocus() {
    if (caps.focusMode?.includes('single-shot')) {
      await apply({ focusMode: 'single-shot' })
      setTimeout(() => caps.focusMode?.includes('continuous') && apply({ focusMode: 'continuous' }), 1200)
    } else if (caps.focusMode?.includes('continuous')) {
      // Re-asking for continuous focus makes many phones hunt again.
      await apply({ focusMode: 'manual' })
      await apply({ focusMode: 'continuous' })
    }
  }

  async function toggleTorch() {
    if (await apply({ torch: !torch })) setTorch(!torch)
  }

  async function changeZoom(z) {
    if (await apply({ zoom: z })) setZoom(z)
  }

  // The fallback: the phone's own camera app, which focuses and exposes far
  // better than a browser stream, then the same reader on the still photo.
  async function fromPhoto(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setStatus('Reading the photo…')
    try {
      const found = await detector()
      const bitmap = await createImageBitmap(file)
      const codes = await found.detect(bitmap)
      const code = normaliseCode(codes[0]?.rawValue)
      if (code) {
        setStatus(null)
        onCode(code)
      } else {
        setStatus('No barcode found in that photo. Fill the frame with the barcode, keep it sharp, and try again.')
      }
    } catch (err) {
      setStatus(`Couldn’t read the photo: ${err.message}`)
    }
  }

  return (
    <div className="scan-camera">
      <div className="scan-viewer" hidden={!on}>
        <video ref={videoRef} playsInline muted onClick={refocus} />
        <div className="scan-guide" aria-hidden="true" />
        <p className="scan-hint">Tap the picture to refocus</p>
      </div>
      {on && (
        <div className="scan-controls">
          {caps.torch && (
            <button type="button" className={torch ? '' : 'ghost'} onClick={toggleTorch} aria-pressed={torch}>
              {torch ? 'Light on' : 'Light'}
            </button>
          )}
          {caps.zoom && zoom != null && (
            <label className="scan-zoom">
              Zoom
              <input
                type="range"
                min={caps.zoom.min}
                max={Math.min(caps.zoom.max, 5)}
                step={caps.zoom.step || 0.1}
                value={zoom}
                onChange={(e) => changeZoom(Number(e.target.value))}
              />
            </label>
          )}
        </div>
      )}
      <div className="btn-row scan-left">
        {on ? (
          <button type="button" className="ghost" onClick={stop}>Stop camera</button>
        ) : (
          <button type="button" onClick={start}>Scan with camera</button>
        )}
        <button type="button" className="ghost" onClick={() => photoRef.current?.click()}>Take a photo instead</button>
        <input ref={photoRef} type="file" accept="image/*" capture="environment" hidden onChange={fromPhoto} />
      </div>
      {on && !paused && <p className="muted small">Hold the barcode inside the box, about 15 cm (6 in) away. It reads on its own.</p>}
      {on && paused && <p className="muted small">Paused while you check this one.</p>}
      {status && <p className="muted small">{status}</p>}
    </div>
  )
}

function TypedCode({ onCode }) {
  const [value, setValue] = useState('')
  const [problem, setProblem] = useState(null)
  function submit(e) {
    e.preventDefault()
    const code = normaliseCode(value)
    if (!code) {
      setProblem('A barcode number is 8, 12 or 13 digits.')
      return
    }
    setProblem(null)
    setValue('')
    onCode(code)
  }
  return (
    <form className="scan-typed" onSubmit={submit}>
      <label htmlFor="code">Or type the number (a handheld scanner types here too)</label>
      <div className="scan-inline">
        <input id="code" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 883929106588" />
        <button type="submit">Look up</button>
      </div>
      {problem && <p className="scan-problem">{problem}</p>}
    </form>
  )
}

function Current({ scan, onLog, onDiscard }) {
  const [query, setQuery] = useState('')
  const [series, setSeries] = useState(false)
  const [state, setState] = useState({ phase: 'product' })
  const [edited, setEdited] = useState(false)
  const [note, setNote] = useState('')
  // Product photos are shown, never stored: only how many came back and the
  // person's yes / no reach the log.
  const [images, setImages] = useState([])
  const [cover, setCover] = useState(scan.coverUsable ?? null)

  // Tries each query in turn until TMDB lists something. Only the first is
  // the cleaned title; the rest are shorter automatic retries.
  const runSearch = useCallback(async (queries, isSeries) => {
    const list = Array.isArray(queries) ? queries : [queries]
    setState({ phase: 'searching' })
    for (let i = 0; i < list.length; i++) {
      const res = await searchTmdb({ title: list[i], type: isSeries ? 'series' : 'film' })
      if (res.error) {
        setState({ phase: 'error', error: `TMDB search failed: ${res.error}` })
        return
      }
      if (res.candidates.length > 0 || i === list.length - 1) {
        if (i > 0) setQuery(list[i])
        setState({ phase: 'candidates', candidates: res.candidates, usedQuery: list[i], shortened: i > 0 })
        return
      }
    }
  }, [])

  const lookup = useCallback(async () => {
    setState({ phase: 'product' })
    // A re-run of a logged scan already has its product name: no second
    // barcode lookup, so it costs nothing against the daily allowance.
    let title = scan.productTitle ?? null
    if (!title) {
      const product = await lookupProduct(scan.code)
      if (product.error) {
        setState({ phase: 'error', error: product.error, retry: true })
        return
      }
      if (!product.title) {
        setState({ phase: 'noProduct' })
        return
      }
      title = product.title
      // null: the server is older than the photo feature, so nothing is known.
      if (product.images) {
        setImages(product.images)
        scan.imageCount = product.images.length
      }
    }
    const cleaned = cleanProductTitle(title)
    scan.productTitle = title
    scan.formats = cleaned.formats
    setQuery(cleaned.query)
    setSeries(cleaned.series)
    runSearch([cleaned.query, ...cleaned.fallbacks], cleaned.series)
  }, [scan, runSearch])

  useEffect(() => {
    lookup()
  }, [lookup])

  function finish(outcome, extra = {}) {
    onLog({
      ...scan,
      query: state.usedQuery ?? query,
      outcome,
      note: note.trim() || undefined,
      coverUsable: scan.imageCount > 0 ? cover : undefined,
      ...extra,
    })
  }

  function pick(c, index) {
    const outcome = edited ? 'edited' : index === 0 ? 'first' : 'listed'
    finish(outcome, { tmdbId: c.tmdb_id, tmdbTitle: c.title, tmdbYear: c.year, rank: index + 1 })
  }

  return (
    <section className="card scan-current" aria-live="polite">
      <p className="scan-code">Barcode {scan.code}</p>
      {scan.seenBefore && <p className="muted small">You scanned this one earlier in the test.</p>}
      {scan.productTitle && <p className="scan-product">“{scan.productTitle}”</p>}
      {images.length > 0 && (
        <div className="scan-photos">
          <div className="scan-photo-row">
            {images.map((src) => (
              <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.hidden = true }} />
            ))}
          </div>
          <p className="small">Is one of these the exact cover of this disc?</p>
          <div className="btn-row scan-left scan-cover">
            <button type="button" className={cover === true ? '' : 'ghost'} aria-pressed={cover === true} onClick={() => setCover(cover === true ? null : true)}>Yes</button>
            <button type="button" className={cover === false ? '' : 'ghost'} aria-pressed={cover === false} onClick={() => setCover(cover === false ? null : false)}>No</button>
          </div>
        </div>
      )}
      {scan.productTitle && scan.imageCount === 0 && <p className="muted small">No product photo came back for this barcode.</p>}

      {state.phase === 'product' && <p className="muted">Looking up the barcode…</p>}

      {state.phase === 'error' && (
        <>
          <p className="scan-problem">{state.error}</p>
          <div className="btn-row scan-left">
            {state.retry ? (
              <button type="button" onClick={lookup}>Retry</button>
            ) : (
              <button type="button" onClick={() => runSearch(query, series)}>Retry</button>
            )}
            <button type="button" className="ghost" onClick={onDiscard}>Drop this scan</button>
          </div>
        </>
      )}

      {state.phase === 'noProduct' && (
        <>
          <p>The barcode database doesn’t know this disc.</p>
          <label htmlFor="note">What is it? (optional, for the log)</label>
          <input id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Title, edition, region…" />
          <div className="btn-row scan-left">
            <button type="button" onClick={() => finish('noProduct')}>Log as not found</button>
            <button type="button" className="ghost" onClick={() => finish('skipped')}>Skip</button>
          </div>
        </>
      )}

      {(state.phase === 'searching' || state.phase === 'candidates') && (
        <>
          <form
            className="scan-inline"
            onSubmit={(e) => {
              e.preventDefault()
              setEdited(true)
              runSearch(query, series)
            }}
          >
            <input aria-label="TMDB search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="submit">Search</button>
          </form>
          <label className="scan-check">
            <input
              type="checkbox"
              checked={series}
              onChange={(e) => {
                setSeries(e.target.checked)
                setEdited(true)
                runSearch(query, e.target.checked)
              }}
            />
            TV series
          </label>
          {scan.formats?.length > 0 && <p className="muted small">Formats read from the listing: {scan.formats.join(', ')}</p>}

          {state.phase === 'searching' && <p className="muted">Searching TMDB…</p>}
          {state.phase === 'candidates' && (
            <>
              {state.shortened && <p className="muted small">Nothing for the full name, so it tried a shorter search.</p>}
              <p className="muted small">Tap the right film. {edited ? 'You edited the search, so this counts as “after editing”.' : ''}</p>
              {state.candidates.length === 0 && <p>TMDB found nothing for that search.</p>}
              <ul className="scan-candidates">
                {state.candidates.map((c, i) => (
                  <li key={`${c.kind}-${c.tmdb_id}`}>
                    <button type="button" className="ghost scan-candidate" onClick={() => pick(c, i)}>
                      {c.poster_url ? <img src={c.poster_url} alt="" loading="lazy" /> : <span className="scan-noposter" />}
                      <span>
                        <strong>{c.title}</strong>
                        {c.year ? ` (${c.year})` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <label htmlFor="note2">Note (optional): box set, edition, region…</label>
              <input id="note2" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="btn-row scan-left">
                <button type="button" className="danger" onClick={() => finish('wrong')}>None of these is right</button>
                <button type="button" className="ghost" onClick={() => finish('skipped')}>Skip</button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

function LogList({ log, onChange, onCover, onRemove, onRetry, busy }) {
  if (log.length === 0) return <p className="muted">No scans yet.</p>
  return (
    <ol className="scan-log" reversed>
      {[...log].reverse().map((e) => (
        <li key={e.id}>
          <div>
            <strong>{e.tmdbTitle ?? e.productTitle ?? e.code}</strong>
            {e.tmdbYear ? ` (${e.tmdbYear})` : ''}
            <span className="muted small"> · {e.code}</span>
            {e.query && e.query !== e.tmdbTitle && <div className="muted small">Searched: {e.query}</div>}
            {e.note && <div className="muted small">{e.note}</div>}
          </div>
          <div className="scan-inline">
            <select aria-label="Outcome" value={e.outcome} onChange={(ev) => onChange(e.id, ev.target.value)}>
              {Object.entries(OUTCOMES).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
            {e.imageCount > 0 && (
              <select
                aria-label="Cover photo"
                value={e.coverUsable === true ? 'yes' : e.coverUsable === false ? 'no' : ''}
                onChange={(ev) => onCover(e.id, ev.target.value === 'yes' ? true : ev.target.value === 'no' ? false : undefined)}
              >
                <option value="">Cover?</option>
                <option value="yes">Cover: exact</option>
                <option value="no">Cover: not it</option>
              </select>
            )}
            {(e.outcome === 'wrong' || e.outcome === 'noProduct') && (
              <button type="button" className="ghost" disabled={busy} onClick={() => onRetry(e)}>Try again</button>
            )}
            <button type="button" className="ghost" aria-label="Remove this scan" onClick={() => onRemove(e.id)}>✕</button>
          </div>
        </li>
      ))}
    </ol>
  )
}

export default function ScanTest() {
  const [session, setSession] = useState(undefined)
  const [log, setLog] = useState(loadLog)
  const [current, setCurrent] = useState(null)
  const scannerRef = useRef(null)
  const [storageOk, setStorageOk] = useState(true)
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    setStorageOk(saveLog(log))
  }, [log])

  const onCode = useCallback(
    (code) => {
      setCurrent((cur) =>
        cur
          ? cur
          : {
              id: `${Date.now()}-${code}`,
              code,
              scannedAt: new Date().toISOString(),
              seenBefore: log.some((e) => e.code === code),
            },
      )
    },
    [log],
  )

  function logIt(entry) {
    const { seenBefore, replaces, ...rest } = entry
    // A re-run replaces its old line in place, so the totals count each disc once.
    setLog((l) => (replaces ? l.map((e) => (e.id === replaces ? { ...rest, id: replaces } : e)) : [...l, rest]))
    doneWithCurrent()
  }

  // Back up to the scanner after each disc, so the next one needs no
  // scrolling (Nano, 2026-12-06). Waits a frame for the result card to go.
  function doneWithCurrent() {
    setCurrent(null)
    requestAnimationFrame(() => scannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  function retry(e) {
    if (current) return
    setCurrent({
      id: `${Date.now()}-${e.code}`,
      code: e.code,
      scannedAt: e.scannedAt,
      productTitle: e.outcome === 'noProduct' ? undefined : e.productTitle,
      replaces: e.id,
      imageCount: e.imageCount,
      coverUsable: e.coverUsable,
      seenBefore: false,
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function download() {
    const blob = new Blob([toCsv(log)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `shelf-scan-test-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (session === undefined) return <div className="centre"><p className="muted">Loading…</p></div>
  if (session === null) return <Login />

  return (
    <main className="scan-page">
      <h1>Scan test</h1>
      <p className="muted small">
        Measures how many discs go from barcode to the right TMDB film. Nothing here touches your shelf; the log stays on this phone until you download it.
      </p>
      {!storageOk && <p className="scan-problem">This browser won’t save the log, so download the CSV before closing the page.</p>}

      <Stats log={log} />

      <div ref={scannerRef} className="scan-scanner">
        <Camera onCode={onCode} paused={current !== null} />
        {!current && <TypedCode onCode={onCode} />}
      </div>

      {current && <Current key={current.id} scan={current} onLog={logIt} onDiscard={doneWithCurrent} />}

      <h2>Log</h2>
      <LogList
        log={log}
        onChange={(id, outcome) => setLog((l) => l.map((e) => (e.id === id ? { ...e, outcome } : e)))}
        onRemove={(id) => setLog((l) => l.filter((e) => e.id !== id))}
        onRetry={retry}
        onCover={(id, coverUsable) => setLog((l) => l.map((e) => (e.id === id ? { ...e, coverUsable } : e)))}
        busy={current !== null}
      />
      <div className="btn-row scan-left">
        <button type="button" onClick={download} disabled={log.length === 0}>Download CSV</button>
        {confirmClear ? (
          <>
            <button type="button" className="danger" onClick={() => { setLog([]); setConfirmClear(false) }}>Yes, clear the log</button>
            <button type="button" className="ghost" onClick={() => setConfirmClear(false)}>Keep it</button>
          </>
        ) : (
          <button type="button" className="ghost" onClick={() => setConfirmClear(true)} disabled={log.length === 0}>Clear log</button>
        )}
      </div>
      <p className="muted small scan-footer">Barcode data from UPCitemdb (free tier: about 100 lookups a day). Film data from TMDB.</p>
    </main>
  )
}
