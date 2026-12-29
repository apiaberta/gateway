/**
 * In-memory response cache for the API Aberta gateway.
 *
 * TTL per service prefix (seconds):
 *   /fuel   → 600   (prices update once a day at 07:30)
 *   /ipma   → 120   (weather/alerts change frequently)
 *   /base   → 1800  (public contracts update slowly)
 *   /ev     → 600   (EV tariffs update infrequently)
 *   /ine    → 3600  (statistics are mostly static)
 *   /anpc        → 60    (civil protection incidents are real-time)
 *   /farmacias   → 300   (duty roster changes at 09:00 and 21:00)
 *   /bdp         → 3600  (BdP rates sync once a day)
 *   /contracts   → 1800  (same data as /base)
 *   /geo         → 3600  (administrative geography)
 *   /postal      → 600   (open-data streets/addresses, monthly ingest)
 *   /nif         → 300   (validation is cheap; company lookup can change)
 *   /prr         → 3600  (static programme catalogue)
 *   /pt2030      → 3600  (same connector as /prr)
 *   /dre         → 600   (legislation search)
 *   /nasafirms   → 300   (satellite hotspots, 24h window)
 *   /carris      → 20    (realtime vehicles/arrivals)
 *   /gtfs        → 300   (static schedules, default TTL)
 *   /parlamento  → 1800
 *   /sns         → 3600
 *   /fundos-eu   → 3600  (PT2020 monthly; PRR daily)
 *
 * A GET response is stored only when all of these hold:
 *   1. Status is 2xx.
 *   2. Upstream Cache-Control does not include no-store, no-cache, or private.
 *   3. The JSON body is not treated as empty (see isEmptyCachePayload).
 *
 * Empty heuristic (skip cache, do not use a short TTL):
 *   A JSON object is empty when any of these is true:
 *     - `data` is an array of length 0
 *     - the key `ultima_atualizacao` is present and its value is null
 *     - `total` is 0, or `meta.total` is 0
 *   Non-JSON bodies, JSON arrays, and objects without those signals are not empty.
 *   Legitimate empty searches are therefore not cached; the next request hits
 *   the connector again. That is preferred to serving a warmup snapshot
 *   (`data: []`, `ultima_atualizacao: null`) for the full service TTL.
 */

export const CACHE_TTLS = {
  '/fuel': 600,
  '/ipma': 120,
  '/base': 1800,
  '/ev':   600,
  '/ine':  3600,
  '/anpc': 60,
  '/farmacias': 300,
  '/bdp': 3600,
  '/contracts': 1800,
  '/geo': 3600,
  '/postal': 600,
  '/nif': 300,
  '/prr': 3600,
  '/pt2030': 3600,
  '/dre': 600,
  '/nasafirms': 300,
  '/carris': 20,
  '/gtfs': 300,
  '/parlamento': 1800,
  '/sns': 3600,
  '/fundos-eu': 3600,
}

const DEFAULT_TTL = 300 // 5 min fallback

// key → { body: string, status: number, contentType: string, expires: number }
const store = new Map()

export function getCached(key) {
  const entry = store.get(key)
  if (!entry) return null
  if (Date.now() > entry.expires) {
    store.delete(key)
    return null
  }
  return entry
}

export function setCached(key, data, ttlSeconds) {
  store.set(key, {
    ...data,
    expires: Date.now() + ttlSeconds * 1000
  })
}

export function getTtl(servicePrefix) {
  return CACHE_TTLS[servicePrefix] ?? DEFAULT_TTL
}

export function clearCache() {
  store.clear()
}

/**
 * True when Cache-Control asks shared caches not to store the response.
 * Matches the directive names no-store, no-cache, and private (case-insensitive).
 */
export function cacheControlForbidsStore(header) {
  if (header == null || header === '') return false
  for (const part of String(header).split(',')) {
    const name = part.trim().split('=')[0].trim().toLowerCase()
    if (name === 'no-store' || name === 'no-cache' || name === 'private') return true
  }
  return false
}

/**
 * Empty JSON payloads are not cached. See the heuristic in the file header.
 */
export function isEmptyCachePayload(body, contentType = '') {
  const text = String(body ?? '')
  if (!text) return false

  const type = String(contentType || '')
  const trimmed = text.trim()
  const looksJson = type.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')
  if (!looksJson) return false

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return false
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false

  if (Array.isArray(parsed.data) && parsed.data.length === 0) return true
  if (Object.prototype.hasOwnProperty.call(parsed, 'ultima_atualizacao') && parsed.ultima_atualizacao == null) {
    return true
  }
  if (parsed.total === 0) return true
  if (parsed.meta && typeof parsed.meta === 'object' && parsed.meta.total === 0) return true
  return false
}

export function shouldCacheProxyResponse({ method, status, cacheControl, body, contentType } = {}) {
  if (method !== 'GET') return false
  if (!Number.isInteger(status) || status < 200 || status > 299) return false
  if (cacheControlForbidsStore(cacheControl)) return false
  if (isEmptyCachePayload(body, contentType)) return false
  return true
}

export function cacheStats() {
  const now = Date.now()
  let alive = 0
  for (const entry of store.values()) {
    if (now <= entry.expires) alive++
  }
  return { total: store.size, alive }
}

// Purge expired entries every 2 minutes
setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of store.entries()) {
    if (now > entry.expires) store.delete(key)
  }
}, 120_000).unref()
