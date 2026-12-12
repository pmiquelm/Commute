// app_intents.tsx — the refresh button on the widget runs this
import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import { activeConnection, fetchDepartures } from "./commute"
import { loadConfig } from "./config"
import { MAX_ROWS, saveCache } from "./refresh"

export const RefreshIntent = AppIntentManager.register({
  name: "RefreshCommuteIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async () => {
    // iOS redraws the widget as soon as this returns, so fetch here (about a second) and
    // the redraw shows the new times straight away. A spinner during the fetch isn't possible:
    // nothing on the widget changes until perform() has returned.
    const loaded = loadConfig()
    const conn = loaded.ok ? activeConnection(loaded.config.connections, new Date()) : undefined
    if (loaded.ok && conn) {
      try {
        saveCache(conn, await fetchDepartures(conn, MAX_ROWS, loaded.config.changePenaltyMin), true)
      } catch (e) {
        console.error(e)   // the widget then fetches itself and shows "Offline" if that fails too
      }
    }
    Widget.reloadAll()
  },
})
