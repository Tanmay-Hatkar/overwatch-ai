/**
 * dayPlan.js — pure helpers for the AI day planner in chat (ADR-0040).
 *
 * A plan_day reply carries `plan`: time blocks for the day it plans — the
 * rest of today, or a day ahead (fixed items, tasks and breaks). Nothing is
 * saved until the user locks it in, so the app holds the latest proposal on
 * its chat turn and sends it back with the next message as `pending_plan`
 * (so "move gym to the evening" re-plans from it and "lock it in" saves it).
 *
 *   pendingPlanTurn()   the turn whose plan is still waiting for a lock-in
 *   planRows()          a plan as display rows
 *   planDayLabel()      "Today's plan", "Tomorrow's plan", "Saturday's plan"
 *   planUsage()         block counts for the usage log (no text)
 */
import { clockTime, isSameDay } from './today'
import { kindMeta } from './kinds'

/**
 * The latest chat turn carrying a plan, if that plan isn't locked in yet.
 * An older proposal is superseded by a newer one, so only the latest counts.
 *
 * Args:
 *   history: chat turns, oldest first.
 *
 * Returns:
 *   That turn, or null.
 */
export function pendingPlanTurn(history) {
  for (let i = (history?.length ?? 0) - 1; i >= 0; i -= 1) {
    const turn = history[i]
    if (turn.plan?.length) return turn.planState === 'locked' ? null : turn
  }
  return null
}

/**
 * The blocks to send back as pending_plan, exactly as the server sent them.
 */
export function pendingPlanOf(history) {
  return pendingPlanTurn(history)?.plan ?? null
}

/**
 * One display row per block: "9:30 AM – 10:30 AM", what it is, its block
 * kind (task / break / fixed) and, when the server gave one, its item kind
 * (meeting, focus, routine ... — ADR-0041) with that kind's label and icon.
 *
 * Returns:
 *   [{ key, time, text, kind, focus, stated, itemKind }] in plan order;
 *   stated marks a fixed time the user gave (saved at lock-in); itemKind is
 *   { value, label, icon } or null.
 */
export function planRows(plan) {
  return (plan ?? []).map((block, index) => {
    const start = new Date(block.start)
    let time = clockTime(start)
    if (block.duration_minutes > 0) {
      time += ` – ${clockTime(new Date(start.getTime() + block.duration_minutes * 60000))}`
    }
    return {
      key: `${index}-${block.start}`,
      time,
      text: block.text,
      kind: block.kind,
      focus: !!block.focus,
      stated: !!block.stated,
      itemKind: block.item_kind ? kindMeta(block.item_kind) : null,
    }
  })
}

/**
 * The plan card's heading: which day the plan is for, from its first task
 * or break (fixed items can start before the day's own plan does).
 *
 * Args:
 *   plan: the blocks.
 *   now: the current time.
 *
 * Returns:
 *   "Today's plan", "Tomorrow's plan", "Saturday's plan" within the week,
 *   else "Plan for Thu, Jan 7".
 */
export function planDayLabel(plan, now = new Date()) {
  const blocks = plan ?? []
  const first = blocks.find((b) => b.kind !== 'fixed') ?? blocks[0]
  if (!first) return "Today's plan"
  const day = new Date(first.start)
  if (isSameDay(day, now)) return "Today's plan"
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (isSameDay(day, tomorrow)) return "Tomorrow's plan"
  const daysAhead = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()) - tomorrow) / 86400000) + 1
  if (daysAhead > 1 && daysAhead < 7) return `${day.toLocaleDateString([], { weekday: 'long' })}'s plan`
  return `Plan for ${day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}`
}

/**
 * Counts for the day_plan_proposed usage event: never the blocks' text.
 */
export function planUsage(plan) {
  const blocks = plan ?? []
  return {
    blocks: blocks.length,
    tasks: blocks.filter((b) => b.kind === 'task').length,
  }
}
