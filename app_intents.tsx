// app_intents.tsx — the refresh button on the widget runs this
import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"

export const RefreshIntent = AppIntentManager.register({
  name: "RefreshCommuteIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async () => {
    // Re-runs widget.tsx, which fetches fresh departures
    Widget.reloadAll()
  },
})
