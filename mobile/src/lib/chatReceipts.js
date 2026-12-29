/**
 * chatReceipts.js — what a chat reply changed, as a small "receipt" under
 * the reply (ADR-0033, Stitch "receipts" chat): an added or updated todo,
 * a new weekly goal, progress logged on one, or a day plan locked in
 * (ADR-0040). An added or updated item's receipt names and shows its kind
 * (ADR-0041): "Added a meeting: Sync with Sam". A commitment chat finished,
 * dropped or deleted (ADR-0043) gets one too: "Done: Finish the report".
 *
 * Undo is offered only where the app can take the change back exactly:
 * deleting a todo chat just added (by its id), and for a locked-in day plan,
 * deleting the blocks it created and clearing the time it gave existing
 * todos (which had none before, so clearing due_at puts them back), and for
 * a commitment chat marked done or dropped, reopening it at the time it had
 * (a recurring one marked done rolled forward, so its old time is put back
 * too, or for a day task its old day and count, ADR-0049). A chat delete is
 * permanent, so it has no Undo. An update to a todo can't be
 * reversed (the old values aren't returned), a new weekly goal may have
 * re-targeted an existing goal, and undoing a goal log removes the week's
 * latest log for that goal, which may not be the one chat wrote, so none of
 * those gets an Undo.
 */
import { clockTime, isSameDay } from './today'
import { isAlarm } from './alarms'
import { kindMeta, kindNoun } from './kinds'
import { dayStart, localDay, movesOnWhenDone, repeatLabel } from './dayTasks'

/**
 * One-tap "When?" / "How long?" for a task chat just added (ADR-0044), so
 * every task has a when and, if the user wants, a length for its timer.
 * Asked when it has no time, or its time has already passed (a date-only
 * "today" is saved at 9 AM), and how long when no length is known.
 * Recurring routines keep their own rhythm and aren't asked, nor is a day
 * task (due_on, e.g. a follow-up, ADR-0049): it has its day and needs no time.
 * An alarm (ADR-0050) always has a time and no length.
 *
 * Args:
 *   commitment: the added commitment.
 *   now: the current time.
 *
 * Returns:
 *   { id, needsWhen, needsLength }, or null when there's nothing to ask.
 */
export function quickPlanFor(commitment, now = new Date()) {
  if (isAlarm(commitment)) return null
  if (!commitment?.id || commitment.status === 'done' || commitment.due_on) return null
  if (commitment.recurrence && commitment.recurrence !== 'none') return null
  const needsWhen = !commitment.due_at || new Date(commitment.due_at) <= now
  const needsLength = !(commitment.duration_minutes > 0)
  if (!needsWhen && !needsLength) return null
  return { id: commitment.id, needsWhen, needsLength }
}

/**
 * The receipt for a chat result, or null when nothing changed.
 *
 * Args:
 *   result: the POST /chat response ({ intent, commitment, goal, ... }).
 *   now: the current time, for "today" vs a weekday in the time line.
 *
 * Returns:
 *   { kind, icon, title, detail, undo, progress, quickPlan } or null, where `undo` is
 *   { id } of the todo to delete, { ids, unschedule } for a day plan (todos
 *   to delete, todos to clear the time of), { reopen } for closed todos
 *   ([{ id, due_at }], plus due_on, times_done and last_done_on for one that
 *   has a day or repeats, to set open again as it was), or null, and `progress` (for
 *   goals) is 0..1 with `done`/`target` for the ring, and `quickPlan` (an
 *   added todo) is quickPlanFor()'s ask, or null.
 */
export function receiptFor(result, now = new Date()) {
  const { intent, commitment, goal, locked_in: lockedIn } = result ?? {}
  if (intent === 'confirm_plan' && lockedIn) return planReceipt(lockedIn, now)
  if (intent === 'close_commitment') return closeReceipt(result.closed, result.close_action, now)
  if (intent === 'add_commitment' && commitment) {
    return {
      kind: 'added',
      icon: commitment.focus ? 'shield' : kindMeta(commitment.kind).icon,
      title: `Added ${kindNoun(commitment.kind)}: ${commitment.text}`,
      detail: commitmentDetail(commitment, now),
      undo: commitment.id ? { id: commitment.id } : null,
      quickPlan: quickPlanFor(commitment, now),
    }
  }
  if (intent === 'modify_commitment' && commitment) {
    return {
      kind: 'updated',
      icon: kindMeta(commitment.kind).icon,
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
      undo: null,
      progress: goal.target_count ? Math.min(1, goal.done_this_week / goal.target_count) : 0,
    }
  }
  return null
}

const TASK_RECEIPT_KINDS = ['added', 'updated', 'closed', 'planned']

/**
 * Whether a receipt records a change to the user's tasks, not only a goal.
 *
 * Args: receipt — receiptFor's result, or null.
 * Returns: true when a task was added, changed, closed or planned.
 */
export function changedTasks(receipt) {
  return TASK_RECEIPT_KINDS.includes(receipt?.kind)
}

/**
 * The receipt for a locked-in day plan: how many blocks, the day's span,
 * and an Undo that takes all of them back. Null when nothing was saved.
 */
