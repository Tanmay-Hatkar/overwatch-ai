/**
 * xiaomi.js — the Xiaomi settings that stop the guard and the timer
 * (ADR-0047). Found on a Redmi K20 with MIUI 12: each is off, or on, by
 * default in the way that breaks something, and an app can neither change
 * nor reliably read them.
 */
import { Platform } from 'react-native'

const BRANDS = /xiaomi|redmi|poco/i

/** True on Xiaomi, Redmi and POCO phones, which share these settings. */
export function isXiaomiPhone() {
  if (Platform.OS !== 'android') return false
  const { Brand, Manufacturer } = Platform.constants ?? {}
  return BRANDS.test(`${Brand} ${Manufacturer}`)
}

/** Accessibility's list of installed services goes by another name on these phones. */
export const accessibilityListName = () =>
  isXiaomiPhone() ? '“Downloaded services”' : '“Downloaded apps” or “Installed apps”'

/**
 * What to set, most important first. `page` is the settings page the native
 * module opens; `path` is how to get there by hand.
 */
export const XIAOMI_SETTINGS = [
  {
    page: 'popups',
    title: 'Allow “Display pop-up windows while running in the background”',
    why: 'Without it the phone blocks the popup.',
    path: 'App info › Other permissions › Display pop-up windows while running in the background › Always allow',
    action: 'Open permissions',
  },
  {
    page: 'autostart',
    title: 'Allow “Background autostart”',
    why: 'Without it, swiping Hyperfocus away stops the guard, and a running timer’s notification stays away until you open Hyperfocus.',
    path: 'Security › Background autostart › Hyperfocus',
    action: 'Open autostart',
  },
  {
    page: 'quick_ball',
    title: 'Turn Quick ball off while you tap Allow',
    why: 'While it is on, “Allow” in Accessibility does nothing. You can turn it back on afterwards.',
    path: 'Settings › Additional settings › Quick ball',
    action: 'Open Quick ball',
  },
  {
    page: 'lock_screen',
    title: 'Show notifications on the lock screen',
    why: 'Without it a running timer is hidden there.',
    path: 'App info › Notifications › Lock screen notifications',
    action: 'Open notifications',
  },
]
