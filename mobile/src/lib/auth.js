/**
 * auth.js — secure bearer-token storage.
 *
 * The backend's native OAuth flow (see backend/app/routes/auth.py) issues a
 * session JWT and deep-links it back to the app rather than setting a
 * cookie, since there's no shared cookie jar between a system-browser OAuth
 * flow and the app. This mirrors frontend/src/lib/native.js's approach for
 * the Capacitor app, using SecureStore instead of Capacitor Preferences.
 */

import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { configureWidget, clearWidget } from './widget'
import { configureTaskNudges, clearTaskNudges } from './taskNudgesConfig'

const TOKEN_KEY = 'ow.session.token'

// SecureStore has no web implementation. The web build is only a dev
// preview (`expo start --web`), so localStorage is an acceptable stand-in
// there; native builds always use SecureStore.
const store =
  Platform.OS === 'web'
    ? {
        getItemAsync: async (k) => globalThis.localStorage?.getItem(k) ?? null,
        setItemAsync: async (k, v) => globalThis.localStorage?.setItem(k, v),
        deleteItemAsync: async (k) => globalThis.localStorage?.removeItem(k),
      }
    : SecureStore

/** Read the stored bearer token. Returns null if never signed in. */
export async function getStoredToken() {
  try {
    return await store.getItemAsync(TOKEN_KEY)
  } catch {
    return null
  }
}

/**
 * Persist the bearer token in secure storage. Also mirrors it into the
 * home-screen widget's own native config store (ADR-0020) and the task
 * nudges' (ADR-0044), whose background refresh calls the backend too. Awaited (not
 * fire-and-forget) so the mirror is done before this function returns --
 * configureWidget()/Widget.configure() still catch their own errors
 * internally, so a widget-config failure here can't reject this call or
 * block sign-in.
 */
export async function setStoredToken(token) {
  await store.setItemAsync(TOKEN_KEY, token)
  await configureWidget(token)
  await configureTaskNudges(token)
}

/**
 * Remove the stored bearer token (logout). Also clears the widget's config
 * -- awaited so logout can't return with the widget still holding a stale
 * token (a fire-and-forget call here previously left a real window where
 * the widget kept fetching/displaying the logged-out user's commitments).
 */
export async function clearStoredToken() {
  try {
    await store.deleteItemAsync(TOKEN_KEY)
  } catch {
    // nothing to clear
  }
  await clearWidget()
  await clearTaskNudges()
}
