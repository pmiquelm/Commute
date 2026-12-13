// index.tsx — runs when you tap ▶︎ in Scripting: the setup screen.
// Build your connections with pickers (stations, days, times), add an optional DB key,
// or edit the raw JSON under "Advanced". Everything is stored only on this phone.
// Pasteboard and FileManager are Scripting globals (no import needed).
import {
  Button, DatePicker, DisclosureGroup, ForEach, Form, HStack, Navigation, NavigationStack,
  Script, Section, SecureField, Spacer, Stepper, Text, TextField, VStack, Widget, useState,
} from "scripting"
import { DEFAULT_CHANGE_PENALTY_MIN, EXAMPLE_CONFIG, parseConfig, searchStations } from "./commute"
import type { CommuteConfig, Connection, Station, StationHit } from "./commute"
import { dbDepartures } from "./db"
import { configPath, loadConfig, saveConfig } from "./config"

type Status = { kind: "ok" | "error" | "info", text: string } | null

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"]          // index = JS day (0 = Sunday)
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]                         // show Monday first

/** "Mon–Fri", "Tue, Thu", "Every day" … */
function daysLabel(days: number[]): string {
  const set = new Set(days)
  if (set.size === 7) return "Every day"
  const ordered = WEEK_ORDER.filter(d => set.has(d))
  if (ordered.join() === "1,2,3,4,5") return "Mon–Fri"
  if (ordered.join() === "6,0") return "Weekends"
  return ordered.map(d => DAY_NAMES[d]).join(", ")
}

const pad = (n: number) => String(n).padStart(2, "0")
/** "HH:MM" ⇄ a timestamp today, for DatePicker. */
function timeToMs(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  const d = new Date(); d.setHours(h || 0, m || 0, 0, 0); return d.getTime()
}
function msToTime(ms: number): string { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }

/** "S+U Hermannstr. (Berlin)" → "Hermannstr." — a short label for the widget. */
const shortName = (name: string) => name.replace(/\s*\((Berlin|Potsdam)\)$/, "").replace(/^(S\+U|S|U)\s+/, "")

// ---- Station picker: search BVG, tap a result ----

function StationPicker({ label, value, onChanged }: {
  label: string, value: Station | null, onChanged: (s: Station) => void,
}) {
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<StationHit[]>([])
  const [message, setMessage] = useState("")

  async function search() {
    const q = query.trim()
    if (!q) return
    setMessage("Searching…")
    try {
      const r = await searchStations(q)
      setHits(r)
      setMessage(r.length ? "" : `No stations found for "${q}".`)
    } catch (e) { setMessage("Search failed: " + String(e)) }
  }

  return <Section header={<Text>{label}</Text>}>
    {value
      ? <TextField title="Name on widget" value={value.name} prompt="Short name"
          onChanged={name => onChanged({ ...value, name })} />
      : <Text foregroundStyle="secondaryLabel">No station chosen yet</Text>}
    <HStack>
      <TextField title="Search" value={query} onChanged={setQuery} prompt="Search a station, e.g. Hermannstr" />
      <Button title="Search" action={search} buttonStyle="bordered" />
    </HStack>
    {message ? <Text font={12} foregroundStyle="secondaryLabel">{message}</Text> : null}
    {hits.map(h => <Button action={() => { onChanged({ id: h.id, name: shortName(h.name) }); setHits([]); setQuery("") }}>
      <HStack>
        <Text foregroundStyle="label">{h.name}</Text>
        <Spacer />
        {value && value.id === h.id ? <Text foregroundStyle="systemGreen">✓</Text> : null}
      </HStack>
    </Button>)}
  </Section>
}

// ---- One connection: stations, days, time window ----

