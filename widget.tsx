// widget.tsx — the Home Screen and Lock Screen widget
import {
  AccessoryWidgetBackground, Button, Capsule, HStack, Image, Spacer, Text, TimerIntervalLabel,
  VStack, Widget, ZStack,
} from "scripting"
import type { VirtualNode } from "scripting"
import { RefreshIntent } from "./app_intents"
import {
  activeConnection, nextConnection, windowEnd, fetchDepartures,
} from "./commute"
import type { Connection, Departure, CommuteConfig } from "./commute"
import { loadConfig } from "./config"
import { FRESH_MS, GONE_AFTER_MS, MAX_ROWS, readCache, saveCache } from "./refresh"

const ROWS: Record<string, number> = {
  systemSmall: 3, systemMedium: 4, systemLarge: 9, systemExtraLarge: 9,
  accessoryRectangular: 2, accessoryCircular: 1,   // Lock Screen
}
const isLockScreen = () => String(Widget.family).startsWith("accessory")

// Layout in points. Heights are estimates of SF text line heights (about 1.2 × font size), used to
// work out how many rows fit, so the content never overflows and gets cropped at the top and bottom.
const PAD = { top: 14, bottom: 12, side: 14 }
const GAP = 5          // between header, rows and spacer
const HEADER_H = 17    // 14 pt bold title (the update time sits in the header too)
const ROW_H = 18       // 15 pt departure time (tallest thing in a row)

/** Rows that fit this widget on this phone, capped by the size's normal row count. */
function rowsThatFit(): number {
  const max = ROWS[Widget.family] ?? 4
  const h = Widget.displaySize?.height
  if (!h || isLockScreen()) return max   // Lock Screen layouts are fixed
  // children: header, n rows, spacer → n + 1 gaps
  const free = h - PAD.top - PAD.bottom - HEADER_H - GAP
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

/** `stamp`: short status next to the arrow, e.g. "12:03 · DB" or "Offline". */
function Header({ title, turnedAt, stamp, stampColor = "tertiaryLabel" }: {
  title: string, turnedAt?: number, stamp?: string, stampColor?: string,
}) {
  return <HStack spacing={6}>
    <Text font={14} fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>{title}</Text>
    <Spacer />
    {stamp
      ? <Text font={10} fontWeight="medium" monospacedDigit lineLimit={1} foregroundStyle={stampColor as any}>{stamp}</Text>
      : null}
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
      // always fetch the most any size shows: Home and Lock Screen widgets share the saved times
      deps = await fetchDepartures(conn, MAX_ROWS, cfg)
      saveCache(conn, deps)
    } catch (e) {
      offline = true
      console.error(e)
      if (cached) deps = cached.deps
    }
  }
  deps = deps.slice(0, count)

  const view = isLockScreen() ? lockLive(conn, deps, offline, t) : <Shell>
    <Header title={`${conn.from.name} → ${conn.to.name}`} turnedAt={manual ? updated : undefined}
      stamp={offline ? "Offline"
        : (manual ? "✓ " : "") + hhmm(updated) +
          (Widget.family !== "systemSmall" && deps.some(d => d.src === "db") ? " · DB" : "")}
      stampColor={offline ? "systemOrange" : manual ? "systemGreen" : "tertiaryLabel"} />
    {deps.length
      ? deps.map(d => <Row d={d} compact={Widget.family === "systemSmall"} now={t} />)
      : <Text font={12} foregroundStyle="secondaryLabel">
          {offline ? "Can't reach BVG right now" : "No departures found"}
        </Text>}
    <Spacer />
  </Shell>

  // Ask iOS to re-run a minute after the next train leaves, or when the window closes, with a
  // 15-minute fallback. Kept sparse on purpose: each widget gets a daily budget of redraws, and
  // leaving some unused lets iOS redraw the widget when you look at it.
  const candidates = [t + 15 * 60000, windowEnd(conn, now).getTime()]
  // Rows are sorted by arrival, so the next train to leave isn't always the first row.
  // A minute after it leaves, redraw so it drops off.
  const upcoming = deps.filter(d => !d.cancelled && d.actual > t - GONE_AFTER_MS).map(d => d.actual)
  if (upcoming.length) candidates.push(Math.min(...upcoming) + GONE_AFTER_MS)
  const next = new Date(Math.max(t + 60000, Math.min(...candidates)))
  return { view, next }
}

