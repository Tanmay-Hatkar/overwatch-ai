/**
 * apiBase.js — where the backend lives.
 *
 * Shared by api.js and the usage log (usageLog.js), which talks to the
 * backend with its own fetch so its uploads never re-enter api.js's error
 * reporting.
 */
import Constants from 'expo-constants'

// EXPO_PUBLIC_API_BASE_URL (inlined by Expo at bundle time) overrides the
// app.json value, e.g. to point a dev build or web preview at a local backend.
const API_BASE =
  process.env.EXPO_PUBLIC_API_BASE_URL ?? Constants.expoConfig?.extra?.apiBaseUrl ?? ''

/** The backend's base URL ('' when unconfigured). */
export function apiBase() {
  return API_BASE
}
