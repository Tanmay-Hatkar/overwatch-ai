/**
 * chatReceipts.js — what a chat reply changed, as a small "receipt" under
 * the reply (ADR-0033, Stitch "receipts" chat): an added or updated todo,
 * a new weekly goal, or progress logged on one.
 *
 * Undo is offered only where the app can take the change back exactly:
 * deleting a todo chat just added, or removing the goal log chat just
 * wrote. An update to a todo can't be reversed (the old values aren't
 * returned), and a new weekly goal may have re-targeted an existing goal,
 * so neither gets an Undo.
 */
import { clockTime, isSameDay } from './today'

/**
 * The receipt for a chat result, or null when nothing changed.
 *
 * Args:
 *   result: the POST /chat response ({ intent, commitment, goal, ... }).
 *   now: the current time, for "today" vs a weekday in the time line.
 *
 * Returns:
 *   { kind, icon, title, detail, undo, progress } or null, where `undo` is
 *   { type: 'commitment' | 'goalLog', id } or null, and `progress` (for
 *   goals) is 0..1 with `done`/`target` for the ring.
 */
export function receiptFor(result, now = new Date()) {
  const { intent, commitment, goal } = result ?? {}
  if (intent === 'add_commitment' && commitment) {
    return {
      kind: 'added',
      icon: commitment.focus ? 'shield' : 'checkmark-circle',
      title: `Added: ${commitment.text}`,
      detail: commitmentDetail(commitment, now),
      undo: commitment.id ? { type: 'commitment', id: commitment.id } : null,
    }
  }
  if (intent === 'modify_commitment' && commitment) {
    return {
      kind: 'updated',
      icon: 'create',
      title: `Updated: ${commitment.text}`,
      detail: commitmentDetail(commitment, now),
      undo: null,
    }
  }
  if (intent === 'add_goal' && goal) {
    return {
      kind: 'goal',
      icon: 'flag',
      title: `Weekly goal: ${goal.text}`,
      detail: `${goal.target_count} a week`,
      undo: null,
    }
  }
  if (intent === 'log_goal' && goal) {
    return {
      kind: 'goalLog',
      icon: 'flag',
      title: goal.text,
      detail: `${goal.done_this_week} of ${goal.target_count} this week`,
      undo: goal.id ? { type: 'goalLog', id: goal.id } : null,
      progress: goal.target_count ? Math.min(1, goal.done_this_week / goal.target_count) : 0,
    }
  }
  return null
}

/**
 * "7:00 – 8:30 PM · Guarded", "Wed 3:00 PM", or null for an untimed todo.
 */
export function commitmentDetail(commitment, now = new Date()) {
  if (!commitment.due_at) return null
  const start = new Date(commitment.due_at)
  const day = isSameDay(start, now) ? '' : `${start.toLocaleDateString([], { weekday: 'short' })} `
  let when = `${day}${clockTime(start)}`
  if (commitment.duration_minutes > 0) {
    when += ` – ${clockTime(new Date(start.getTime() + commitment.duration_minutes * 60000))}`
  }
  return commitment.focus ? `${when} · Guarded` : when
}
