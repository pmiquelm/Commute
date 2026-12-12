// refresh.ts — state shared by the widget and the refresh button:
// the last fetched departures, and whether a refresh is running (so the arrow spins).
// Storage is a Scripting global (no import needed).
import type { Connection, Departure } from "./commute"

const CACHE_KEY = "commute.lastDepartures"
const REFRESHING_KEY = "commute.refreshingSince"

/** Most rows any widget size shows; the refresh button fetches this many. */
export const MAX_ROWS = 9
/** Stop spinning after this long even if the refresh never finished. */
export const SPIN_MAX_MS = 15000

const keyOf = (c: Connection) => `${c.from.id}-${c.to.id}`

export function saveCache(conn: Connection, deps: Departure[]) {
  try { Storage.set(CACHE_KEY, { key: keyOf(conn), at: Date.now(), deps }) } catch (_) {}   // cache is optional
}

/** Saved departures for this connection that haven't left yet (and when they were fetched), or null. */
export function readCache(conn: Connection, now: Date): { at: number, deps: Departure[] } | null {
  try {
    const cached: any = Storage.get(CACHE_KEY)
    if (!cached || cached.key !== keyOf(conn)) return null
    const deps = (cached.deps as Departure[])
      .map(d => ({ ...d, via: d.via || [] }))
      .filter(d => d.actual > now.getTime() - 30000)
    return { at: Number(cached.at) || 0, deps }
  } catch (_) { return null }
}

export function setRefreshing(on: boolean) {
  try {
    if (on) Storage.set(REFRESHING_KEY, Date.now())
    else Storage.remove(REFRESHING_KEY)
  } catch (_) {}
}

/** When the running refresh started, or null if none is running (or it is stale). */
export function refreshingSince(now: Date): number | null {
  try {
    const t = Storage.get(REFRESHING_KEY)
    return typeof t === "number" && now.getTime() - t < SPIN_MAX_MS ? t : null
  } catch (_) { return null }
}
