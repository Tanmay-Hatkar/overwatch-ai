/**
 * sampleData.test.js — the preview's made-up day has to fill every part of
 * the Today screen whatever time it's opened (ADR-0030).
 */
import { describe, it, expect } from '@jest/globals'
import { pickNowNext, planToday } from '../lib/today'
import { sampleCommitments, sampleGoals, withWeekState } from './sampleData'

describe('sampleCommitments', () => {
  it.each([
    ['morning', new Date(2026, 11, 2, 9, 40)],
    ['afternoon', new Date(2026, 11, 2, 14, 5)],
  ])('fills every Today section in the %s', (_label, now) => {
    const commitments = sampleCommitments(now)
    const plan = planToday(commitments, now)
    for (const key of ['timeline', 'untimed', 'earlier', 'later', 'done']) {
      expect(plan[key].length).toBeGreaterThan(0)
    }
    expect(pickNowNext(commitments, now)).toMatchObject({ kind: 'now' })
  })

  it('gives every commitment a unique id', () => {
    const ids = sampleCommitments().map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('withWeekState', () => {
  const goal = { target_count: 5, done_this_week: 2, days_left: 5, decision: null }

  it('mirrors the server rules', () => {
    expect(withWeekState(goal)).toMatchObject({ remaining: 3, state: 'in_progress' })
    expect(withWeekState({ ...goal, days_left: 3 }).state).toBe('check_in')
    expect(withWeekState({ ...goal, days_left: 3, decision: 'keep_going' }).state).toBe('in_progress')
    expect(withWeekState({ ...goal, decision: 'call_it_good' }).state).toBe('settled')
    expect(withWeekState({ ...goal, done_this_week: 6 })).toMatchObject({ remaining: 0, state: 'met' })
  })
})

describe('sampleGoals', () => {
  it('dates the week from local Monday', () => {
    const wednesday = new Date(2026, 11, 2, 10, 0)
    const [goal] = sampleGoals(wednesday)
    expect(goal.week_start).toBe('2026-11-30')
    expect(goal.days_left).toBe(5)
  })
})
