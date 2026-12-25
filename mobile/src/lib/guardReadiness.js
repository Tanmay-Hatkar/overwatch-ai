/**
 * guardReadiness.js — pure helpers for "is the distraction guard actually
 * able to nudge?" (ADR-0034). If any part is missing the guard is silent,
 * so the Today card names what is missing.
 */

/**
 * The seven apps offered as a one-tap starting list. TikTok ships under two
 * package names, depending on the region.
 */
export const DEFAULT_DISTRACTION_APPS = [
  { packageName: 'com.instagram.android', label: 'Instagram' },
  { packageName: 'com.google.android.youtube', label: 'YouTube' },
  { packageName: 'com.zhiliaoapp.musically', label: 'TikTok' },
  { packageName: 'com.ss.android.ugc.trill', label: 'TikTok' },
  { packageName: 'com.reddit.frontpage', label: 'Reddit' },
  { packageName: 'com.twitter.android', label: 'X' },
  { packageName: 'com.facebook.katana', label: 'Facebook' },
  { packageName: 'com.snapchat.android', label: 'Snapchat' },
]

/** The seven names, once each, for display. */
export const DEFAULT_APP_NAMES = [...new Set(DEFAULT_DISTRACTION_APPS.map((a) => a.label))]

/** How long the "Test the guard" block runs. */
export const TEST_BLOCK_MS = 3 * 60_000

/** Id prefix of the throwaway test block (also in UsageEvents.kt); its answers never leave the phone. */
export const TEST_BLOCK_ID_PREFIX = 'guard-test-'

/** Blockers, in the order the user has to clear them. */
export const BLOCKER = {
  CONSENT: 'consent',
  APPS: 'apps',
  SERVICE: 'service',
}

/**
 * Everything stopping the nudge, in the order to clear it.
 *
 * @param {{consent: boolean, appCount: number|null, serviceOn: boolean}} state
 *   appCount is null when the saved list couldn't be loaded; that is not
 *   reported as an empty list
 * @returns {string[]} BLOCKER values; empty when nothing known is missing
 */
export function blockers({ consent, appCount, serviceOn }) {
  return [
    !consent && BLOCKER.CONSENT,
    appCount === 0 && BLOCKER.APPS,
    !serviceOn && BLOCKER.SERVICE,
  ].filter(Boolean)
}

/**
 * Which default apps to add: those installed (when the installed list is
 * known), else all of them; never ones already chosen.
 *
 * @param {Array<{packageName: string}>} installed launchable apps ([] if unknown)
 * @param {Set<string>|string[]} chosen packages already on the list
 * @returns {string[]} package names to add
 */
export function defaultsToAdd(installed, chosen) {
  const have = new Set(chosen)
  const present = new Set(installed.map((a) => a.packageName))
  const pool = DEFAULT_DISTRACTION_APPS.map((a) => a.packageName)
  const wanted = present.size ? pool.filter((p) => present.has(p)) : pool
  return wanted.filter((p) => !have.has(p))
}

/**
 * A native-plan block that is guarded until TEST_BLOCK_MS after `now`.
 * It starts at epoch 0 because the guard picks the running block with the
 * earliest start: the test must win over a real focus block, or that
 * block's quiet window could hide the popup and its answer would count.
 *
 * @param {number} now epoch ms
 * @returns {{id: string, text: string, reminderPhrase: string, startMillis: number, endMillis: number}}
 */
export function testBlock(now) {
  return {
    id: `${TEST_BLOCK_ID_PREFIX}${now}`,
    text: 'Guard test',
    reminderPhrase: 'This is a test: the guard works.',
    startMillis: 0,
    endMillis: now + TEST_BLOCK_MS,
  }
}

/** True for the throwaway test block's id. */
export function isTestBlockId(id) {
  return typeof id === 'string' && id.startsWith(TEST_BLOCK_ID_PREFIX)
}
