/**
 * voicePrefs.js — remembers, on this device, whether Chat reads replies
 * aloud after a spoken message (ADR-0039).
 *
 * A device preference, not account data, so it lives locally the same way
 * the onboarding flag does (onboardingStore.js): SecureStore on Android,
 * localStorage in the browser. Storage failures never block chat: an
 * unreadable value counts as the default (on).
 */

import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

export const AUTO_READ_KEY = 'ow.chat.autoRead.v1'

/** Read replies aloud after a spoken message unless turned off. */
export const AUTO_READ_DEFAULT = true

const ON = '1'
const OFF = '0'

const store =
  Platform.OS === 'web'
    ? {
        getItemAsync: async (k) => globalThis.localStorage?.getItem(k) ?? null,
        setItemAsync: async (k, v) => globalThis.localStorage?.setItem(k, v),
      }
    : SecureStore

/**
 * Whether replies to spoken messages are read aloud on this device.
 *
 * Returns:
 *   The saved choice, or AUTO_READ_DEFAULT when none is saved or storage
 *   can't be read.
 */
export async function readAutoRead() {
  try {
    const value = await store.getItemAsync(AUTO_READ_KEY)
    if (value === ON) return true
    if (value === OFF) return false
    return AUTO_READ_DEFAULT
  } catch {
    return AUTO_READ_DEFAULT
  }
}

/**
 * Save whether replies to spoken messages are read aloud. Best-effort: a
 * failed write only means the choice is forgotten next launch.
 *
 * Args:
 *   on: true to read replies aloud.
 */
export async function writeAutoRead(on) {
  try {
    await store.setItemAsync(AUTO_READ_KEY, on ? ON : OFF)
  } catch {
    // forgotten next launch; chat works either way
  }
}
