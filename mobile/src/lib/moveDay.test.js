/**
 * moveDay.test.js — what moving a task sends, says, and sends to undo it
 * (ADR-0051). Holds in any timezone, like upcoming.test.js.
 */
import { describe, it, expect } from '@jest/globals'
import { movedMessage, moveChanges, undoMove } from './moveDay'

const NOW = new Date(2026, 11, 30, 14, 0)
const TODAY = new Date(2026, 11, 30)
const TOMORROW = new Date(2026, 11, 31)
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m).toISOString()

describe('moveChanges', () => {
  it('moves a day task by its day alone, so it still has no time', () => {
    expect(moveChanges({ due_on: '2026-12-22', due_at: null }, TOMORROW, NOW)).toEqual({ due_on: '2026-12-31' })
  })

  it('keeps a timed task’s clock time', () => {
    expect(moveChanges({ due_at: at(22, 16, 45) }, TODAY, NOW)).toEqual({ due_at: at(30, 16, 45) })
    expect(moveChanges({ due_at: at(22, 9, 15) }, TOMORROW, NOW)).toEqual({ due_at: at(31, 9, 15) })
  })

  it('gives a task with neither 9 AM, as the evening reflection does', () => {
    expect(moveChanges({ due_at: null }, TOMORROW, NOW)).toEqual({ due_at: at(31, 9) })
  })

  it.each([
    ['the next slot today', NOW, at(30, 19)],
    ['now, to 5 minutes, once the slots have gone', new Date(2026, 11, 30, 21, 2), at(30, 21, 5)],
    ['the last minute rather than tomorrow', new Date(2026, 11, 30, 23, 58), at(30, 23, 59)],
  ])('moved to today after its time, takes %s', (_, now, expected) => {
    expect(moveChanges({ due_at: at(22, 9) }, TODAY, now)).toEqual({ due_at: expected })
  })

  it.each([
    ['seconds past a 5-minute mark', new Date(2026, 11, 30, 21, 5, 30)],
    ['exactly on a 5-minute mark', new Date(2026, 11, 30, 21, 5)],
    ['at the start of the last minute', new Date(2026, 11, 30, 23, 59)],
    ['inside the last minute', new Date(2026, 11, 30, 23, 59, 30)],
  ])('moved to today %s, is still ahead and still today', (_, now) => {
    const moved = new Date(moveChanges({ due_at: at(22, 9) }, TODAY, now).due_at)
    expect(moved.getTime()).toBeGreaterThan(now.getTime())
    expect(moved.getTime()).toBeLessThan(new Date(2026, 11, 31).getTime())
  })
})

describe('movedMessage', () => {
  it('says the day, and the time when there is one', () => {
    expect(movedMessage({ due_on: '2026-12-22' }, { due_on: '2026-12-31' }, NOW)).toBe('Moved to tomorrow')
    expect(movedMessage({ due_at: at(22, 9) }, { due_at: at(30, 19) }, NOW)).toMatch(/^Moved to today, 7:00/)
    expect(movedMessage({ due_on: '2026-12-22' }, { due_on: '2027-01-05' }, NOW)).toBe('Moved to Tue, Jan 5')
  })

  it('warns when a weekly task changes weekday, and only then', () => {
    const weekly = { due_on: '2026-12-22', recurrence: 'weekly' } // a Tuesday
    expect(movedMessage(weekly, { due_on: '2026-12-31' }, NOW)).toBe('Moved to tomorrow. It now repeats on Thursdays')
    expect(movedMessage(weekly, { due_on: '2027-01-05' }, NOW)).toBe('Moved to Tue, Jan 5')
  })
})

describe('undoMove', () => {
  it.each([
    ['a day task', { due_on: '2026-12-22', due_at: null }, [{ due_on: '2026-12-22' }]],
    ['a timed task and its wording', { due_at: at(22, 9), duration_minutes: 30, reminder_phrase: 'Still on?' }, [{ due_at: at(22, 9), reminder_phrase: 'Still on?' }]],
    ['a task with no time', { due_at: null }, [{ due_at: null }]],
    ['a task with no time but a length', { due_at: null, duration_minutes: 30 }, [{ due_at: null }, { duration_minutes: 30 }]],
  ])('puts back %s', (_, before, expected) => {
    expect(undoMove(before)).toEqual(expected)
  })
})
