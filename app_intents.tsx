// app_intents.tsx — the refresh button on the widget runs this
import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import { activeConnection, fetchDepartures } from "./commute"
import type { CommuteConfig, Connection } from "./commute"
import { loadConfig } from "./config"
import { MAX_ROWS, saveCache, setRefreshing } from "./refresh"

/** Fetch fresh departures, then stop the spinner and redraw with the result. */
async function refreshInBackground(conn: Connection, cfg: CommuteConfig) {
  try {
    saveCache(conn, await fetchDepartures(conn, MAX_ROWS, cfg.changePenaltyMin))
  } catch (e) {
    console.error(e)   // the widget fetches itself on the next redraw and shows "Offline" if that fails too
  } finally {
    setRefreshing(false)
    Widget.reloadAll()
  }
}

export const RefreshIntent = AppIntentManager.register({
  name: "RefreshCommuteIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async () => {
    const loaded = loadConfig()
    const conn = loaded.ok ? activeConnection(loaded.config.connections, new Date()) : undefined
    if (!loaded.ok || !conn) { Widget.reloadAll(); return }   // nothing to fetch: just redraw

    // iOS only redraws the widget once perform() has returned, so return straight away:
    // the widget then redraws with the saved times and a spinning arrow.
    // The fetch is deliberately not awaited; when it finishes it redraws the widget again.
    setRefreshing(true)
    refreshInBackground(conn, loaded.config)
  },
})