function idleView(cfg: CommuteConfig, now: Date) {
  const nx = nextConnection(cfg.connections, now)
  const when = nx ? (nx.start.toDateString() === now.toDateString() ? "Today" : DAYS[nx.start.getDay()]) + " " + nx.c.start : ""
  const view = isLockScreen() ? lockMessage("No commute now", nx ? `Next: ${when}` : "", nx ? `${nx.c.from.name} → ${nx.c.to.name}` : "") : <Shell>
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

// ---- Lock Screen (accessory) layouts. iOS draws these in one tint, so no colours here. ----

/** Circular: next line and a countdown. Rectangular: route plus the next two departures. */
function lockLive(conn: Connection, deps: Departure[], offline: boolean, t: number): VirtualNode {
  if (Widget.family === "accessoryCircular") {
    const d = deps.find(d => !d.cancelled)
    return <ZStack>
      <AccessoryWidgetBackground />
      {d
        ? <VStack spacing={0}>
            <Text font={11} fontWeight="bold" lineLimit={1} minScaleFactor={0.6}>{d.line}</Text>
            <TimerIntervalLabel from={t} to={Math.max(d.actual, t)} countsDown showsHours={false}
              font={12} fontWeight="semibold" monospacedDigit multilineTextAlignment="center"
              frame={{ width: 44 }} />
          </VStack>
        : <Image systemName={offline ? "wifi.slash" : "tram.fill"} font={18} />}
    </ZStack>
  }
  return <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
    <Text font={13} fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>{conn.from.name} → {conn.to.name}</Text>
    {deps.length
      ? deps.map(d => <HStack spacing={5}>
          <Text font={12} fontWeight="semibold" lineLimit={1} frame={{ width: 30, alignment: "leading" }}>{d.line}</Text>
          <Text font={12} monospacedDigit lineLimit={1} strikethrough={d.cancelled ? "label" : undefined}>
            {hhmm(d.actual) + (d.delay > 0 && !d.cancelled ? ` +${d.delay}` : "") + (d.via.length ? " ⇄" : "")}
          </Text>
          <Spacer />
          {d.cancelled
            ? <Text font={12}>cancelled</Text>
            : <TimerIntervalLabel from={t} to={Math.max(d.actual, t)} countsDown showsHours={false}
                font={12} fontWeight="semibold" monospacedDigit multilineTextAlignment="trailing"
                frame={{ width: 40, alignment: "trailing" }} />}
        </HStack>)
      : <Text font={12}>{offline ? "Offline" : "No departures"}</Text>}
  </VStack>
}

/** Up to three short lines (circular shows an icon only). */
function lockMessage(title: string, line1: string, line2: string): VirtualNode {
  if (Widget.family === "accessoryCircular") return <ZStack>
    <AccessoryWidgetBackground />
    <Image systemName="tram.fill" font={18} />
  </ZStack>
  return <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
    <Text font={13} fontWeight="bold" lineLimit={1}>{title}</Text>
    {line1 ? <Text font={12} lineLimit={1} minScaleFactor={0.8}>{line1}</Text> : null}
    {line2 ? <Text font={12} lineLimit={1} minScaleFactor={0.7}>{line2}</Text> : null}
  </VStack>
}

/** Shown when no (valid) config is saved yet — never crash or hang. */
function setupView(reason: "missing" | "invalid") {
  const view = isLockScreen() ? lockMessage("Commute", reason === "missing" ? "Open the script" : "Config problem", "to set it up") : <Shell>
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
    Widget.present(isLockScreen() ? lockMessage("Commute", "Widget error", String(e)) :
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