function ConnectionEditor({ initial, onDone, onCancel }: {
  initial: Connection | null, onDone: (c: Connection) => void, onCancel: () => void,
}) {
  const [from, setFrom] = useState<Station | null>(initial ? initial.from : null)
  const [to, setTo] = useState<Station | null>(initial ? initial.to : null)
  const [days, setDays] = useState<number[]>(initial ? initial.days : [1, 2, 3, 4, 5])
  const [start, setStart] = useState(initial ? initial.start : "08:00")
  const [end, setEnd] = useState(initial ? initial.end : "09:00")

  const toggleDay = (d: number) => setDays(days.includes(d) ? days.filter(x => x !== d) : [...days, d].sort())
  const problem =
    !from || !to ? "Choose both stations." :
    from.id === to.id ? "From and To must be different stations." :
    !days.length ? "Choose at least one day." :
    timeToMs(end) <= timeToMs(start) ? "End must be after start (same day)." : ""

  return <NavigationStack>
    <Form
      navigationTitle={initial ? "Edit connection" : "New connection"}
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button title="Cancel" action={onCancel} />,
        confirmationAction: <Button title="Done" disabled={!!problem}
          action={() => onDone({ days: [...days].sort(), start, end, from: from!, to: to! })} />,
      }}
    >
      <StationPicker label="From" value={from} onChanged={setFrom} />
      <StationPicker label="To" value={to} onChanged={setTo} />

      <Section header={<Text>Days</Text>} footer={<Text>{daysLabel(days) || "No days"}</Text>}>
        <HStack spacing={6}>
          {WEEK_ORDER.map(d => <Button
            title={DAY_LETTERS[d]}
            buttonStyle={days.includes(d) ? "borderedProminent" : "bordered"}
            action={() => toggleDay(d)}
          />)}
        </HStack>
        <HStack>
          <Button title="Mon–Fri" buttonStyle="borderless" action={() => setDays([1, 2, 3, 4, 5])} />
          <Spacer />
          <Button title="Weekends" buttonStyle="borderless" action={() => setDays([0, 6])} />
          <Spacer />
          <Button title="Every day" buttonStyle="borderless" action={() => setDays([0, 1, 2, 3, 4, 5, 6])} />
        </HStack>
      </Section>

      <Section header={<Text>Time window</Text>}
        footer={<Text>The widget shows this connection from the start time until just before the end time.</Text>}>
        <DatePicker title="Start" value={timeToMs(start)} onChanged={ms => setStart(msToTime(ms))}
          displayedComponents={["hourAndMinute"]} />
        <DatePicker title="End" value={timeToMs(end)} onChanged={ms => setEnd(msToTime(ms))}
          displayedComponents={["hourAndMinute"]} />
      </Section>

      {problem ? <Section><Text foregroundStyle="systemOrange">{problem}</Text></Section> : null}
    </Form>
  </NavigationStack>
}

// ---- Main screen ----

function initialState(): { config: CommuteConfig, status: Status } {
  const r = loadConfig()
  if (r.ok) return { config: r.config, status: { kind: "info", text: "Loaded your saved config." } }
  if (r.reason === "invalid")
    return { config: { changePenaltyMin: DEFAULT_CHANGE_PENALTY_MIN, connections: [] },
      status: { kind: "error", text: "Your saved config is invalid, so it was not loaded:\n" + r.error +
        "\nFix it under Advanced, or set up your connections again and Save." } }
  return { config: { changePenaltyMin: DEFAULT_CHANGE_PENALTY_MIN, connections: [] },
    status: { kind: "info", text: "No config yet: add your first connection." } }
}

