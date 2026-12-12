// app_intents.tsx — the refresh button on the widget runs this
import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import { activeConnection, fetchDepartures } from "./commute"
import { loadConfig } from "./config"
import { MAX_ROWS, saveCache, setRefreshing } from "./refresh"

export const RefreshIntent = AppIntentManager.register({
  name: "RefreshCommuteIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async () => {
    const loaded = loadConfig()
    const conn = loaded.ok ? activeConnection(loaded.config.connections, new Date()) : undefined
    if (!loaded.ok || !conn) { Widget.reloadAll(); return }   // nothing to fetch: just redraw

    // 1. Redraw at once with the saved times and a spinning arrow
    setRefreshing(true)
    Widget.reloadAll()
    try {
      // 2. Fetch fresh departures here, so the widget can show them without fetching again
      saveCache(conn, await fetchDepartures(conn, MAX_ROWS, loaded.config.changePenaltyMin))
    } catch (e) {
      console.error(e)   // the widget fetches itself on the next redraw and shows "Offline" if that fails too
    } finally {
      // 3. Stop spinning and show the result
      setRefreshing(false)
      Widget.reloadAll()
    }
  },
})
