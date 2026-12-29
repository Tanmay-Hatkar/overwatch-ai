/**
 * phoneClock.test.js — every time in the app follows the phone's 12/24-hour
 * setting, whatever its language.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }))

import { requireOptionalNativeModule } from 'expo'
import { is24HourClock } from './phoneClock'
import { clockTime } from './today'

const at = (h, m) => new Date(2026, 11, 28, h, m)
const phoneSet = (value) => requireOptionalNativeModule.mockReturnValue({ is24HourClock: () => value })

describe('clockTime on the phone clock', () => {
  beforeEach(() => jest.clearAllMocks())

  it('shows a 24-hour clock as the status bar does, midnight included', () => {
    phoneSet(true)
    expect([at(21, 5), at(9, 5), at(0, 5)].map(clockTime)).toEqual(['21:05', '09:05', '00:05'])
  })

  it('shows a 12-hour clock with AM and PM', () => {
    phoneSet(false)
    expect(clockTime(at(21, 5)).replace(/\s/g, ' ')).toBe('9:05 PM')
    expect(clockTime(at(0, 5)).replace(/\s/g, ' ')).toBe('12:05 AM')
  })

  it('falls back to the language where the setting cannot be read', () => {
    const byLanguage = at(21, 5).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    requireOptionalNativeModule.mockReturnValue(null)
    expect(is24HourClock()).toBeNull()
    expect(clockTime(at(21, 5))).toBe(byLanguage)
    requireOptionalNativeModule.mockImplementation(() => {
      throw new Error('no module')
    })
    expect(clockTime(at(21, 5))).toBe(byLanguage)
  })
})
