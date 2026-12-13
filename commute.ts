// commute.ts — config parsing, schedule + BVG API logic (no UI, no Scripting imports,
// so it can be tested in Node). Your personal schedule lives in a private JSON file
// on the phone (see config.ts), never in this code.

export const API = "https://v6.bvg.transport.rest"

export type Station = { id: string, name: string }
export type Connection = { days: number[], start: string, end: string, from: Station, to: Station }
export type CommuteConfig = { changePenaltyMin: number, connections: Connection[] }
export type Departure = {
  line: string         // first line you board
  via: string[]        // lines after a change (empty = direct)
  planned: number      // ms timestamps, so they survive Storage/JSON
  actual: number
  delay: number        // minutes
  platform: string | null
  arrival: number
  cancelled: boolean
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
  if (errs.length) throw new Error(errs.join("\n"))
  return { changePenaltyMin: penalty, connections: conns }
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

export async function fetchDepartures(
  c: Connection, count: number, changePenaltyMin: number = DEFAULT_CHANGE_PENALTY_MIN,
): Promise<Departure[]> {
  // All routes (direct and with changes); BVG already drops routes that are clearly worse.
  const url = `${API}/journeys?from=${c.from.id}&to=${c.to.id}` +
    `&results=${count + 6}&stopovers=false&remarks=false&language=en`
  const data = await getJSON(url)

  const cutoff = Date.now() - 60 * 1000   // keep trains for a minute after they leave
  const seen = new Set<string>()
  return (data.journeys || []).map((j: any): Departure => {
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
    }
  })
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
