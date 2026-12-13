# Commute widget for Scripting (BVG / VBB)

An iOS home-screen widget for the [Scripting](https://scriptingapp.github.io) app that shows the
next public-transport connections for your commute in Berlin/Brandenburg, using the free
[BVG REST API](https://v6.bvg.transport.rest).

- Shows the route for whichever **time window** is active right now (e.g. Mon–Fri 08:00–09:00 home → work).
- All routes, including ones with changes. A route with more changes is only shown if it is
  meaningfully faster (configurable penalty per change).
- Sorted by arrival time, with delay, platform, the lines you change to, and a **live countdown**
  that ticks on the Home Screen.
- Refresh button on the widget (the arrow turns and the update time in the header goes green once new times arrive), smart reloads (when the first train leaves / the window closes),
  and an offline fallback showing the last saved times.
- Outside your windows it shows the next upcoming connection.
- **Lock Screen widgets** too: rectangular (route + next two departures with countdowns) and
  circular (next line + countdown).

## Install

1. In Scripting, create a new script (any name).
2. Open its settings → **Remote source** and paste:
   `https://github.com/pmiquelm/Commute`
3. Pull/update. Turn on auto-update if you like — your config is stored separately and survives updates.

## Set up

Run the script (▶︎). A setup screen opens:

1. **Add connection** — search and pick the From and To stations, choose the days and the time
   window, tap **Done**. Tap a connection to edit it, swipe left to delete it.
2. Optionally enter a **DB key** (see below) and tap **Check DB key**.
3. Tap **Save**. (Prefer JSON? Use **Advanced → Edit as JSON**; the format is below.)
4. **Preview widget** to check, then add a *Scripting* widget to your Home Screen and pick this script.
   For the Lock Screen: long-press the Lock Screen → Customize → Lock Screen → tap the widget area →
   *Scripting* → rectangular or circular, then tap it and pick this script.

### Config format

```json
{
  "changePenaltyMin": 3,
  "connections": [
    { "days": [1,2,3,4,5], "start": "08:00", "end": "09:00",
      "from": { "id": "900100003", "name": "Alexanderplatz" },
      "to":   { "id": "900023201", "name": "Zoologischer Garten" } },
    { "days": [1,2,3,4,5], "start": "17:00", "end": "18:30",
      "from": { "id": "900023201", "name": "Zoologischer Garten" },
      "to":   { "id": "900100003", "name": "Alexanderplatz" } }
  ]
}
```

(The stations above are just an example.)

| Field | Meaning |
| --- | --- |
| `days` | Days the window applies: `0` = Sunday … `6` = Saturday |
| `start`, `end` | `"HH:MM"`, 24 h, same day; `end` is exclusive |
| `from`, `to` | Station `id` (string) and the `name` shown on the widget |
| `changePenaltyMin` | Optional, default `3`: minutes each extra change must save to be worth showing |
| `db` | Optional: `{ "clientId": "…", "apiKey": "…" }` from the DB API Marketplace (see below) |

The first window that matches the current time wins.

### Optional: DB times for S-Bahn and regional trains

BVG plans the routes. If you add a DB key, S-Bahn and regional legs get their departure, delay,
platform and arrival from Deutsche Bahn's own system (the one behind the platform screens) instead.

1. Register at the [DB API Marketplace](https://developers.deutschebahn.com/db-api-marketplace/apis/),
   create an application and subscribe it to **OpenBoards** (free plan).
2. Enter the client ID and API key under **DB times** in the setup screen, tap **Check DB key**, then **Save**.

The Home Screen widget shows "· DB" next to the update time when DB times are in use. If DB fails, the widget uses BVG's times; if BVG
fails, it shows direct S-Bahn/regional trains from DB alone; if both fail, the last saved times.
The key stays in your config file on the phone.

### Finding station IDs

Use the search in the setup screen, or open
`https://v6.bvg.transport.rest/locations?query=Alexanderplatz&results=5&poi=false&addresses=false`
in a browser and copy the `id` of the stop you want (Berlin stops look like `9001xxxxx`).

## Privacy

Your connections are **never in this repository**. The setup screen saves them to
`commute-config.json` in Scripting's App Group documents folder on your phone (readable by the
widget, untouched by remote updates). The only network requests go to `v6.bvg.transport.rest`
to fetch journeys for your stations, and, if you add a DB key, to `apis.deutschebahn.com`.

## Files

| File | Purpose |
| --- | --- |
| `index.tsx` | Setup screen: connection editor, DB key, JSON (runs when you tap ▶︎) |
| `widget.tsx` | The widget (Home Screen and Lock Screen sizes) |
| `commute.ts` | Config validation, schedule logic, BVG API, combining BVG and DB (no UI) |
| `db.ts` | DB OpenBoards API (departure and arrival boards) |
| `config.ts` | Reads/writes the private config file |
| `refresh.ts` | Last fetched departures, shared by widget and refresh button |
| `app_intents.tsx` | Refresh button intent |

## Credits

Data: [v6.bvg.transport.rest](https://v6.bvg.transport.rest) by Jannis R (unofficial, no API key,
please be gentle). MIT licensed.
