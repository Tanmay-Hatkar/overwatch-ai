import { describe, it, expect } from '@jest/globals'
import {
  stillOpen,
  blockPhase,
  blockSpan,
  daySummary,
  minutesLeft,
  nowMarkerIndex,
  pickNowNext,
  planToday,
  toEventEntry,
  todaySections,
  UP_NEXT_WINDOW_HOURS,
} from './today'

// 2pm local on a fixed day, so "today" has room on both sides.
const NOW = new Date(2026, 9, 9, 14, 0)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 9 + dayOffset, h, m).toISOString()
const c = (id, overrides = {}) => ({ id, text: id, status: 'open', due_at: null, duration_minutes: null, focus: false, ...overrides })
const ids = (list) => list.map((x) => (x.commitment ?? x).id)

describe('blockSpan', () => {
  it('derives the end from duration_minutes', () => {
    const span = blockSpan(c('a', { due_at: at(14, 30), duration_minutes: 90 }))
    expect(span.start).toEqual(new Date(2026, 9, 9, 14, 30))
    expect(span.end).toEqual(new Date(2026, 9, 9, 16, 0))
  })

  it('has no end when no length is known', () => {
    expect(blockSpan(c('a', { due_at: at(15) })).end).toBeNull()
  })

  it('is null without a start', () => {
    expect(blockSpan(c('a'))).toBeNull()
  })
})

describe('blockPhase', () => {
  const span = (start, end = null) => ({ start: new Date(start), end: end && new Date(end) })
  it.each([
    ['later', at(15), at(16)],
    ['now', at(13), at(15)],
    ['past', at(12), at(13)],
    ['past', at(13), null], // a point in time already gone
    ['now', at(14), at(15)], // starts exactly now
    ['past', at(13), at(14)], // ends exactly now
  ])('%s for %s → %s', (expected, start, end) => {
    expect(blockPhase(span(start, end), NOW)).toBe(expected)
  })
})

describe('planToday', () => {
  it('puts today\'s timed commitments on the timeline, sorted by start, with phases', () => {
    const plan = planToday(
      [
        c('late', { due_at: at(18) }),
        c('running', { due_at: at(13, 30), duration_minutes: 60, focus: true }),
        c('morning', { due_at: at(9) }),
      ],
      NOW,
    )
    expect(ids(plan.timeline)).toEqual(['morning', 'running', 'late'])
    expect(plan.timeline.map((b) => b.phase)).toEqual(['past', 'now', 'later'])
    expect(plan.timeline[1].end).toEqual(new Date(2026, 9, 9, 14, 30))
  })

  it('keeps done blocks from today on the timeline instead of in done', () => {
    const plan = planToday([c('d', { status: 'done', due_at: at(10) })], NOW)
    expect(ids(plan.timeline)).toEqual(['d'])
    expect(plan.done).toEqual([])
  })

  it('separates untimed todos, carried-over items, later days, and other done items', () => {
    const plan = planToday(
      [
        c('untimed'),
        c('yesterday', { due_at: at(9, 0, -1) }),
        c('last-week', { due_at: at(9, 0, -7) }),
        c('tomorrow', { due_at: at(9, 0, 1) }),
        c('next-week', { due_at: at(9, 0, 7) }),
        c('done-untimed', { status: 'done' }),
        c('done-yesterday', { status: 'done', due_at: at(9, 0, -1) }),
      ],
      NOW,
    )
    expect(ids(plan.untimed)).toEqual(['untimed'])
    expect(ids(plan.earlier)).toEqual(['last-week', 'yesterday'])
    expect(ids(plan.later)).toEqual(['tomorrow', 'next-week'])
    expect(ids(plan.done)).toEqual(['done-untimed', 'done-yesterday'])
    expect(plan.timeline).toEqual([])
  })

  it('leaves out commitments the user abandoned', () => {
    const plan = planToday(
      [
        c('dropped-untimed', { status: 'abandoned' }),
        c('dropped-yesterday', { status: 'abandoned', due_at: at(9, 0, -1) }),
        c('dropped-now', { status: 'abandoned', due_at: at(13), duration_minutes: 120 }),
        c('dropped-tomorrow', { status: 'abandoned', due_at: at(9, 0, 1) }),
      ],
      NOW,
    )
    expect(plan).toEqual({ timeline: [], allDay: [], earlier: [], untimed: [], later: [], done: [] })
  })

  it('puts a block that ran past midnight on today\'s timeline as in progress', () => {
    const justAfterMidnight = new Date(2026, 9, 9, 0, 10)
    const plan = planToday([c('late', { due_at: at(23, 30, -1), duration_minutes: 60 })], justAfterMidnight)
    expect(ids(plan.timeline)).toEqual(['late'])
    expect(plan.timeline[0].phase).toBe('now')
    expect(plan.earlier).toEqual([])
  })

  it('keeps a block that ended exactly at midnight in earlier', () => {
    const plan = planToday([c('ended', { due_at: at(23, 0, -1), duration_minutes: 60 })], NOW)
    expect(ids(plan.earlier)).toEqual(['ended'])
    expect(plan.timeline).toEqual([])
  })

  it('returns empty buckets for no commitments', () => {
    expect(planToday([], NOW)).toEqual({ timeline: [], allDay: [], earlier: [], untimed: [], later: [], done: [] })
  })
})

