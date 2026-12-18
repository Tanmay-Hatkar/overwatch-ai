/**
 * dayPlan.test.js — which chat plan is still pending, and how a plan reads.
 */
import { describe, it, expect } from '@jest/globals'
import { pendingPlanOf, pendingPlanTurn, planRows, planUsage } from './dayPlan'
import { clockTime } from './today'

const at = (h, m = 0) => new Date(2026, 9, 13, h, m)
const block = (text, h, minutes, kind = 'task', extra = {}) => ({
  text,
  start: at(h).toISOString(),
  duration_minutes: minutes,
  kind,
  ...extra,
})

describe('pendingPlanTurn', () => {
  it('is the latest turn with a plan, while it is not locked in', () => {
    const older = { id: 'a', role: 'assistant', plan: [block('Gym', 9, 60)] }
    const newer = { id: 'b', role: 'assistant', plan: [block('Gym', 18, 60)] }
    const chat = [older, { id: 'u', role: 'user', content: 'move gym' }, newer, { id: 'c', role: 'assistant' }]
    expect(pendingPlanTurn(chat)).toBe(newer)
    expect(pendingPlanOf(chat)).toBe(newer.plan)
  })

  it('is null once the latest plan is locked in (an older one never comes back)', () => {
    const chat = [
      { id: 'a', plan: [block('Gym', 9, 60)] },
      { id: 'b', plan: [block('Gym', 18, 60)], planState: 'locked' },
    ]
    expect(pendingPlanTurn(chat)).toBeNull()
    expect(pendingPlanOf(chat)).toBeNull()
  })

  it('stays pending after a failed lock-in, and is null with no plans', () => {
    const failed = { id: 'a', plan: [block('Gym', 9, 60)], planState: 'failed' }
    expect(pendingPlanTurn([failed])).toBe(failed)
    expect(pendingPlanTurn([{ id: 'x', role: 'user', content: 'hi' }])).toBeNull()
    expect(pendingPlanTurn(undefined)).toBeNull()
  })
})

describe('planRows', () => {
  it('gives each block a start – end time, its text and kind', () => {
    const rows = planRows([block('Write', 9, 90, 'task', { focus: true }), block('Standup', 11, null, 'fixed')])
    expect(rows).toEqual([
      expect.objectContaining({ time: `${clockTime(at(9))} – ${clockTime(at(10, 30))}`, text: 'Write', kind: 'task', focus: true }),
      expect.objectContaining({ time: clockTime(at(11)), text: 'Standup', kind: 'fixed', focus: false }),
    ])
    expect(new Set(rows.map((r) => r.key)).size).toBe(2)
  })
})

describe('planUsage', () => {
  it('counts blocks and tasks, without text', () => {
    const usage = planUsage([block('Write', 9, 90), block('Break', 10, 15, 'break'), block('Gym', 18, 60)])
    expect(usage).toEqual({ blocks: 3, tasks: 2 })
    expect(planUsage(null)).toEqual({ blocks: 0, tasks: 0 })
  })
})
