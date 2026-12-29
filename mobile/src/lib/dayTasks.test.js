/**
 * dayTasks.test.js — days without a time (ADR-0049): read and written as the
 * local calendar day, whatever the device's timezone.
 */
import { describe, it, expect } from '@jest/globals'
import { dayStart, localDay, reopenChanges, repeatLabel } from './dayTasks'

describe('dayStart and localDay', () => {
  it('reads a due_on as local midnight of that day', () => {
    expect(dayStart('2027-01-02')).toEqual(new Date(2027, 0, 2))
    expect(dayStart(null)).toBeNull()
  })

  it('writes the local day, even late in the evening', () => {
    expect(localDay(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })
})

describe('repeatLabel', () => {
  it.each([
    [{ recurrence: 'every_n_days', repeat_every_days: 4 }, 'every 4 days'],
    [{ recurrence: 'daily' }, 'daily'],
    [{ recurrence: 'none' }, null],
    [{}, null],
  ])('%j → %s', (commitment, label) => {
    expect(repeatLabel(commitment)).toBe(label)
  })
})

describe('reopenChanges', () => {
  it('puts back the day and count of a day task', () => {
    const before = { due_at: null, due_on: '2027-01-01', times_done: 2 }
    expect(reopenChanges(before)).toEqual({ status: 'open', due_on: '2027-01-01', times_done: 2 })
  })

  it('puts back the day it was last done, or that it never was', () => {
    expect(reopenChanges({ due_on: '2027-01-01', times_done: 1, last_done_on: '2026-12-28' })).toMatchObject({
      last_done_on: '2026-12-28',
    })
    expect(reopenChanges({ due_on: '2027-01-01', times_done: 0, last_done_on: null })).toMatchObject({
      last_done_on: null,
    })
  })

  it('never sends a null time, which would clear the block length', () => {
    expect(reopenChanges({ due_at: null })).toEqual({ status: 'open' })
  })
})
