import { describe, it, expect } from '@jest/globals'
import { moveOptions, movedMessage, undoMove } from './moveTime'
import { clockTime } from './today'

const NOW = new Date(2026, 9, 9, 14, 2)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 9 + dayOffset, h, m)
const iso = (...args) => at(...args).toISOString()
const task = (fields) => ({ id: 'x', text: 'X', status: 'open', due_at: null, recurrence: 'none', ...fields })

/** { half: Date, later: Date, tomorrow: Date } for the choices offered. */
function times(commitment, { now = NOW, commitments = [], events = [] } = {}) {
  const options = moveOptions(commitment, { commitments: [commitment, ...commitments], events, now })
  return Object.fromEntries(options.map((o) => [o.key, o.changes.due_at ? new Date(o.changes.due_at) : o.changes]))
}

describe('moveOptions', () => {
  it('adds 30 minutes to a time still ahead, and to now once it has gone', () => {
    expect(times(task({ due_at: iso(16, 10) })).half).toEqual(at(16, 40))
    expect(times(task({ due_at: iso(11) })).half).toEqual(at(14, 35))
    expect(times(task({ due_at: iso(11, 0, -2) })).half).toEqual(at(14, 35))
    expect(times(task({})).half).toEqual(at(14, 35))
  })

  it('takes the first gap at least an hour on that fits the block', () => {
    const block = task({ due_at: iso(14), duration_minutes: 60 })
    expect(times(block).later).toEqual(at(15, 15))
    const busy = {
      commitments: [
        task({ id: 'a', due_at: iso(16), duration_minutes: 30 }),
        task({ id: 'done', status: 'done', due_at: iso(17), duration_minutes: 60 }),
      ],
      events: [{ id: 'e', title: 'Call', start_at: iso(17, 0), end_at: iso(17, 40) }],
    }
    // 15:15 runs into the 16:00 block, 16:30 into the 17:00 call.
    expect(times(block, busy).later).toEqual(at(17, 45))
  })

  it('looks for a gap after its own time when that is still to come today', () => {
    expect(times(task({ due_at: iso(17) })).later).toEqual(at(18))
  })

  it('puts tomorrow at the same clock time, or 9 AM without one', () => {
    expect(times(task({ due_at: iso(16, 10) })).tomorrow).toEqual(at(16, 10, 1))
    expect(times(task({})).tomorrow).toEqual(at(9, 0, 1))
  })

  it('hides what would pass midnight', () => {
    const late = new Date(2026, 9, 9, 23, 40)
    expect(Object.keys(times(task({ due_at: iso(23) }), { now: late }))).toEqual(['tomorrow'])
    expect(Object.keys(times(task({ due_at: iso(23, 45) })))).toEqual(['tomorrow'])
    // Room for +30 min, but no gap long enough an hour on.
    const long = task({ due_at: iso(21), duration_minutes: 120 })
    expect(Object.keys(times(long, { now: at(21, 30) }))).toEqual(['half', 'tomorrow'])
  })

  it('hides Tomorrow for a task already there', () => {
    expect(Object.keys(times(task({ due_at: iso(10, 0, 1) })))).toEqual(['half', 'later'])
  })

  it('only moves a day task to another day, so it never gets a reminder', () => {
    expect(times(task({ due_on: '2026-10-09' }))).toEqual({ tomorrow: { due_on: '2026-10-10' } })
    expect(times(task({ due_on: '2026-10-10' }))).toEqual({})
  })
})

describe('movedMessage', () => {
  it('names the new time, and the day when it is not today', () => {
    expect(movedMessage({ due_at: iso(16) }, NOW)).toBe(`Moved to ${clockTime(at(16))}`)
    expect(movedMessage({ due_at: iso(9, 0, 1) }, NOW)).toBe(`Moved to tomorrow, ${clockTime(at(9))}`)
    expect(movedMessage({ due_at: iso(9, 0, 4) }, NOW)).toMatch(/^Moved to .*13.*, /)
    expect(movedMessage({ due_on: '2026-10-10' }, NOW)).toBe('Moved to tomorrow')
  })
})

describe('undoMove', () => {
  it("puts back the time and the reminder's wording", () => {
    expect(undoMove({ due_at: 'T', reminder_phrase: 'Now?' })).toEqual([{ due_at: 'T', reminder_phrase: 'Now?' }])
    expect(undoMove({ due_at: null, due_on: '2026-10-09' })).toEqual([{ due_on: '2026-10-09' }])
  })

  it('puts a length and guard back after clearing the time, which drops them', () => {
    expect(undoMove({ due_at: null })).toEqual([{ due_at: null }])
    expect(undoMove({ due_at: null, duration_minutes: 45, focus: true })).toEqual([
      { due_at: null },
      { duration_minutes: 45, focus: true },
    ])
  })
})