describe('stillOpen', () => {
  const now = new Date(2026, 9, 9, 21, 0)
  const at = (dayOffset) => new Date(2026, 9, 9 + dayOffset, 12).toISOString()
  const ids = (items) => stillOpen(items, now).map((c) => c.id)

  it('lists earlier, today\'s and untimed items, not later or closed ones', () => {
    expect(
      ids([
        { id: 'later', status: 'open', due_at: at(1) },
        { id: 'later-day', status: 'open', due_on: '2026-10-10' },
        { id: 'untimed', status: 'open', due_at: null },
        { id: 'today', status: 'open', due_at: at(0) },
        { id: 'done', status: 'done', due_at: at(0) },
        { id: 'today-day', status: 'open', due_on: '2026-10-09' },
        { id: 'earlier', status: 'open', due_at: at(-1) },
      ]),
    ).toEqual(['earlier', 'today', 'untimed', 'today-day'])
  })

  it('leaves out a routine with no time that was done today', () => {
    const stretch = { id: 'stretch', status: 'open', due_at: null, recurrence: 'daily' }
    expect(ids([{ ...stretch, last_done_on: '2026-10-09' }])).toEqual([])
    expect(ids([{ ...stretch, last_done_on: '2026-10-08' }])).toEqual(['stretch'])
  })
})

describe('minutesLeft', () => {
  it('rounds up so a running block never reads zero', () => {
    expect(minutesLeft(new Date(NOW.getTime() + 30 * 1000), NOW)).toBe(1)
    expect(minutesLeft(new Date(NOW.getTime() + 45 * 60000), NOW)).toBe(45)
  })

  it('never goes negative', () => {
    expect(minutesLeft(new Date(NOW.getTime() - 60000), NOW)).toBe(0)
  })
})

describe('pickNowNext', () => {
  it('shows the block in progress with time remaining and what follows', () => {
    const result = pickNowNext(
      [
        c('running', { due_at: at(13), duration_minutes: 90 }),
        c('after', { due_at: at(16) }),
        c('later', { due_at: at(17) }),
      ],
      NOW,
    )
    expect(result.kind).toBe('now')
    expect(result.commitment.id).toBe('running')
    expect(result.minutesLeft).toBe(30)
    expect(result.end).toEqual(new Date(2026, 9, 9, 14, 30))
    expect(result.then.id).toBe('after')
  })

  it('prefers the most recently started block when blocks overlap', () => {
    const result = pickNowNext(
      [c('long', { due_at: at(10), duration_minutes: 480 }), c('short', { due_at: at(13, 45), duration_minutes: 30 })],
      NOW,
    )
    expect(result.commitment.id).toBe('short')
  })

  it('falls back to the soonest upcoming block within the window', () => {
    const result = pickNowNext([c('b', { due_at: at(18) }), c('a', { due_at: at(15), duration_minutes: 60 }), c('x')], NOW)
    expect(result).toMatchObject({ kind: 'next', commitment: { id: 'a' }, minutesLeft: null, then: null })
    expect(result.end).toEqual(new Date(2026, 9, 9, 16, 0))
  })

  it('ignores upcoming blocks beyond the window', () => {
    const far = c('far', { due_at: new Date(NOW.getTime() + (UP_NEXT_WINDOW_HOURS + 1) * 3600e3).toISOString() })
    expect(pickNowNext([far], NOW)).toBeNull()
  })

  it('falls back to the most recent one that slipped by, as "earlier"', () => {
    const result = pickNowNext(
      [c('old', { due_at: at(9) }), c('ended', { due_at: at(12), duration_minutes: 60 })],
      NOW,
    )
    expect(result).toMatchObject({ kind: 'earlier', commitment: { id: 'ended' } })
  })

  it('prefers anything upcoming over something that slipped', () => {
    const result = pickNowNext([c('slipped', { due_at: at(13) }), c('soon', { due_at: at(15) })], NOW)
    expect(result.kind).toBe('next')
  })

  it('ignores done commitments and ones without a time', () => {
    expect(pickNowNext([c('d', { status: 'done', due_at: at(13), duration_minutes: 120 }), c('x')], NOW)).toBeNull()
  })
})

