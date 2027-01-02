/**
 * deviceStore.js — small values kept on this device, not on the account:
 * SecureStore on Android (already a dependency, no new native module) and
 * localStorage in the browser, where SecureStore has no implementation.
 * Storage failures never block the app: reading gives null, writing is
 * dropped.
 */
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

const store =
  Platform.OS === 'web'
    ? {
        getItemAsync: async (k) => globalThis.localStorage?.getItem(k) ?? null,
        setItemAsync: async (k, v) => globalThis.localStorage?.setItem(k, v),
      }
    : SecureStore

/** The value saved under `key`, or null when there is none or it can't be read. */
export async function readDevice(key) {
  try {
    return await store.getItemAsync(key)
  } catch {
    return null
  }
}

/** Save `value` (a string) under `key`. Best-effort. */
export async function writeDevice(key, value) {
  try {
    await store.setItemAsync(key, value)
  } catch {
    // nothing depends on it: the value is asked for, or shown, again next time
  }
}