function SetupView({ init }: { init: { config: CommuteConfig, status: Status } }) {
  const dismiss = Navigation.useDismiss()
  const [connections, setConnections] = useState<Connection[]>(init.config.connections)
  const [penalty, setPenalty] = useState(init.config.changePenaltyMin)
  const [clientId, setClientId] = useState(init.config.db ? init.config.db.clientId : "")
  const [apiKey, setApiKey] = useState(init.config.db ? init.config.db.apiKey : "")
  const [status, setStatus] = useState<Status>(init.status)
  const [editing, setEditing] = useState<number | null>(null)   // index, or -1 for a new one
  const [json, setJson] = useState("")

  /** The config as it stands on screen. */
  function current(): CommuteConfig {
    const c: CommuteConfig = { changePenaltyMin: penalty, connections }
    if (clientId.trim() || apiKey.trim()) c.db = { clientId: clientId.trim(), apiKey: apiKey.trim() }
    return c
  }

  async function save() {
    try {
      const c = await saveConfig(JSON.stringify(current()))   // validates first; nothing broken is written
      Widget.reloadAll()
      setStatus({ kind: "ok", text: `Saved ${c.connections.length} connection(s). Widgets are reloading.` })
    } catch (e) { setStatus({ kind: "error", text: "Not saved:\n" + String((e as Error).message ?? e) }) }
  }

  /** Asks DB for the next trains at the first connection's start, to prove the key works. */
  async function checkDb() {
    try {
      const c = parseConfig(JSON.stringify(current()))
      if (!c.db) { setStatus({ kind: "info", text: "No DB key entered: the widget uses BVG only." }); return }
      if (!c.connections.length) { setStatus({ kind: "info", text: "Add a connection first, then check the key." }); return }
      const from = c.connections[0].from
      setStatus({ kind: "info", text: "Asking DB…" })
      const now = Date.now()
      // Berlin DHID pattern; the widget asks BVG for the exact one
      const trains = await dbDepartures(c.db, `de:11000:${from.id}`, now, now + 60 * 60000)
      setStatus({ kind: "ok", text: `DB key works: ${trains.length} S-Bahn/regional departures from ${from.name} in the next hour` +
        (trains.length ? ` (next: ${trains[0].line}).` : ".") })
    } catch (e) { setStatus({ kind: "error", text: "DB check failed:\n" + String((e as Error).message ?? e) }) }
  }

  function applyJson() {
    try {
      const c = parseConfig(json)
      setConnections(c.connections); setPenalty(c.changePenaltyMin)
      setClientId(c.db ? c.db.clientId : ""); setApiKey(c.db ? c.db.apiKey : "")
      setStatus({ kind: "info", text: `Loaded ${c.connections.length} connection(s) from JSON. Tap Save to keep them.` })
    } catch (e) { setStatus({ kind: "error", text: String((e as Error).message ?? e) }) }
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
      toolbar={{
        cancellationAction: <Button title="Close" action={dismiss} />,
        confirmationAction: <Button title="Save" action={save} />,
      }}
      sheet={{
        isPresented: editing !== null,
        onChanged: (shown: boolean) => { if (!shown) setEditing(null) },
        content: <ConnectionEditor
          initial={editing !== null && editing >= 0 ? connections[editing] : null}
          onCancel={() => setEditing(null)}
          onDone={c => {
            setConnections(editing !== null && editing >= 0
              ? connections.map((x, i) => i === editing ? c : x)
              : [...connections, c])
            setEditing(null)
            setStatus({ kind: "info", text: "Tap Save to keep your changes." })
          }}
        />,
      }}
    >
      {status ? <Section><Text font={13} foregroundStyle={color}>{status.text}</Text></Section> : null}

      <Section
        header={<Text>Connections</Text>}
        footer={<Text>Tap one to edit, swipe left to delete. When two overlap, the first one in the list wins.</Text>}
      >
        <ForEach
          count={connections.length}
          itemBuilder={i => {
            const c = connections[i]
            return <Button action={() => setEditing(i)}>
              <VStack alignment="leading" spacing={2}>
                <Text foregroundStyle="label">{c.from.name} → {c.to.name}</Text>
                <Text font={13} foregroundStyle="secondaryLabel">{daysLabel(c.days)} · {c.start}–{c.end}</Text>
              </VStack>
            </Button>
          }}
          onDelete={indices => {
            setConnections(connections.filter((_, i) => !indices.includes(i)))
            setStatus({ kind: "info", text: "Tap Save to keep your changes." })
          }}
        />
        <Button title="Add connection" systemImage="plus.circle.fill" action={() => setEditing(-1)} />
      </Section>

      <Section header={<Text>Routes</Text>}
        footer={<Text>A route with an extra change is only shown if it arrives at least this much earlier.</Text>}>
        <Stepper
          onIncrement={() => setPenalty(Math.min(30, penalty + 1))}
          onDecrement={() => setPenalty(Math.max(0, penalty - 1))}
        >
          <Text>Each change must save {penalty} min</Text>
        </Stepper>
      </Section>

      <Section header={<Text>DB times (optional)</Text>}
        footer={<Text>A free DB API Marketplace key subscribed to OpenBoards gives S-Bahn and regional trains DB's own times. Leave empty to use BVG only.</Text>}>
        <TextField title="Client ID" value={clientId} onChanged={setClientId} prompt="Client ID" />
        <SecureField title="API key" value={apiKey} onChanged={setApiKey} prompt="API key" />
        <Button title="Check DB key" action={checkDb} />
      </Section>

      <Section header={<Text>Widget</Text>}>
        <Button title="Preview widget" systemImage="rectangle.on.rectangle" action={preview} />
        <Button title="Reload widgets" systemImage="arrow.clockwise" action={() => {
          Widget.reloadAll(); setStatus({ kind: "info", text: "Widgets asked to reload." })
        }} />
      </Section>

      <Section header={<Text>Advanced</Text>}>
        <DisclosureGroup title="Edit as JSON">
          <HStack>
            <Button title="Show current" buttonStyle="bordered"
              action={() => setJson(JSON.stringify(current(), null, 2))} />
            <Spacer />
            <Button title="Example" buttonStyle="bordered"
              action={() => setJson(JSON.stringify(EXAMPLE_CONFIG, null, 2))} />
            <Spacer />
            <Button title="Paste" buttonStyle="bordered" action={async () => {
              const s = await Pasteboard.getString(); if (s) setJson(s)
            }} />
          </HStack>
          <TextField title="Config" value={json} onChanged={setJson} prompt="Config JSON"
            axis="vertical" lineLimit={{ min: 6, max: 20 }} font={12} monospaced />
          <Button title="Use this JSON" action={applyJson} buttonStyle="borderedProminent" />
        </DisclosureGroup>
        <Text font={11} foregroundStyle="secondaryLabel">Stored at {configPath()}</Text>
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
