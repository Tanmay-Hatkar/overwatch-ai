/**
 * phoneSettings.js — the Android settings that decide whether the popup, the
 * guard and the timer work (ADR-0048). The general steps fit every Android
 * phone. Some makers add settings of their own; MAKER_SETTINGS holds the
 * names and extra steps for those, and a phone that isn't in it still gets
 * all the general steps.
 *
 * `page` is the settings page the native module opens (PhoneSettings.kt);
 * `path` is how to get there by hand.
 */
import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'

/** Accessibility's list of installed services goes by different names. */
const ACCESSIBILITY_LIST = '“Downloaded apps” or “Installed apps”'

const POPUPS = {
  page: 'popups',
  title: 'Let Hyperfocus open its popup over other apps',
  why: 'In App info, look for a permission about pop-ups or opening from the background. Not every phone has one.',
  path: 'App info › Permissions',
  action: 'Open App info',
}

const BATTERY = {
  page: 'battery',
  title: 'Let Hyperfocus run in the background without battery limits',
  why: 'Some phones stop apps in the background to save power. In App info, open Battery and choose the option without limits. Many phones call it “Unrestricted”, but the name varies.',
  path: 'App info › Battery',
  action: 'Open App info for battery',
}

const NOTIFICATIONS = {
  page: 'notifications',
  title: 'Allow Hyperfocus notifications with sound and on the lock screen',
  why: 'Some phones switch these off for new apps. Reminders are then silent, or a running timer is hidden on the lock screen.',
  path: 'App info › Notifications',
  action: 'Open notifications',
}

/**
 * Settings that only some makers have, or call something else. Only add names
 * and paths seen on a real phone or in the maker's own documentation, and say
 * which in `source`.
 */
const MAKER_SETTINGS = [
  {
    maker: /xiaomi|redmi|poco/i,
    source: 'seen on a Redmi K20, Android 10, MIUI 12, December 2026',
    accessibilityList: '“Downloaded services”',
    popups: {
      calledHere: 'Display pop-up windows while running in the background',
      why: 'Without it the phone blocks the popup.',
      path: 'App info › Other permissions › Display pop-up windows while running in the background › Always allow',
      action: 'Open permissions',
    },
    notifications: { path: 'App info › Notifications › Lock screen notifications and Allow sound' },
    background: {
      page: 'autostart',
      title: 'Let Hyperfocus start in the background',
      calledHere: 'Background autostart',
      why: 'Without it, swiping Hyperfocus away stops the guard and hides a running timer.',
      path: 'Security › Background autostart › Hyperfocus',
      action: 'Open autostart',
    },
    turningOn: {
      page: 'quick_ball',
      title: 'Turn off the floating button while you tap Allow',
      calledHere: 'Quick ball',
      why: 'While it is on, “Allow” in Accessibility does nothing. You can turn it back on afterwards.',
      path: 'Settings › Additional settings › Quick ball',
      action: 'Open its settings',
    },
  },
]

/** What this phone's maker adds or renames; empty for a phone that isn't listed. */
function makerSettings() {
  if (Platform.OS !== 'android') return {}
  const { Brand, Manufacturer } = Platform.constants ?? {}
  return MAKER_SETTINGS.find(({ maker }) => maker.test(`${Brand} ${Manufacturer}`)) ?? {}
}

/** What Accessibility calls the list the guard is in. */
export const accessibilityListName = () => makerSettings().accessibilityList ?? ACCESSIBILITY_LIST

/** What the user calls each kind of notification the native module reports on. */
const NOTIFICATION_KINDS = { reminders: 'reminders', lastCall: 'the must-do last call', timer: 'the timer' }

/** "reminders and the timer are silent", or null when the state applies to none. */
function limitClause(kinds, state) {
  if (!kinds?.length) return null
  const names = kinds.map((kind) => NOTIFICATION_KINDS[kind])
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  const verb = names.length > 1 || kinds[0] === 'reminders' ? 'are' : 'is'
  return `${list} ${verb} ${state}`
}

/**
 * Which notifications Android itself says are off, silent or hidden. A maker's
 * own switches may not show up there, so null doesn't mean all is well.
 *
 * @returns {string|null}
 */
function notificationProblem() {
  let limits = {}
  try {
    limits = requireOptionalNativeModule('TaskNudges')?.notificationLimits?.() ?? {}
  } catch {
    return null
  }
  const clauses = [
    limitClause(limits.off, 'switched off'),
    limitClause(limits.silent, 'silent'),
    limitClause(limits.hiddenOnLockScreen, 'hidden on the lock screen'),
  ].filter(Boolean)
  return clauses.length ? `Android says that right now ${clauses.join('; ')}.` : null
}

/**
 * The settings that help with each problem Hyperfocus can detect, in the
 * order to do them. Each is {page, title, calledHere?, why, path, action};
 * calledHere is the setting's name on this phone, when known.
 */
export const phoneSettings = {
  /** The phone kept the popup from appearing. */
  popupBlocked: () => [{ ...POPUPS, ...makerSettings().popups }],
  /** The phone stopped the guard's service. */
  guardStopped: () => [BATTERY, makerSettings().background].filter(Boolean),
  /** Android won't let the user switch the guard on. */
  turningOn: () => [makerSettings().turningOn].filter(Boolean),
  /** Worth allowing once the phone has shown it holds the app back. */
  remindersAndTimer: () => [
    { ...NOTIFICATIONS, ...makerSettings().notifications, why: notificationProblem() ?? NOTIFICATIONS.why },
  ],
}
