/**
 * onboardingStore.js — remembers, on this device, that the first-run
 * walkthrough has been seen (ADR-0032).
 *
 * The flag is a device preference, not account data, so it lives locally:
 * SecureStore on Android (already a dependency, no new native module) and
 * localStorage in the browser, where SecureStore has no implementation.
 * Storage failures never block the app: an unreadable flag counts as
 * "not seen", so the worst case is seeing the walkthrough again.
 */

import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

export const ONBOARDING_SEEN_KEY = 'ow.onboarding.seen.v1'

const SEEN_VALUE = '1'

const store =
  Platform.OS === 'web'
    ? {
        getItemAsync: async (k) => globalThis.localStorage?.getItem(k) ?? null,
        setItemAsync: async (k, v) => globalThis.localStorage?.setItem(k, v),
      }
    : SecureStore

/**
 * Whether this device has already finished or skipped the walkthrough.
 *
 * Returns:
 *   true once markOnboardingSeen() has run here; false otherwise,
 *   including when storage can't be read.
 */
export async function hasSeenOnboarding() {
  try {
    return (await store.getItemAsync(ONBOARDING_SEEN_KEY)) === SEEN_VALUE
  } catch {
    return false
  }
}

/**
 * Remember that the walkthrough was finished or skipped on this device.
 * Best-effort: a write failure is swallowed, since the app works either way.
 */
export async function markOnboardingSeen() {
  try {
    await store.setItemAsync(ONBOARDING_SEEN_KEY, SEEN_VALUE)
  } catch {
    // the walkthrough may show again next time; nothing else depends on it
  }
}
