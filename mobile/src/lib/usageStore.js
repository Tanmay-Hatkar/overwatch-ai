/**
 * usageStore.js — on-device persistence for the private usage log (ADR-0036).
 *
 * Holds the queue of events waiting to upload, the keys of events that must
 * only ever be logged once (a block starting, a reminder arriving), and the
 * on/off flag. One small JSON file in the app's document directory on the
 * phone (expo-file-system: SecureStore caps values at about 2 KB, too small
 * for an offline queue), localStorage in a browser.
 *
 * Never throws: an unreadable file reads as empty, a failed write is
 * dropped. The usage log must never get in the user's way.
 */
import { Platform } from 'react-native'

export const USAGE_FILE_NAME = 'ow-usage-log.v1.json'
const WEB_KEY = 'ow.usageLog.v1'

/** The empty state: nothing queued, nothing seen, logging off until the server says on. */
export function emptyUsageState() {
  return { queue: [], seen: [], enabled: false }
}

function usageFile() {
  // Required lazily: this module is reachable from api.js, which loads on web too.
  const { File, Paths } = require('expo-file-system')
  return new File(Paths.document, USAGE_FILE_NAME)
}

function readRaw() {
  if (Platform?.OS === 'web') return globalThis.localStorage?.getItem(WEB_KEY) ?? null
  const file = usageFile()
  return file.exists ? file.textSync() : null
}

/**
 * The stored state, or the empty state when missing or unreadable.
 *
 * @returns {{queue: Array<object>, seen: string[], enabled: boolean}}
 */
export function readUsageState() {
  try {
    const raw = readRaw()
    if (!raw) return emptyUsageState()
    const parsed = JSON.parse(raw)
    return {
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      seen: Array.isArray(parsed.seen) ? parsed.seen : [],
      enabled: parsed.enabled === true,
    }
  } catch {
    return emptyUsageState()
  }
}

/**
 * Replace the stored state. Best-effort.
 *
 * @param {{queue: Array<object>, seen: string[], enabled: boolean}} state
 */
export function writeUsageState(state) {
  try {
    const raw = JSON.stringify(state)
    if (Platform?.OS === 'web') {
      globalThis.localStorage?.setItem(WEB_KEY, raw)
      return
    }
    const file = usageFile()
    if (!file.exists) file.create()
    file.write(raw)
  } catch {
    // dropped: the in-memory queue still uploads while the app runs
  }
}
