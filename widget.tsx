// widget.tsx — the home-screen widget
import {
  Button, Capsule, HStack, Image, Spacer, Text, TimerIntervalLabel,
  VStack, Widget,
} from "scripting"
import type { VirtualNode } from "scripting"
import { RefreshIntent } from "./app_intents"
import {
  activeConnection, nextConnection, windowEnd, fetchDepartures,
} from "./commute"
import type { Connection, Departure, CommuteConfig } from "./commute"
import { loadConfig } from "./config"
import { FRESH_MS, readCache, saveCache } from "./refresh"

const ROWS: Record<string, number> = { systemSmall: 3, systemMedium: 4, systemLarge: 9, systemExtraLarge: 9 }

// Layout in points. Heights are estimates of SF text line heights (about 1.2 × font size), used to
// work out how many rows fit, so the content never overflows and gets cropped at the top and bottom.
const PAD = { top: 14, bottom: 12, side: 14 }
const GAP = 5          // between header, rows, spacer and footer
const HEADER_H = 17    // 14 pt bold title
const ROW_H = 18       // 15 pt departure time (tallest thing in a row)
const FOOTER_H = 12    // 10 pt "Updated" line

/** Rows that fit this widget on this phone, capped by the size's normal row count. */
function rowsThatFit(): number {
  const max = ROWS[Widget.family] ?? 4
  const h = Widget.displaySize?.height
  if (!h) return max
  // children: header, n rows, spacer, footer → n + 2 gaps
  const free = h - PAD.top - PAD.bottom - HEADER_H - FOOTER_H - 2 * GAP
  return Math.max(1, Math.min(max, Math.floor(free / (ROW_H + GAP))))
}
// Badge colours in BVG/VBB style
function lineColor(name: string) {
  if (/^U/.test(name)) return "#0a65b4"            // U-Bahn
  if (/^S/.test(name)) return "#008d4f"            // S-Bahn
  if (/^(M\d|\d{2}$)/.test(name)) return "#be1414" // tram (M10, 21…)
  if (/^(RE|RB|IC|ICE|FEX)/.test(name)) return "#e30613" // regional/long-distance
  return "#95276e"                                  // bus
}

const pad = (n: number) => String(n).padStart(2, "0")
const hhmm = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/** `turnedAt`: when the refresh button last fetched; the arrow does one turn when it changes. */
function RefreshButton({ turnedAt }: { turnedAt?: number }) {
  return <Button intent={RefreshIntent(undefined)} buttonStyle="plain">
    {turnedAt
      ? <Image systemName="arrow.clockwise" font={13} fontWeight="semibold" foregroundStyle="systemGreen"
          symbolEffect={{ effect: "rotateClockwise", value: turnedAt, options: { nonRepeating: true } }} />
      : <Image systemName="arrow.clockwise" font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" />}
  </Button>
}

function Header({ title, turnedAt }: { title: string, turnedAt?: number }) {
  return <HStack>
    <Text font={14} fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>{title}</Text>
    <Spacer />
    <RefreshButton turnedAt={turnedAt} />
  </HStack>
}

function Row({ d, compact, now }: { d: Departure, compact: boolean, now: number }) {
  const late = d.delay >= 5 ? "systemRed" : "systemOrange"

  return <HStack spacing={8}>
    {/* line badge, fixed width so every row lines up */}
    <Text
      font={11} fontWeight="bold" foregroundStyle="white" lineLimit={1}
      frame={{ width: 30 }}
      padding={{ vertical: 2 }}
      background={<Capsule fill={lineColor(d.line)} />}
    >{d.line}</Text>

    {/* departure time, with the delay right next to it */}
    <HStack spacing={3} frame={{ width: compact ? 62 : 72, alignment: "leading" }}>
      <Text font={15} fontWeight="semibold" monospacedDigit
        foregroundStyle={d.cancelled ? "systemRed" : "label"}
        strikethrough={d.cancelled ? "systemRed" : undefined}
      >{hhmm(d.actual)}</Text>
      {d.delay > 0 && !d.cancelled
        ? <Text font={10} fontWeight="bold" foregroundStyle={late}>+{d.delay}</Text>
        : null}
    </HStack>

    {/* live countdown: ticks on the Home Screen without the script running */}
    {d.cancelled
      ? <Text font={12} fontWeight="medium" foregroundStyle="systemRed">cancelled</Text>
      : <TimerIntervalLabel
          from={now} to={Math.max(d.actual, now)}
          countsDown showsHours={false}
          font={13} fontWeight="medium" monospacedDigit
          foregroundStyle={d.delay > 0 ? late : "systemGreen"}
          frame={{ width: 46, alignment: "leading" }}
        />}

    {compact && d.via.length ? <Text font={10} foregroundStyle="systemOrange">⇄</Text> : null}
    {compact ? null : <Spacer />}
    {compact ? null
      : <HStack spacing={4}>
          {d.via.length
            ? <Text font={10} fontWeight="semibold" foregroundStyle="systemOrange" lineLimit={1}>⇄ {d.via.join(" › ")}</Text>
            : (d.platform ? <Text font={11} foregroundStyle="secondaryLabel">Pl. {d.platform}</Text> : null)}
          <Text font={11} monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1}>→ {hhmm(d.arrival)}</Text>
        </HStack>}
  </HStack>
}

