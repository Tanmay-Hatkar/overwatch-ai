/**
 * usageEvents.test.js — pure helpers that turn app state into usage-log
 * events (ADR-0035): block starts/ends, edit diffs, plan shapes.
 */
import { describe, it, expect } from '@jest/globals'
import { blockPhaseEvents, changedFields, isTimedBlock, minutesMoved, planProps } from './usageEvents'

const NOW = new Date('2026-12-16T15:00:00Z')

function block(overrides = {}) {
  return {
    id: 'b1',
    text: 'Write the report',
    due_at: '2026-12-16T13:00:00Z',
    duration_minutes: 60,
    focus: true,
    status: 'open',
    ...overrides,
  }
}

describe('blockPhaseEvents', () => {
  it('a block that started and ended open: started, ended, skipped — at its own times', () => {
    const events = blockPhaseEvents([block()], NOW)
    expect(events.map((e) => [e.type, e.at.toISOString(), e.properties])).toEqual([
      ['block_started', '2026-12-16T13:00:00.000Z', { block_id: 'b1', duration_minutes: 60, focus: true }],
      ['block_ended', '2026-12-16T14:00:00.000Z', { block_id: 'b1', done: false }],
      ['block_skipped', '2026-12-16T14:00:00.000Z', { block_id: 'b1', reason: 'ended_open' }],
    ])
    expect(new Set(events.map((e) => e.key)).size).toBe(3)
  })

  it('a block done by its end is not skipped', () => {
    const types = blockPhaseEvents([block({ status: 'done' })], NOW).map((e) => e.type)
    expect(types).toEqual(['block_started', 'block_ended'])
  })

  it('a block in progress has only started; a later one nothing', () => {
    const inProgress = block({ due_at: '2026-12-16T14:30:00Z' })
    const later = block({ id: 'b2', due_at: '2026-12-16T18:00:00Z' })
    expect(blockPhaseEvents([inProgress, later], NOW).map((e) => e.type)).toEqual(['block_started'])
  })

  it('ignores untimed todos, point-in-time blocks and old history', () => {
    const todo = { id: 't', text: 'x', due_at: null, status: 'open' }
    const point = block({ duration_minutes: null })
    const old = block({ due_at: '2026-12-10T13:00:00Z' })
    expect(blockPhaseEvents([todo, point, old], NOW)).toEqual([])
  })

  it('keys an occurrence by id and start, so a moved block is a new occurrence', () => {
    const [a] = blockPhaseEvents([block()], NOW)
    const [b] = blockPhaseEvents([block({ due_at: '2026-12-16T13:30:00Z' })], NOW)
    expect(a.key).not.toBe(b.key)
  })
})

describe('edit helpers', () => {
  it('changedFields names what changed, never values', () => {
    const before = block()
    expect(changedFields(before, { text: 'Write the report', due_at: '2026-12-16T13:00:00.000Z' })).toEqual([])
    expect(changedFields(before, { text: 'New words', due_at: '2026-12-16T14:00:00Z', focus: true })).toEqual([
      'due_at',
      'text',
    ])
    expect(changedFields(before, { duration_minutes: null })).toEqual(['duration_minutes'])
  })

  it('minutesMoved is signed', () => {
    expect(minutesMoved(block(), { due_at: '2026-12-16T13:45:00Z' })).toBe(45)
    expect(minutesMoved(block(), { due_at: '2026-12-16T12:30:00Z' })).toBe(-30)
    expect(minutesMoved(block(), { text: 'x' })).toBeNull()
  })

  it('planProps carries the shape without the text', () => {
    expect(planProps(block())).toEqual({ commitment_id: 'b1', timed: true, focus: true, duration_minutes: 60 })
    expect(JSON.stringify(planProps(block()))).not.toContain('report')
    expect(isTimedBlock({ due_at: '2026-12-16T13:00:00Z' })).toBe(false)
  })
})