describe('nowMarkerIndex', () => {
  const b = (phase, status = 'open') => ({ phase, commitment: { status } })
  it('goes before the first block that has not started', () => {
    expect(nowMarkerIndex([b('past'), b('later'), b('later')])).toBe(1)
  })

  it('goes at the end when every block has started', () => {
    expect(nowMarkerIndex([b('past'), b('past')])).toBe(2)
  })

  it('is -1 while an open block is in progress', () => {
    expect(nowMarkerIndex([b('past'), b('now'), b('later')])).toBe(-1)
  })

  it('shows the line when the running block is not open', () => {
    expect(nowMarkerIndex([b('now', 'abandoned'), b('later')])).toBe(1)
  })

  it('still shows the line when the running block is already done', () => {
    expect(nowMarkerIndex([b('now', 'done'), b('later')])).toBe(1)
  })
})

describe('todaySections', () => {
  it('orders sections, drops empty ones, and puts the now line on the timeline', () => {
    const plan = planToday(
      [
        c('morning', { due_at: at(9) }),
        c('evening', { due_at: at(19) }),
        c('untimed'),
        c('yesterday', { due_at: at(9, 0, -1) }),
      ],
      NOW,
    )
    const sections = todaySections(plan)
    expect(sections.map((s) => s.title)).toEqual(["Today's plan", 'Anytime today', 'From earlier'])
    expect(sections[0].data.map((r) => r.kind)).toEqual(['block', 'now-line', 'block'])
    expect(sections[0].count).toBe(2)
    expect(sections[2].data).toEqual([{ key: 'yesterday', kind: 'todo', commitment: expect.objectContaining({ id: 'yesterday' }) }])
  })

  it('leaves the now line out while a block is running', () => {
    const plan = planToday([c('running', { due_at: at(13), duration_minutes: 120 })], NOW)
    expect(todaySections(plan)[0].data.map((r) => r.kind)).toEqual(['block'])
  })

  it('never calls carried-over items overdue', () => {
    const plan = planToday([c('old', { due_at: at(9, 0, -2) })], NOW)
    expect(todaySections(plan)[0].title).toBe('From earlier')
  })

  it('is empty when there is nothing', () => {
    expect(todaySections(planToday([], NOW))).toEqual([])
  })
})

describe('daySummary', () => {
  it('counts done blocks on today\'s timeline and the planned length of the guarded ones', () => {
    const plan = planToday(
      [
        c('run', { status: 'done', due_at: at(7), duration_minutes: 30 }),
        c('deep', { status: 'done', due_at: at(9), duration_minutes: 90, focus: true }),
        c('gym', { due_at: at(18), duration_minutes: 60, focus: true }),
        // Not on today's timeline: an untimed todo and yesterday's done block.
        c('stamps', { status: 'done' }),
        c('old', { status: 'done', due_at: at(9, 0, -1), duration_minutes: 45, focus: true }),
      ],
      NOW,
    )
    // 2 of the 3 timeline blocks are done; only 'deep' is guarded (90 min).
    expect(daySummary(plan)).toEqual({ done: 2, total: 3, focusedMinutes: 90 })
  })

  it('is null when nothing is on today\'s timeline', () => {
    expect(daySummary(planToday([c('stamps')], NOW))).toBeNull()
  })

  it('counts only the user\'s own blocks, not calendar events on the timeline', () => {
    const plan = planToday(
      [c('deep', { status: 'done', due_at: at(9), duration_minutes: 60, focus: true })],
      NOW,
      [ev('standup', at(10), at(10, 15)), ev('holiday', at(0), at(23, 59), { all_day: true })],
    )
    expect(daySummary(plan)).toEqual({ done: 1, total: 1, focusedMinutes: 60 })
  })

  it('is null when only calendar events are on today\'s timeline', () => {
    expect(daySummary(planToday([], NOW, [ev('standup', at(10), at(10, 15))]))).toBeNull()
  })
})

// Calendar events from GET /calendar/today (ADR-0031).
const ev = (id, start, end, overrides = {}) => ({ id, title: id, start_at: start, end_at: end, all_day: false, ...overrides })

describe('toEventEntry', () => {
  it('spans the event and gives it a phase', () => {
    const entry = toEventEntry(ev('standup', at(13, 30), at(14, 15)), NOW)
    expect(entry.start).toEqual(new Date(2026, 9, 9, 13, 30))
    expect(entry.end).toEqual(new Date(2026, 9, 9, 14, 15))
    expect(entry.phase).toBe('now')
  })

  it('treats a zero-length event as a point in time', () => {
    const entry = toEventEntry(ev('ping', at(15), at(15)), NOW)
    expect(entry.end).toBeNull()
    expect(entry.phase).toBe('later')
  })
})

