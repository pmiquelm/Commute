// refresh.ts — the last fetched departures, shared by the widget and the refresh button.
// Storage is a Scripting global (no import needed).
import type { Connection, Departure } from "./commute"

const CACHE_KEY = "commute.lastDepartures"

/** Most rows any widget size shows; the refresh button fetches this many. */
export const MAX_ROWS = 9
/** Saved times younger than this are shown as-is instead of asking BVG again. */
export const FRESH_MS = 30000
/** A train stays on the widget this long after it has left, then goes at the next redraw. */
export const GONE_AFTER_MS = 60000

const keyOf = (c: Connection) => `${c.from.id}-${c.to.id}`

/** `manual` marks times fetched by the refresh button, so the widget can show that it worked. */
export function saveCache(conn: Connection, deps: Departure[], manual = false) {
  try { Storage.set(CACHE_KEY, { key: keyOf(conn), at: Date.now(), deps, manual }) } catch (_) {}   // cache is optional
}

export type Cached = { at: number, deps: Departure[], manual: boolean }

/** Saved departures for this connection that haven't left yet, or null. */
export function readCache(conn: Connection, now: Date): Cached | null {
  try {
    const cached: any = Storage.get(CACHE_KEY)
    if (!cached || cached.key !== keyOf(conn)) return null
    const deps = (cached.deps as Departure[])
      .map(d => ({ ...d, via: d.via || [] }))
      .filter(d => d.actual > now.getTime() - GONE_AFTER_MS)
    return { at: Number(cached.at) || 0, deps, manual: cached.manual === true }
  } catch (_) { return null }
}
