/**
 * suggestions.test.js — what the Focus tab may offer to type (ADR-0054).
 */
import { describe, it, expect } from '@jest/globals'
import { pickSuggestions } from './suggestions'

const now = new Date(2027, 0, 4, 10, 0)
const clock = (hour, minute = 0, day = 4) => new Date(2027, 0, day, hour, minute).toISOString()
const task = (id, fields) => ({ id, text: id, status: 'open', due_at: null, due_on: null, ...fields })
const event = (title, from, to) => ({ id: title, title, start_at: clock(from), end_at: clock(to), all_day: false })
const texts = (commitments, events = []) => pickSuggestions(commitments, events, now).map((s) => s.text)

describe('pickSuggestions', () => {
  it('offers open tasks due today: on now, then next, then any time, then slipped', () => {
    const on = task('on now', { due_at: clock(9, 30), duration_minutes: 60 })
    const next = task('next', { due_at: clock(11) })
    const anytime = task('anytime', { due_on: '2027-01-04' })
    const slipped = task('slipped', { due_at: clock(8) })
    expect(texts([slipped, anytime, next, on])).toEqual(['on now', 'next', 'anytime'])
    expect(texts([slipped])).toEqual(['slipped'])
  })

  it('leaves out other days, tasks with no day, finished ones and alarms', () => {
    expect(
      texts([
        task('tomorrow', { due_at: clock(9, 0, 5) }),
        task('yesterday', { due_at: clock(9, 0, 3) }),
        task('someday'),
        task('done', { due_at: clock(11), status: 'done' }),
        task('dropped', { due_at: clock(11), status: 'abandoned' }),
        task('alarm', { due_at: clock(11), kind: 'alarm' }),
      ]),
    ).toEqual([])
  })

  it('offers only the event that is on now or next, and never as a task', () => {
    const events = [event('over', 8, 9), event('standup', 9, 11), event('review', 12, 13)]
    const [only, ...rest] = pickSuggestions([], events, now)
    expect(only).toEqual({ key: 'event:standup', text: 'standup', task: null })
    expect(rest).toEqual([])
  })

  it('gives the task itself, so tapping it starts that one', () => {
    const write = task('write', { due_at: clock(11) })
    expect(pickSuggestions([write], [], now)).toEqual([{ key: 'write', text: 'write', task: write }])
  })

  it('shows the same words once, and three at most', () => {
    const many = [1, 2, 3, 4].map((h) => task(`t${h}`, { due_at: clock(10 + h) }))
    expect(texts(many)).toHaveLength(3)
    expect(texts([task('a', { text: 'Gym', due_at: clock(11) }), task('b', { text: 'Gym', due_at: clock(12) })])).toEqual(['Gym'])
  })
})
