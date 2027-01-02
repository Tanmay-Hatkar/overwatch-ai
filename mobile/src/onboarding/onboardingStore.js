/**
 * onboardingStore.js — remembers, on this device, that the first-run
 * walkthrough has been seen (ADR-0032). The flag is a device preference, not
 * account data. An unreadable flag counts as "not seen", so the worst case is
 * seeing the walkthrough again.
 */
import { readDevice, writeDevice } from '../lib/deviceStore'

/** Bumped when the walkthrough is about a different app, so everyone sees the new one once (v2: ADR-0054). */
export const ONBOARDING_SEEN_KEY = 'ow.onboarding.seen.v2'

const SEEN_VALUE = '1'

/**
 * Whether this device has already finished or skipped the walkthrough.
 *
 * Returns:
 *   true once markOnboardingSeen() has run here; false otherwise,
 *   including when storage can't be read.
 */
export async function hasSeenOnboarding() {
  return (await readDevice(ONBOARDING_SEEN_KEY)) === SEEN_VALUE
}

/** Remember that the walkthrough was finished or skipped on this device. Best-effort. */
export async function markOnboardingSeen() {
  await writeDevice(ONBOARDING_SEEN_KEY, SEEN_VALUE)
}
