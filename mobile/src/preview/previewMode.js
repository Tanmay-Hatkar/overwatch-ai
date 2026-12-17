/**
 * previewMode.js — the web-only, read-only sample-data preview (ADR-0030).
 *
 * The browser build exists so the app can be looked at without an Android
 * build. Google sign-in can't finish in a browser (it deep-links back to
 * hyperfocus://auth), so on web the login screen offers "Explore the
 * preview" instead: the app runs against in-memory sample data and never
 * talks to the backend. Native builds can never enter this mode.
 */

import { Platform } from 'react-native'

let active = false

/**
 * Whether this build may offer the preview at all.
 *
 * Returns:
 *   true only on web; native builds always sign in for real.
 */
export function canUsePreview() {
  return Platform.OS === 'web'
}

/**
 * Whether the preview is running right now.
 *
 * Returns:
 *   true while the app is showing sample data instead of the backend's.
 */
export function isPreviewActive() {
  return active
}

/**
 * Switch the preview on.
 *
 * Raises:
 *   Error when called outside a web build, so a native build can never
 *   end up showing sample data.
 */
export function startPreview() {
  if (!canUsePreview()) throw new Error('The preview is only available on web')
  active = true
}

/** Switch the preview off (back to the login screen). */
export function stopPreview() {
  active = false
}
