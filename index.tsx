// index.tsx — runs when you tap ▶︎ in Scripting: a small setup screen.
// Paste/edit your private config, look up station IDs, preview the widget.
// Pasteboard and FileManager are Scripting globals (no import needed).
import {
  Button, Form, HStack, Navigation, NavigationStack, Script, Section, Spacer,
  Text, TextField, VStack, Widget, useState,
} from "scripting"
import { EXAMPLE_CONFIG, parseConfig, searchStations } from "./commute"
import { dbDepartures } from "./db"
import type { StationHit } from "./commute"
import { configPath, loadConfig, saveConfig } from "./config"

type Status = { kind: "ok" | "error" | "info", text: string } | null

function initialState(): { text: string, status: Status } {
  const r = loadConfig()
  if (r.ok) return { text: JSON.stringify(r.config, null, 2), status: { kind: "info", text: "Loaded your saved config." } }
  if (r.reason === "invalid")
    return { text: r.text ?? "", status: { kind: "error", text: "Saved config is invalid:\n" + r.error } }
  return {
    text: JSON.stringify(EXAMPLE_CONFIG, null, 2),
    status: { kind: "info", text: "No config yet — this is an example. Replace it with your own and tap Save." },
  }
}

function SetupView({ init }: { init: { text: string, status: Status } }) {
  const dismiss = Navigation.useDismiss()
  const [text, setText] = useState(init.text)
  const [status, setStatus] = useState<Status>(init.status)
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<StationHit[]>([])
  const [searching, setSearching] = useState(false)

  function validate() {
    try {
      const c = parseConfig(text)
      setStatus({ kind: "ok", text: `Looks good: ${c.connections.length} connection(s). ` +
        (c.db ? "DB key set: tap Check DB key to test it." : "No DB key: BVG times only.") })
    } catch (e) { setStatus({ kind: "error", text: String((e as Error).message ?? e) }) }
  }

  async function save() {
    try {
      const c = await saveConfig(text)
      setText(JSON.stringify(c, null, 2))
      Widget.reloadAll()
      setStatus({ kind: "ok", text: `Saved ${c.connections.length} connection(s). Widgets are reloading.` })
    } catch (e) { setStatus({ kind: "error", text: "Not saved:\n" + String((e as Error).message ?? e) }) }
  }

  /** Asks DB for the next trains at the first connection's start, to prove the key works. */
  async function checkDb() {
    try {
      const c = parseConfig(text)
      if (!c.db) { setStatus({ kind: "info", text: 'No "db" key in the config: the widget uses BVG only.' }); return }
      const from = c.connections[0].from
      setStatus({ kind: "info", text: "Asking DB…" })
      const now = Date.now()
      // Berlin DHID pattern; the widget asks BVG for the exact one
      const trains = await dbDepartures(c.db, `de:11000:${from.id}`, now, now + 60 * 60000)
      setStatus({ kind: "ok", text: `DB key works: ${trains.length} S-Bahn/regional departures from ${from.name} in the next hour` +
        (trains.length ? ` (next: ${trains[0].line}).` : ".") })
    } catch (e) { setStatus({ kind: "error", text: "DB check failed:\n" + String((e as Error).message ?? e) }) }
  }

  async function search() {
    const q = query.trim()
    if (!q) return
    setSearching(true)
    try {
      const r = await searchStations(q)
      setHits(r)
      if (!r.length) setStatus({ kind: "info", text: `No stations found for "${q}".` })
    } catch (e) { setStatus({ kind: "error", text: "Station search failed: " + String(e) }) }
    setSearching(false)
  }

  async function copy(h: StationHit) {
    const snippet = `{ "id": "${h.id}", "name": "${h.name.replace(/\s*\(Berlin\)$/, "").replace(/"/g, "'")}" }`
    await Pasteboard.setString(snippet)
    setStatus({ kind: "info", text: "Copied: " + snippet })
  }

  async function preview() {
    try { await Widget.preview({ family: "systemMedium" }) }
    catch (e) { setStatus({ kind: "error", text: "Preview failed: " + String(e) }) }
  }

  const color = status?.kind === "error" ? "systemRed" : status?.kind === "ok" ? "systemGreen" : "secondaryLabel"

  return <NavigationStack>
    <Form
      navigationTitle="Commute setup"
      navigationBarTitleDisplayMode="inline"
      toolbar={{ cancellationAction: <Button title="Done" action={dismiss} /> }}
    >
      <Section
        header={<Text>Config (JSON)</Text>}
        footer={<Text>days: 0=Sun … 6=Sat · times "HH:MM", end exclusive · stored only on this phone</Text>}
      >
        <TextField
          title="Config"
          value={text}
          onChanged={setText}
          prompt="Paste your config JSON"
          axis="vertical"
          lineLimit={{ min: 8, max: 20 }}
          font={12}
          monospaced
        />
        <HStack>
          <Button title="Validate" action={validate} buttonStyle="bordered" />
          <Spacer />
          <Button title="Paste" action={async () => {
            const s = await Pasteboard.getString()
            if (s) { setText(s); setStatus({ kind: "info", text: "Pasted from clipboard — tap Validate or Save." }) }
          }} buttonStyle="bordered" />
          <Spacer />
          <Button title="Save" action={save} buttonStyle="borderedProminent" />
        </HStack>
        <Button title="Check DB key" action={checkDb} buttonStyle="bordered" />
        {status ? <Text font={13} foregroundStyle={color}>{status.text}</Text> : null}
      </Section>

      <Section header={<Text>Widget</Text>}>
        <Button title="Preview widget" systemImage="rectangle.on.rectangle" action={preview} />
        <Button title="Reload widgets" systemImage="arrow.clockwise" action={() => {
          Widget.reloadAll(); setStatus({ kind: "info", text: "Widgets asked to reload." })
        }} />
      </Section>

      <Section
        header={<Text>Find station IDs</Text>}
        footer={<Text>Tap a result to copy its {"{ id, name }"} for the config.</Text>}
      >
        <HStack>
          <TextField title="Station" value={query} onChanged={setQuery} prompt="e.g. Alexanderplatz" />
          <Button title={searching ? "…" : "Search"} action={search} buttonStyle="bordered" />
        </HStack>
        {hits.map(h => <Button action={() => copy(h)}>
          <VStack alignment="leading" spacing={2}>
            <Text font={14} foregroundStyle="label">{h.name}</Text>
            <Text font={12} foregroundStyle="secondaryLabel">{h.id}</Text>
          </VStack>
        </Button>)}
      </Section>

      <Section header={<Text>Storage</Text>}>
        <Text font={11} foregroundStyle="secondaryLabel">{configPath()}</Text>
      </Section>
    </Form>
  </NavigationStack>
}

async function run() {
  try {
    await Navigation.present({ element: <SetupView init={initialState()} /> })
  } catch (e) {
    console.error("Setup failed: " + String(e))
  }
  Script.exit()
}

run()
