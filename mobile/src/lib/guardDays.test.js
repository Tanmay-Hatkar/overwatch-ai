/**
 * guardDays.test.js — which blocks are guarded on the days after today
 * (ADR-0046). The expected occurrences follow ADR-0029's rules, as pinned for
 * the server in backend/tests/unit/test_focus_rules.py.
 */
import { describe, it, expect } from '@jest/globals'
import { guardedBlocksAfter } from './guardDays'

const TODAY = '2026-11-23' // a Monday
const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute)

function commitment(overrides = {}) {
  return {
    id: 'c1',
    text: 'Interview prep',
    reminder_phrase: 'Time to prep',
    status: 'open',
    focus: true,
    recurrence: 'none',
    due_at: at(24, 14).toISOString(),
    duration_minutes: 60,
    ...overrides,
  }
}

const starts = (commitments, today = TODAY) => guardedBlocksAfter(commitments, today).map((b) => b.start)
const iso = (...dates) => dates.map((d) => d.toISOString())

describe('guardedBlocksAfter', () => {
  it("returns tomorrow's one-off block in GET /focus/today's shape", () => {
    expect(guardedBlocksAfter([commitment()], TODAY)).toEqual([
      { id: 'c1', text: 'Interview prep', reminder_phrase: 'Time to prep', start: at(24, 14).toISOString(), end: at(24, 15).toISOString() },
    ])
  })

  it('covers the seven days after today, and leaves today to the server', () => {
    const onDay = (day) => commitment({ id: `d${day}`, due_at: at(day, 9).toISOString() })
    expect(guardedBlocksAfter([22, 23, 24, 30, 31].map(onDay), TODAY).map((b) => b.id)).toEqual(['d24', 'd30'])
  })

  it('repeats a daily block at its usual time, from its first day on', () => {
    expect(starts([commitment({ recurrence: 'daily', due_at: at(20, 9, 30).toISOString() })])).toEqual(
      iso(...[24, 25, 26, 27, 28, 29, 30].map((d) => at(d, 9, 30))),
    )
    expect(starts([commitment({ recurrence: 'daily', due_at: at(29, 9).toISOString() })])).toEqual(iso(at(29, 9), at(30, 9)))
  })

  it('repeats a weekly block on its weekday only', () => {
    const wednesday = commitment({ recurrence: 'weekly', due_at: at(11, 9).toISOString() })
    expect(starts([wednesday])).toEqual(iso(at(25, 9)))
    const monday = commitment({ recurrence: 'weekly', due_at: at(23, 9).toISOString() })
    expect(starts([monday])).toEqual(iso(at(30, 9)))
  })

  it('keeps the wall-clock time when the clocks change', () => {
    // The local clock is the oracle: 9:00 stays 9:00 whatever the zone does in March.
    const daily = commitment({ recurrence: 'daily', due_at: new Date(2026, 2, 2, 9).toISOString() })
    const blocks = guardedBlocksAfter([daily], '2026-03-05')
    expect(blocks.map((b) => new Date(b.start).getHours())).toEqual(Array(7).fill(9))
    expect(blocks.map((b) => Date.parse(b.end) - Date.parse(b.start))).toEqual(Array(7).fill(3_600_000))
  })

  it.each([
    ['done', { status: 'done' }],
    ['dropped', { status: 'abandoned' }],
    ['not guarded', { focus: false }],
    ['without a length', { duration_minutes: null }],
    ['without a time', { due_at: null }],
  ])('leaves out a block that is %s', (_, overrides) => {
    expect(guardedBlocksAfter([commitment(overrides)], TODAY)).toEqual([])
  })

  it('sorts by start and tolerates an empty list', () => {
    const late = commitment({ id: 'late', due_at: at(26, 9).toISOString() })
    expect(guardedBlocksAfter([late, commitment()], TODAY).map((b) => b.id)).toEqual(['c1', 'late'])
    expect(guardedBlocksAfter(null, TODAY)).toEqual([])
  })
})
