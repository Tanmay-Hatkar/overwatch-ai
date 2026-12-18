/**
 * dayPlan.js — pure helpers for the AI day planner in chat (ADR-0040).
 *
 * A plan_day reply carries `plan`: time blocks for the rest of today
 * (fixed items, tasks and breaks). Nothing is saved until the user locks it
 * in, so the app holds the latest proposal on its chat turn and sends it
 * back with the next message as `pending_plan` (so "move gym to the
 * evening" re-plans from it and "lock it in" saves it).
 *
 *   pendingPlanTurn()   the turn whose plan is still waiting for a lock-in
 *   planRows()          a plan as display rows
 *   planUsage()         block counts for the usage log (no text)
 */
import { clockTime } from './today'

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
 * One display row per block: "9:30 AM – 10:30 AM", what it is, and its kind.
 *
 * Returns:
 *   [{ key, time, text, kind, focus }] in plan order.
 */
export function planRows(plan) {
  return (plan ?? []).map((block, index) => {
    const start = new Date(block.start)
    let time = clockTime(start)
    if (block.duration_minutes > 0) {
      time += ` – ${clockTime(new Date(start.getTime() + block.duration_minutes * 60000))}`
    }
    return { key: `${index}-${block.start}`, time, text: block.text, kind: block.kind, focus: !!block.focus }
  })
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
