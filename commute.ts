// commute.ts — config parsing, schedule + BVG API logic (no UI, no Scripting imports,
// so it can be tested in Node). Your personal schedule lives in a private JSON file
// on the phone (see config.ts), never in this code.
import { dbArrivals, dbDepartures, matchKey } from "./db"
import type { DbEvent, DbKey } from "./db"

export const API = "https://v6.bvg.transport.rest"

export type Station = { id: string, name: string }
export type Connection = { days: number[], start: string, end: string, from: Station, to: Station }
export type CommuteConfig = {
  changePenaltyMin: number
  connections: Connection[]
  db?: DbKey   // optional DB API Marketplace key: S-Bahn/regional times straight from DB
}
export type Departure = {
  line: string         // first line you board
  via: string[]        // lines after a change (empty = direct)
  planned: number      // ms timestamps, so they survive Storage/JSON
  actual: number
  delay: number        // minutes
  platform: string | null
  arrival: number
  cancelled: boolean
  src?: "bvg" | "db"   // where the departure time came from
}

// A route with changes must beat a simpler one by more than this many minutes
// per extra change to be shown (changes cost time, stress and missed connections).
export const DEFAULT_CHANGE_PENALTY_MIN = 3

/** Generic example — NOT anyone's real commute. */
export const EXAMPLE_CONFIG: CommuteConfig = {
  changePenaltyMin: 3,
  connections: [
    { days: [1, 2, 3, 4, 5], start: "08:00", end: "09:00",
      from: { id: "900100003", name: "Alexanderplatz" },
      to: { id: "900023201", name: "Zoologischer Garten" } },
    { days: [1, 2, 3, 4, 5], start: "17:00", end: "18:30",
      from: { id: "900023201", name: "Zoologischer Garten" },
      to: { id: "900100003", name: "Alexanderplatz" } },
  ],
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const mins = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m }

/** Parse + validate config JSON. Throws an Error listing every problem found. */
export function parseConfig(text: string): CommuteConfig {
  let raw: any
  // iOS keyboards may turn " into “smart quotes” — undo that before parsing
  try { raw = JSON.parse(text.replace(/[\u201C\u201D]/g, '"')) } catch (e) { throw new Error(`Not valid JSON: ${(e as Error).message}`) }
  const errs: string[] = []
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Config must be a JSON object { … }")

  let penalty = DEFAULT_CHANGE_PENALTY_MIN
  if (raw.changePenaltyMin !== undefined) {
    if (typeof raw.changePenaltyMin !== "number" || !isFinite(raw.changePenaltyMin) || raw.changePenaltyMin < 0)
      errs.push("changePenaltyMin must be a number ≥ 0")
    else penalty = raw.changePenaltyMin
  }

  const conns: Connection[] = []
  if (!Array.isArray(raw.connections) || raw.connections.length === 0) {
    errs.push(`"connections" must be a non-empty list`)
  } else {
    raw.connections.forEach((c: any, i: number) => {
      const p = `connections[${i}]`
      if (!c || typeof c !== "object") { errs.push(`${p} must be an object`); return }
      const before = errs.length
      if (!Array.isArray(c.days) || !c.days.length ||
          !c.days.every((d: any) => Number.isInteger(d) && d >= 0 && d <= 6))
        errs.push(`${p}.days must be a list of 0–6 (0=Sun … 6=Sat)`)
      for (const k of ["start", "end"])
        if (typeof c[k] !== "string" || !TIME_RE.test(c[k])) errs.push(`${p}.${k} must be "HH:MM" (24h)`)
      if (typeof c.start === "string" && typeof c.end === "string" && TIME_RE.test(c.start) &&
          TIME_RE.test(c.end) && mins(c.end) <= mins(c.start))
        errs.push(`${p}: end must be after start (same day)`)
      for (const k of ["from", "to"]) {
        const s = c[k]
        if (!s || typeof s !== "object") { errs.push(`${p}.${k} must be { "id": …, "name": … }`); continue }
        if (typeof s.id === "number") s.id = String(s.id)   // tolerate unquoted IDs
        if (typeof s.id !== "string" || !/^\d{6,}$/.test(s.id)) errs.push(`${p}.${k}.id must be a station ID string like "900100003"`)
        if (typeof s.name !== "string" || !s.name.trim()) errs.push(`${p}.${k}.name must be a non-empty string`)
      }
      if (errs.length === before) conns.push({
        days: [...new Set<number>(c.days)].sort(), start: c.start, end: c.end,
        from: { id: c.from.id, name: c.from.name.trim() }, to: { id: c.to.id, name: c.to.name.trim() },
      })
    })
  }
  let db: DbKey | undefined
  if (raw.db !== undefined && raw.db !== null) {
    const d = raw.db
    if (!d || typeof d !== "object" || typeof d.clientId !== "string" || !d.clientId.trim() ||
        typeof d.apiKey !== "string" || !d.apiKey.trim())
      errs.push(`"db" must be { "clientId": "…", "apiKey": "…" } (or leave it out)`)
    else db = { clientId: d.clientId.trim(), apiKey: d.apiKey.trim() }
  }

  if (errs.length) throw new Error(errs.join("\n"))
  return db ? { changePenaltyMin: penalty, connections: conns, db } : { changePenaltyMin: penalty, connections: conns }
}

