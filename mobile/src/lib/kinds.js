/**
 * kinds.js — what sort of item a commitment is (ADR-0041): todo, meeting,
 * event, reminder, alarm (ADR-0050), focus, routine or follow-up (ADR-0049). The server sets a kind on every
 * commitment (chat and the planner pick one from what the user said); the
 * app shows it as a small icon and label and lets the edit sheet change it.
 *
 *   KINDS        the kinds in picker order, with label and icon
 *   kindMeta()   { value, label, icon } for a kind (todo when unknown)
 *   kindNoun()   'a meeting', 'an event' — for receipts
 */

export const KINDS = [
  { value: 'todo', label: 'Todo', icon: 'list-outline', noun: 'a todo' },
  { value: 'meeting', label: 'Meeting', icon: 'people-outline', noun: 'a meeting' },
  { value: 'event', label: 'Event', icon: 'calendar-outline', noun: 'an event' },
  { value: 'reminder', label: 'Reminder', icon: 'notifications-outline', noun: 'a reminder' },
  { value: 'alarm', label: 'Alarm', icon: 'alarm-outline', noun: 'an alarm' },
  { value: 'focus', label: 'Focus', icon: 'flash-outline', noun: 'a focus block' },
  { value: 'routine', label: 'Routine', icon: 'leaf-outline', noun: 'a routine' },
  { value: 'follow_up', label: 'Follow-up', icon: 'return-up-forward-outline', noun: 'a follow-up' },
]

const BY_VALUE = Object.fromEntries(KINDS.map((k) => [k.value, k]))

/**
 * Label and icon for a kind.
 *
 * Args:
 *   kind: a commitment's kind ('meeting', ...), or anything else.
 *
 * Returns:
 *   { value, label, icon, noun }; the todo entry for a missing or unknown kind.
 */
export function kindMeta(kind) {
  return BY_VALUE[kind] ?? BY_VALUE.todo
}

/**
 * How a receipt names a kind: 'a meeting', 'an event', 'a focus block'.
 */
export function kindNoun(kind) {
  return kindMeta(kind).noun
}

/**
 * What picking a kind in the edit sheet does to its guard toggle: a focus
 * block is guarded; a meeting, event, reminder, alarm or follow-up never is; a todo or
 * routine keeps whatever was chosen.
 *
 * Returns:
 *   true / false to set the toggle to, or null to leave it.
 */
export function guardForKind(kind) {
  if (kind === 'focus') return true
  if (['meeting', 'event', 'reminder', 'alarm', 'follow_up'].includes(kind)) return false
  return null
}

/** Whether a commitment is an alarm. */
export function isAlarm(commitment) {
  return commitment?.kind === 'alarm'
}

/** Whether an alarm's time has gone: it rang and is over, so there is nothing to move or ask about. */
export function hasRung(commitment, now) {
  return isAlarm(commitment) && new Date(commitment.due_at) <= now
}