describe('planToday with calendar events', () => {
  const commitments = [
    c('deep-work', { due_at: at(9), duration_minutes: 120 }),
    c('gym', { due_at: at(18), duration_minutes: 60 }),
    c('stamps'),
  ]
  const events = [
    ev('standup', at(10, 30), at(10, 45)),
    ev('dinner', at(19), at(20, 30)),
    ev('holiday', at(0), at(23, 59), { all_day: true }),
  ]

  it('interleaves timed events with blocks by start time', () => {
    const plan = planToday(commitments, NOW, events)
    expect(plan.timeline.map((e) => (e.event ?? e.commitment).id)).toEqual(['deep-work', 'standup', 'gym', 'dinner'])
  })

  it('keeps events apart from blocks: an entry has either `event` or `commitment`', () => {
    const plan = planToday(commitments, NOW, events)
    const standup = plan.timeline[1]
    expect(standup.event.id).toBe('standup')
    expect(standup.commitment).toBeUndefined()
    expect(standup.phase).toBe('past')
  })

  it('lists all-day events separately instead of on the clock', () => {
    const plan = planToday(commitments, NOW, events)
    expect(plan.allDay.map((e) => e.id)).toEqual(['holiday'])
    expect(plan.timeline.some((e) => e.event?.id === 'holiday')).toBe(false)
  })

  it('leaves the other buckets untouched', () => {
    const plan = planToday(commitments, NOW, events)
    expect(ids(plan.untimed)).toEqual(['stamps'])
  })

  it('drops events from a day that has passed (list fetched before midnight)', () => {
    const stale = [
      ev('yesterday-call', at(21, 0, -1), at(21, 30, -1)),
      ev('late-night', at(23, 0, -1), at(1, 0)),
      { id: 'diwali', title: 'diwali', start_at: '2026-10-08T00:00:00Z', end_at: '2026-10-08T23:59:59Z', all_day: true },
      { id: 'trip', title: 'trip', start_at: '2026-10-08T00:00:00Z', end_at: '2026-10-09T23:59:59Z', all_day: true },
    ]
    const plan = planToday([], NOW, stale)
    expect(plan.timeline.map((e) => e.event.id)).toEqual(['late-night'])
    expect(plan.allDay.map((e) => e.id)).toEqual(['trip'])
  })

  it('never puts a calendar event on the Now/Next card', () => {
    // pickNowNext only sees commitments; a meeting in progress doesn't take over the card.
    expect(pickNowNext(commitments, NOW).commitment.id).toBe('gym')
  })
})

describe('nowMarkerIndex with calendar events', () => {
  it('is -1 while a calendar event is in progress', () => {
    const plan = planToday([], NOW, [ev('call', at(13, 45), at(14, 30))])
    expect(nowMarkerIndex(plan.timeline)).toBe(-1)
  })

  it('goes before the first event that has not started', () => {
    const plan = planToday([], NOW, [ev('a', at(9), at(10)), ev('b', at(16), at(17))])
    expect(nowMarkerIndex(plan.timeline)).toBe(1)
  })
})

describe('todaySections with calendar events', () => {
  it('renders events as their own row kind, all-day ones first, and counts them', () => {
    const plan = planToday(
      [c('gym', { due_at: at(18), duration_minutes: 60 })],
      NOW,
      [ev('standup', at(10), at(10, 15)), ev('holiday', at(0), at(23, 59), { all_day: true })],
    )
    const [timeline] = todaySections(plan)
    expect(timeline.key).toBe('timeline')
    expect(timeline.count).toBe(3)
    expect(timeline.data.map((r) => r.kind)).toEqual(['all-day', 'event', 'now-line', 'block'])
    expect(timeline.data.map((r) => r.key)).toEqual(['event:holiday', 'event:standup', 'now-line', 'gym'])
  })

  it('shows the timeline for all-day events alone, without a now line', () => {
    const plan = planToday([], NOW, [ev('holiday', at(0), at(23, 59), { all_day: true })])
    const [timeline] = todaySections(plan)
    expect(timeline.data.map((r) => r.kind)).toEqual(['all-day'])
  })
})

describe('day tasks (ADR-0049)', () => {
  it('shows one on its day only: later before it, carried over after it', () => {
    const plan = planToday(
      [
        c('today', { due_on: '2026-10-09' }),
        c('tomorrow', { due_on: '2026-10-10' }),
        c('yesterday', { due_on: '2026-10-08' }),
        c('tonight-tomorrow', { due_at: at(23, 0, 1) }),
        c('anytime'),
      ],
      NOW,
    )
    expect(ids(plan.untimed)).toEqual(['today', 'anytime'])
    expect(ids(plan.later)).toEqual(['tomorrow', 'tonight-tomorrow'])
    expect(ids(plan.earlier)).toEqual(['yesterday'])
    expect(plan.timeline).toEqual([])
  })

  it('is never a block, so Now/Next ignores it', () => {
    expect(pickNowNext([c('f', { due_on: '2026-10-09' })], NOW)).toBeNull()
  })
})
