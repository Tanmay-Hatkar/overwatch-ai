/**
 * planLog.js — the usage-log entries (ADR-0036) for changes the user makes to
 * a plan by hand, from Today or Upcoming. Field names and timing only, never
 * the plan's text.
 *
 *   logToggle()  marked done, or reopened
 *   logDelete()  deleted
 *   logEdit()    saved from the edit sheet, or moved to another day or time
 */
import { track } from './usageLog'
import { changedFields, isTimedBlock, minutesMoved, planProps } from './usageEvents'

/** A todo or block marked done (or reopened) on `screen` ('today' | 'upcoming'). */
export function logToggle(commitment, newStatus, screen) {
  if (newStatus === 'done' && isTimedBlock(commitment)) {
    track('block_completed', { block_id: commitment.id, source: screen })
    return
  }
  track('plan_changed', { commitment_id: commitment.id, source: 'manual', fields: 'status', status: newStatus })
}

/** A deleted plan; a block deleted before it ended counts as skipped. */
export function logDelete(commitment, now) {
  track('plan_deleted', { ...planProps(commitment), source: 'manual' })
  const end = isTimedBlock(commitment)
    ? Date.parse(commitment.due_at) + commitment.duration_minutes * 60_000
    : null
  if (end && end > now.getTime()) track('block_skipped', { block_id: commitment.id, reason: 'deleted' })
}

/** An edit-sheet save or a move, by field name (never values), plus block moves. */
export function logEdit(before, fields, source) {
  const changed = changedFields(before, fields)
  if (!changed.length) return
  track('plan_changed', { commitment_id: before.id, source, fields: changed.join(',') })
  if (!isTimedBlock(before) && !isTimedBlock({ ...before, ...fields })) return
  if (changed.includes('due_at')) {
    track('block_moved', { block_id: before.id, minutes: minutesMoved(before, fields), source })
  }
  const other = changed.filter((f) => f !== 'due_at')
  if (other.length) track('block_edited', { block_id: before.id, fields: other.join(','), source })
}