function Shell({ children }: { children: VirtualNode | VirtualNode[] }) {
  return <VStack
    alignment="leading" spacing={GAP}
    padding={{ horizontal: PAD.side, top: PAD.top, bottom: PAD.bottom }}
    frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
    widgetBackground={{ light: "white", dark: "#1c1c1e" }}
  >{children}</VStack>
}

async function liveView(conn: Connection, cfg: CommuteConfig, now: Date) {
  const count = rowsThatFit()
  const t = now.getTime()
  const cached = readCache(conn, now)
  let deps: Departure[] = []
  let offline = false
  let updated = t
  let manual = false   // shown just after the refresh button fetched new times
  if (cached && t - cached.at < FRESH_MS) {
    // Just fetched (usually by the refresh button): no need to ask BVG again
    deps = cached.deps
    updated = cached.at
    manual = cached.manual
  } else {
    try {
      deps = await fetchDepartures(conn, count, cfg.changePenaltyMin)
      saveCache(conn, deps)
    } catch (e) {
      offline = true
      console.error(e)
      if (cached) deps = cached.deps
    }
  }
  deps = deps.slice(0, count)

  const view = <Shell>
    <Header title={`${conn.from.name} → ${conn.to.name}`} turnedAt={manual ? updated : undefined} />
    {deps.length
      ? deps.map(d => <Row d={d} compact={Widget.family === "systemSmall"} now={t} />)
      : <Text font={12} foregroundStyle="secondaryLabel">
          {offline ? "Can't reach BVG right now" : "No departures found"}
        </Text>}
    <Spacer />
    <Text font={10} fontWeight={manual ? "semibold" : undefined}
      foregroundStyle={offline ? "systemOrange" : manual ? "systemGreen" : "tertiaryLabel"}>
      {offline ? `Offline · showing saved times` : manual ? `✓ Updated ${hhmm(updated)}` : `Updated ${hhmm(updated)}`}
    </Text>
  </Shell>

  // Ask iOS to re-run when the first train leaves, every ~5 min, or when the window closes.
  const candidates = [t + 5 * 60000, windowEnd(conn, now).getTime()]
  if (deps.length) candidates.push(deps[0].actual + 30000)
  const next = new Date(Math.max(t + 60000, Math.min(...candidates)))
  return { view, next }
}

function idleView(cfg: CommuteConfig, now: Date) {
  const nx = nextConnection(cfg.connections, now)
  const view = <Shell>
    <Header title="No commute now" />
    {nx
      ? <VStack alignment="leading" spacing={2}>
          <Text font={12} lineLimit={2} minScaleFactor={0.8}>Next: {nx.c.from.name} → {nx.c.to.name}</Text>
          <Text font={12} fontWeight="semibold" foregroundStyle="secondaryLabel">
            {(nx.start.toDateString() === now.toDateString() ? "Today" : DAYS[nx.start.getDay()]) + " " + nx.c.start}
          </Text>
        </VStack>
      : null}
    <Spacer />
  </Shell>
  return { view, next: nx ? nx.start : new Date(now.getTime() + 60 * 60000) }
}

/** Shown when no (valid) config is saved yet — never crash or hang. */
function setupView(reason: "missing" | "invalid") {
  const view = <Shell>
    <HStack spacing={6}>
      <Image systemName="tram.fill" font={14} foregroundStyle="systemGreen" />
      <Text font={14} fontWeight="bold">Commute</Text>
      <Spacer />
      <RefreshButton />
    </HStack>
    <Text font={12} lineLimit={3} minScaleFactor={0.8}>
      {reason === "missing" ? "Open the Commute script to set up your connections." : "Your config has a problem. Open the Commute script to fix it."}
    </Text>
    <Spacer />
  </Shell>
  return { view, next: new Date(Date.now() + 30 * 60000) }
}

async function main() {
  try {
    const now = new Date()
    const loaded = loadConfig()
    let result: { view: VirtualNode, next: Date }
    if (!loaded.ok) {
      console.error("Config: " + loaded.error)
      result = setupView(loaded.reason)
    } else {
      const conn = activeConnection(loaded.config.connections, now)
      result = conn ? await liveView(conn, loaded.config, now) : idleView(loaded.config, now)
    }
    Widget.present(result.view, { reloadPolicy: { policy: "after", date: result.next } })
  } catch (e) {
    // Show the error on the widget instead of hanging
    console.error(e)
    Widget.present(
      <VStack alignment="leading" spacing={4} padding={{ horizontal: 14, vertical: 12 }}>
        <Text font={12} fontWeight="bold" foregroundStyle="systemRed">Widget error</Text>
        <Text font={10} lineLimit={6}>{String(e)}</Text>
        <RefreshButton />
      </VStack>,
      { reloadPolicy: { policy: "after", date: new Date(Date.now() + 5 * 60000) } }
    )
  }
}

main()
