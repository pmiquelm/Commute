// db.ts — Deutsche Bahn "OpenBoards" API (free plan on the DB API Marketplace):
// departure and arrival boards for S-Bahn and regional trains, from the same DB system
// (RIS) that feeds the platform screens. No Scripting imports, so it can be tested in Node.
// The key is the user's own and lives only in their config file on the phone.

export const DB_API = "https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1"

export type DbKey = { clientId: string, apiKey: string }

/** One train at one station, as DB reports it. Times are ms timestamps. */
export type DbEvent = {
  journeyId: string       // DB's ID of the whole train run, the same at every station
  number: number          // DB train number (not the same numbering as BVG's `fahrtNr`)
  line: string            // e.g. "S47", "RE1"
  planned: number
  time: number            // best known time: forecast or actual
  platform: string | null
  cancelled: boolean
}

async function board(kind: "departures" | "arrivals", key: DbKey, dhid: string,
                     from: number, to: number): Promise<DbEvent[]> {
  const res = await fetch(`${DB_API}/${kind}`, {
    method: "POST",
    headers: {
      "DB-Client-ID": key.clientId,
      "DB-Api-Key": key.apiKey,
      "Accept": "application/json",   // the documented vnd.de.db.ris+json type gets "406 Not Acceptable"
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      stopPlaceOrStation: { dhids: [dhid] },
      timeWindow: { timeStart: new Date(from).toISOString(), timeEnd: new Date(to).toISOString() },
      maxEntriesPerTransportType: 50,
      languages: ["deu"],
    }),
    timeout: 10,   // seconds (Scripting) — never hang the widget
  } as any)
  if (!res.ok) throw new Error(`DB ${kind}: HTTP ${res.status}`)
  const data: any = await res.json()
  const list: any[] = data[kind] || []
  return list.map((e: any): DbEvent => {
    const t = e.transport || {}
    return {
      journeyId: String(e.journeyId),
      number: Number(t.journeyNumber),
      line: (t.line && t.line.name) || `${t.category || ""}${t.journeyNumber ?? ""}`,
      planned: Date.parse(e.timeSchedule),
      time: Date.parse(e.time || e.timeSchedule),
      platform: (e.platform && e.platform.name) || (e.platformSchedule && e.platformSchedule.name) || null,
      cancelled: !!(e.cancelled || (e.journeyInfo && e.journeyInfo.journeyCancelled)),
    }
  }).filter(e => isFinite(e.planned) && isFinite(e.time))
}

export const dbDepartures = (key: DbKey, dhid: string, from: number, to: number) =>
  board("departures", key, dhid, from, to)
export const dbArrivals = (key: DbKey, dhid: string, from: number, to: number) =>
  board("arrivals", key, dhid, from, to)

/**
 * Lookup key for matching a BVG leg to a DB event at the same station: line + scheduled time.
 * (Train numbers can't be used: BVG and DB number the same S-Bahn differently.)
 */
export const matchKey = (line: string, planned: number) => `${line.replace(/\s+/g, "")}|${planned}`