export function activeConnection(schedule: Connection[], now: Date): Connection | undefined {
  const d = now.getDay(), t = now.getHours() * 60 + now.getMinutes()
  return schedule.find(c => c.days.includes(d) && t >= mins(c.start) && t < mins(c.end))
}

/** End of the active window, so the widget can switch away when it closes. */
export function windowEnd(c: Connection, now: Date): Date {
  const d = new Date(now); d.setHours(0, mins(c.end), 0, 0); return d
}

export function nextConnection(schedule: Connection[], now: Date): { c: Connection, start: Date } | null {
  for (let add = 0; add <= 7; add++) {
    const day = new Date(now); day.setDate(now.getDate() + add)
    const hits = schedule
      .filter(c => c.days.includes(day.getDay()))
      .map(c => { const start = new Date(day); start.setHours(0, mins(c.start), 0, 0); return { c, start } })
      .filter(x => x.start > now)
      .sort((a, b) => a.start.getTime() - b.start.getTime())
    if (hits.length) return hits[0]
  }
  return null
}

async function getJSON(url: string): Promise<any> {
  const res = await fetch(url, { timeout: 10 } as any)   // seconds — never hang the widget
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export type StationHit = { id: string, name: string }

/** Station search for the setup screen. */
export async function searchStations(query: string): Promise<StationHit[]> {
  const url = `${API}/locations?query=${encodeURIComponent(query)}&results=5&poi=false&addresses=false`
  const data = await getJSON(url)
  return (Array.isArray(data) ? data : [])
    .filter((l: any) => l && l.id && l.name)
    .map((l: any) => ({ id: String(l.id), name: String(l.name) }))
}

// ---- Departures: BVG plans the route; DB, if you have a key, corrects S-Bahn/regional times ----

// How far back to look for late trains (a train more than this late is not shown).
const LOOKBACK_MIN = 20

const RAIL = new Set(["suburban", "regional", "express"])   // BVG products DB has data for
const isRail = (leg: any) => !!(leg && leg.line && RAIL.has(leg.line.product) && leg.line.name)

/** A rail leg end, to look up in DB's board at that station. */
type LegRef = { stop: string, line: string, planned: number }
type Raw = Departure & { depRef?: LegRef, arrRef?: LegRef }

async function bvgDepartures(c: Connection, count: number): Promise<Raw[]> {
  // All routes (direct and with changes); BVG already drops routes that are clearly worse.
  // BVG searches by *scheduled* time, so a train due 2 min ago but running 3 min late would be
  // missing if we searched from now. Search from LOOKBACK_MIN ago; trains that are really gone
  // are dropped later by the cutoff in fetchDepartures.
  const since = new Date(Date.now() - LOOKBACK_MIN * 60000).toISOString()
  const url = `${API}/journeys?from=${c.from.id}&to=${c.to.id}&departure=${encodeURIComponent(since)}` +
    `&results=${count + 10}&stopovers=false&remarks=false&language=en`
  const data = await getJSON(url)
  return (data.journeys || []).map((j: any): Raw => {
    const legs = j.legs.filter((l: any) => !l.walking)
    const first = legs[0], last = legs[legs.length - 1]
    const lines: string[] = legs.map((l: any) => l.line ? l.line.name : "?")
      .filter((n: string, i: number, a: string[]) => i === 0 || n !== a[i - 1])   // staying on the same line isn't a change
    return {
      line: lines[0],
      via: lines.slice(1),
      planned: Date.parse(first.plannedDeparture),
      actual: Date.parse(first.departure || first.plannedDeparture),
      delay: first.departureDelay ? Math.round(first.departureDelay / 60) : 0,
      platform: (first.departurePlatform || first.plannedDeparturePlatform || "").replace(/\s*\(.*\)$/, "") || null,
      arrival: Date.parse(last.arrival || last.plannedArrival),
      cancelled: legs.some((l: any) => l.cancelled),
      src: "bvg",
      depRef: isRail(first)
        ? { stop: first.origin.id, line: first.line.name, planned: Date.parse(first.plannedDeparture) } : undefined,
      arrRef: isRail(last)
        ? { stop: last.destination.id, line: last.line.name, planned: Date.parse(last.plannedArrival) } : undefined,
    }
  })
}

// DB boards are asked for by DHID (de:11000:900079221). BVG knows each stop's DHID; remember them.
const dhidCache: Record<string, string> = {}
async function dhidOf(stopId: string): Promise<string> {
  if (dhidCache[stopId]) return dhidCache[stopId]
  try {
    const s = await getJSON(`${API}/stops/${stopId}`)
    if (s && s.ids && s.ids.ifopt) return (dhidCache[stopId] = String(s.ids.ifopt))
  } catch (_) {}
  return `de:11000:${stopId}`   // Berlin's DHID pattern; good enough if BVG can't be asked
}

/** Board events at each stop, keyed by line + scheduled time. Failures just leave gaps. */
async function boards(kind: "dep" | "arr", key: DbKey, refs: LegRef[]): Promise<Map<string, DbEvent>> {
  const out = new Map<string, DbEvent>()
  const byStop = new Map<string, LegRef[]>()
  for (const r of refs) byStop.set(r.stop, [...(byStop.get(r.stop) || []), r])
  await Promise.all([...byStop].map(async ([stop, rs]) => {
    try {
      const times = rs.map(r => r.planned)
      const from = Math.min(...times) - 5 * 60000, to = Math.max(...times) + 5 * 60000
      const dhid = await dhidOf(stop)
      const events = kind === "dep" ? await dbDepartures(key, dhid, from, to) : await dbArrivals(key, dhid, from, to)
      for (const e of events) out.set(matchKey(e.line, e.planned), e)
    } catch (e) { console.error(e) }
  }))
  return out
}

/** Replace BVG's times for S-Bahn/regional legs with DB's, where DB has the same train. */
async function correctWithDb(raws: Raw[], key: DbKey) {
  const depRefs = raws.map(r => r.depRef).filter((r): r is LegRef => !!r)
  const arrRefs = raws.map(r => r.arrRef).filter((r): r is LegRef => !!r)
  if (!depRefs.length && !arrRefs.length) return
  const [deps, arrs] = await Promise.all([boards("dep", key, depRefs), boards("arr", key, arrRefs)])
  for (const r of raws) {
    const d = r.depRef && deps.get(matchKey(r.depRef.line, r.depRef.planned))
    if (d) {
      r.actual = d.time
      r.delay = Math.max(0, Math.round((d.time - d.planned) / 60000))
      if (d.platform) r.platform = d.platform
      if (d.cancelled) r.cancelled = true
      r.src = "db"
    }
    const a = r.arrRef && arrs.get(matchKey(r.arrRef.line, r.arrRef.planned))
    if (a) {
      r.arrival = a.time
      if (a.cancelled) r.cancelled = true
    }
  }
}

/** If BVG is down: direct S-Bahn/regional trains only, from DB's boards at both ends. */
async function dbOnlyDepartures(c: Connection, key: DbKey): Promise<Raw[]> {
  const now = Date.now()
  const [fromDhid, toDhid] = await Promise.all([dhidOf(c.from.id), dhidOf(c.to.id)])
  const [deps, arrs] = await Promise.all([
    dbDepartures(key, fromDhid, now - LOOKBACK_MIN * 60000, now + 90 * 60000),
    dbArrivals(key, toDhid, now, now + 180 * 60000),
  ])
  const arrByTrain = new Map(arrs.map(a => [a.journeyId, a] as [string, DbEvent]))
  const out: Raw[] = []
  for (const d of deps) {
    const a = arrByTrain.get(d.journeyId)   // same train run reaches the destination
    if (!a || a.planned <= d.planned) continue
    out.push({
      line: d.line, via: [], planned: d.planned, actual: d.time,
      delay: Math.max(0, Math.round((d.time - d.planned) / 60000)),
      platform: d.platform, arrival: a.time, cancelled: d.cancelled || a.cancelled, src: "db",
    })
  }
  return out
}

/**
 * Next departures for a connection. BVG plans the routes (changes, U-Bahn, buses); with a DB key,
 * S-Bahn and regional legs get DB's times. If one service fails the other is used; only if both
 * fail does this throw (and the widget shows the saved times).
 */
export async function fetchDepartures(
  c: Connection, count: number,
  cfg: { changePenaltyMin?: number, db?: DbKey } = {},
): Promise<Departure[]> {
  const changePenaltyMin = cfg.changePenaltyMin ?? DEFAULT_CHANGE_PENALTY_MIN
  let raws: Raw[]
  try {
    raws = await bvgDepartures(c, count)
    if (cfg.db) {
      try { await correctWithDb(raws, cfg.db) } catch (e) { console.error(e) }   // keep BVG's times
    }
  } catch (e) {
    if (!cfg.db) throw e
    console.error(e)
    raws = await dbOnlyDepartures(c, cfg.db)   // throws too if DB is also down
    if (!raws.length) throw e   // e.g. a U-Bahn trip DB doesn't cover: treat as offline (saved times)
  }

  const cutoff = Date.now() - 60 * 1000   // keep trains for a minute after they leave
  const seen = new Set<string>()
  return raws
    .map(({ depRef, arrRef, ...d }): Departure => d)
    .filter((d: Departure) => {
      const k = `${d.line}|${d.actual}|${d.via.join(",")}`
      if (d.actual <= cutoff || seen.has(k)) return false
      seen.add(k); return true
    })
    // Drop routes that another route beats: leaves no earlier, and arrives no later
    // once each extra change is counted as changePenaltyMin extra minutes.
    .filter((a: Departure, _: number, all: Departure[]) => !all.some(b => b !== a &&
      b.actual >= a.actual &&
      b.arrival <= a.arrival + (a.via.length - b.via.length) * changePenaltyMin * 60000 &&
      !(b.actual === a.actual && b.arrival === a.arrival && b.via.length === a.via.length)))
    // Fastest arrival first; a route that leaves later but arrives earlier wins.
    .sort((a: Departure, b: Departure) => a.arrival - b.arrival || a.actual - b.actual)
    .slice(0, count)
}
