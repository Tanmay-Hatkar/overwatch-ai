/**
 * alarms.js — alarms the user asked for (ADR-0050): a commitment of kind
 * 'alarm' rings at its time like an alarm clock. The ringing is native
 * (modules/ring-alarm) and set by the task-nudges module from every list of
 * commitments it gets; this file covers what that can't:
 *
 *   setAlarms()        set the alarms a chat reply saved at once, before the
 *                      next list is fetched
 *   alarmProblem()     what on this phone would keep an alarm from ringing
 *                      properly, in words, with the setting that fixes it
 *   openAlarmSetting() open that setting
 *
 * Unlike the ring for an ignored meeting (ringAlarm.js), an alarm has no
 * on/off setting of its own: the user turns off the alarm itself.
 */
import { Platform } from 'react-native'
import RingAlarm from '../../modules/ring-alarm'
import TaskNudges from '../../modules/task-nudges'
import { trackNativeError } from './usageLog'

/** What Android can withhold from an alarm, worst first, and how to say so. */
const PROBLEMS = [
  {
    key: 'notifications',
    text: "Notifications are off for Hyperfocus, so an alarm can't show its Stop and Snooze buttons.",
    action: 'Allow notifications',
  },
  {
    key: 'exact',
    text: "Android isn't letting Hyperfocus ring at an exact time, so an alarm may ring late.",
    action: 'Allow exact alarms',
  },
  {
    key: 'fullScreen',
    text: "An alarm will ring, but Android isn't letting it fill the screen while the phone is locked.",
    action: 'Allow full screen',
  },
]

const NOT_ANDROID = { key: 'platform', text: 'Alarms ring on your Android phone, not here.', action: null }
const NOT_SET = {
  key: 'unset',
  text: "This phone couldn't set the alarm. Open Today while you're online to try again.",
  action: null,
}

/** Whether a commitment is an alarm. */
export function isAlarm(commitment) {
  return commitment?.kind === 'alarm'
}

/**
 * Set alarms on the phone now, from the commitments a chat reply returned.
 *
 * Args:
 *   alarms: commitments of kind 'alarm', as the server returned them.
 *
 * Returns:
 *   true when every one is set (or there is nothing to set on this device).
 */
export async function setAlarms(alarms) {
  if (Platform.OS !== 'android') return true
  try {
    let set = true
    for (const alarm of alarms) set = (await TaskNudges.upsert(JSON.stringify(alarm))) && set
    return set
  } catch (err) {
    trackNativeError('ring_alarm', 'setAlarms', err)
    return false
  }
}

/**
 * What would keep an alarm from ringing properly on this device.
 *
 * Args:
 *   isSet: false when setAlarms couldn't set it.
 *
 * Returns:
 *   { key, text, action } for the worst problem, where action labels the
 *   button that opens its setting (null when there is none), or null when
 *   nothing is known to be wrong.
 */
export async function alarmProblem(isSet = true) {
  if (Platform.OS !== 'android') return NOT_ANDROID
  if (!isSet) return NOT_SET
  try {
    const ready = await RingAlarm.alarmReadiness()
    return PROBLEMS.find(({ key }) => ready[key] === false) ?? null
  } catch (err) {
    trackNativeError('ring_alarm', 'alarmReadiness', err)
    return null
  }
}

/** Open the system setting behind an alarmProblem() key. Best-effort. */
export async function openAlarmSetting(key) {
  try {
    await RingAlarm.openAlarmSetting(key)
  } catch (err) {
    trackNativeError('ring_alarm', 'openAlarmSetting', err)
  }
}