export function planReceipt(lockedIn, now = new Date()) {
  const created = lockedIn?.created ?? []
  const scheduled = lockedIn?.scheduled ?? []
  const saved = [...created, ...scheduled].filter((c) => c?.due_at)
  if (!saved.length) return null
  saved.sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at))
  const first = saved[0]
  const last = saved[saved.length - 1]
  const end = new Date(Date.parse(last.due_at) + (last.duration_minutes || 0) * 60000)
  const day = isSameDay(new Date(first.due_at), now) ? '' : `${new Date(first.due_at).toLocaleDateString([], { weekday: 'short' })} `
  return {
    kind: 'planned',
    icon: 'calendar',
    title: `Locked in: ${saved.length} block${saved.length === 1 ? '' : 's'}`,
    detail: `${day}${clockTime(new Date(first.due_at))} – ${clockTime(end)}`,
    undo: { ids: created.map((c) => c.id), unschedule: scheduled.map((c) => c.id) },
  }
}

// How a close receipt reads for each close_action (ADR-0043).
const CLOSE_LABELS = {
  done: { verb: 'Done', icon: 'checkmark-circle-outline' },
  abandoned: { verb: 'Dropped', icon: 'close-circle-outline' },
  deleted: { verb: 'Deleted', icon: 'trash-outline' },
}

/**
 * The receipt for commitments chat finished, dropped or deleted: their
 * names, the time of a single one, and an Undo that reopens done or dropped
 * ones at the time they had. A delete has no Undo. Null when nothing closed.
 *
 * Args:
 *   closed: the commitments as they were just before closing.
 *   action: 'done' | 'abandoned' | 'deleted'.
 *   now: the current time, for the time line.
 */
export function closeReceipt(closed, action, now = new Date()) {
  const label = CLOSE_LABELS[action]
  if (!closed?.length || !label) return null
  return {
    kind: 'closed',
    icon: label.icon,
    title: `${label.verb}: ${closed.map((c) => c.text).join(', ')}`,
    detail: closed.length === 1 ? commitmentDetail(closed[0], now) : null,
    undo: action === 'deleted' ? null : { reopen: closed.map(reopenEntry) },
  }
}

function reopenEntry(c) {
  const entry = { id: c.id, due_at: c.due_at ?? null }
  if (!movesOnWhenDone(c)) return entry
  return { ...entry, due_on: c.due_on, times_done: c.times_done, last_done_on: c.last_done_on }
}

/**
 * Carry this session's receipts (and their Undo state), and day plans (and
 * whether they were locked in), onto a freshly loaded history, whose server
 * turns have neither. Every local
 * assistant turn is matched to a server assistant turn with the same
 * content, newest first, so a reply repeated earlier in the history (or
 * a turn the server added since) can't take another reply's receipt.
 * Matched turns keep their local id, so an Undo in flight still lands.
 *
 * Args:
 *   serverTurns: the reloaded turns, oldest first.
 *   localTurns: the turns shown before the reload, oldest first.
 *
 * Returns:
 *   serverTurns, with matched assistant turns given the local id,
 *   receipt, follow-up questions, alarm notice and plan.
 */
export function mergeReceipts(serverTurns, localTurns) {
  const merged = [...serverTurns]
  let cursor = merged.length
  for (let l = localTurns.length - 1; l >= 0; l -= 1) {
    const local = localTurns[l]
    if (local.role !== 'assistant') continue
    let at = cursor - 1
    while (at >= 0 && !(merged[at].role === 'assistant' && merged[at].content === local.content)) at -= 1
    if (at === -1) continue
    merged[at] = {
      ...merged[at],
      id: local.id,
      ...(local.receipt ? { receipt: local.receipt } : {}),
      ...(local.followUps ? { followUps: local.followUps } : {}),
      ...(local.alarm ? { alarm: local.alarm } : {}),
      ...(local.plan ? { plan: local.plan, planState: local.planState } : {}),
    }
    cursor = at
  }
  return merged
}

/**
 * "7:00 – 8:30 PM · Guarded", "Wed 3:00 PM", "Fri, Jan 1 · every 4 days" for
 * a day task, or null for an untimed todo.
 */
export function commitmentDetail(commitment, now = new Date()) {
  const every = commitment.repeat_every_days ? repeatLabel(commitment) : null
  const when = commitment.due_on ? dayDetail(commitment.due_on, now) : timeDetail(commitment, now)
  return [when, every].filter(Boolean).join(' · ') || null
}

function dayDetail(dueOn, now) {
  if (dueOn === localDay(now)) return 'Today'
  return dayStart(dueOn).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

function timeDetail(commitment, now) {
  if (!commitment.due_at) return null
  const start = new Date(commitment.due_at)
  const day = isSameDay(start, now) ? '' : `${start.toLocaleDateString([], { weekday: 'short' })} `
  let when = `${day}${clockTime(start)}`
  if (commitment.duration_minutes > 0) {
    when += ` – ${clockTime(new Date(start.getTime() + commitment.duration_minutes * 60000))}`
  }
  return commitment.focus ? `${when} · Guarded` : when
}
