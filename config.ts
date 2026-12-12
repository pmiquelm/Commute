// config.ts — reads/writes the private config on the phone.
// It lives in the App Group documents folder: widgets can read it there, and
// remote script updates (which replace the script folder) never touch it.
// FileManager is a Scripting global (no import needed).
import { parseConfig } from "./commute"
import type { CommuteConfig } from "./commute"

export const CONFIG_FILE = "commute-config.json"

export function configPath(): string {
  return FileManager.appGroupDocumentsDirectory + "/" + CONFIG_FILE
}

export type LoadResult =
  | { ok: true, config: CommuteConfig, text: string }
  | { ok: false, reason: "missing" | "invalid", error: string, text?: string }

export function loadConfig(): LoadResult {
  try {
    const path = configPath()
    if (!FileManager.existsSync(path)) return { ok: false, reason: "missing", error: "No config saved yet" }
    const text = FileManager.readAsStringSync(path)
    try { return { ok: true, config: parseConfig(text), text } }
    catch (e) { return { ok: false, reason: "invalid", error: String((e as Error).message ?? e), text } }
  } catch (e) {
    return { ok: false, reason: "invalid", error: "Can't read config: " + String(e) }
  }
}

/** Validates first; throws on invalid input so nothing broken is ever written. */
export async function saveConfig(text: string): Promise<CommuteConfig> {
  const config = parseConfig(text)
  await FileManager.writeAsString(configPath(), JSON.stringify(config, null, 2))
  return config
}
