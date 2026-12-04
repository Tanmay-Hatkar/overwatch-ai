/**
 * when.test.js — the todo sheet's quick "When?" picks.
 */
import { describe, it, expect } from '@jest/globals'
import { presetTime, tomorrowFor, WHEN_PRESETS } from './when'

// Tuesday 2:07pm local.
const NOW = new Date(2026, 9, 13, 14, 7, 30)

describe('presetTime', () => {
  it('rounds Now and In 1 hr up to the next 5 minutes', () => {
    expect(presetTime('now', NOW)).toEqual(new Date(2026, 9, 13, 14, 10))
    expect(presetTime('in1h', NOW)).toEqual(new Date(2026, 9, 13, 15, 10))
    // Already on a 5-minute mark: stays put.
    expect(presetTime('now', new Date(2026, 9, 13, 14, 15))).toEqual(new Date(2026, 9, 13, 14, 15))
  })

  it('puts Tonight at 8 PM, or now once 8 PM has passed', () => {
    expect(presetTime('tonight', NOW)).toEqual(new Date(2026, 9, 13, 20, 0))
    expect(presetTime('tonight', new Date(2026, 9, 13, 21, 2))).toEqual(new Date(2026, 9, 13, 21, 5))
  })

  it('puts Tomorrow at 9 AM the next day, across a month end', () => {
    expect(presetTime('tomorrow', NOW)).toEqual(new Date(2026, 9, 14, 9, 0))
    expect(presetTime('tomorrow', new Date(2026, 9, 31, 23, 0))).toEqual(new Date(2026, 10, 1, 9, 0))
  })

  it('has no time for Anytime', () => {
    expect(presetTime('anytime', NOW)).toBeNull()
    expect(WHEN_PRESETS[0]).toEqual({ key: 'anytime', label: 'Anytime' })
  })
})

describe('tomorrowFor', () => {
  it('keeps the clock time and moves the day to tomorrow, even from days ago', () => {
    const lastWeek = { due_at: new Date(2026, 9, 6, 18, 45).toISOString() }
    expect(tomorrowFor(lastWeek, NOW)).toEqual(new Date(2026, 9, 14, 18, 45))
  })

  it('gives an untimed todo 9 AM tomorrow', () => {
    expect(tomorrowFor({ due_at: null }, NOW)).toEqual(new Date(2026, 9, 14, 9, 0))
  })
})
