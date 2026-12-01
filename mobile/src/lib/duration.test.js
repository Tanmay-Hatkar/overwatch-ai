import { describe, it, expect } from '@jest/globals'
import { formatDuration, MAX_DURATION_MINUTES, parseDurationInput } from './duration'

describe('parseDurationInput', () => {
  it('accepts whole minutes within a day', () => {
    expect(parseDurationInput('90')).toBe(90)
    expect(parseDurationInput(' 45 ')).toBe(45)
    expect(parseDurationInput('1')).toBe(1)
    expect(parseDurationInput(String(MAX_DURATION_MINUTES))).toBe(MAX_DURATION_MINUTES)
  })

  it('returns null for empty, non-numeric, zero, or over-a-day input', () => {
    for (const bad of ['', '  ', 'abc', '1.5', '-30', '0', '1441', null, undefined]) {
      expect(parseDurationInput(bad)).toBeNull()
    }
  })
})

describe('formatDuration', () => {
  it('labels minutes and hours compactly', () => {
    expect(formatDuration(30)).toBe('30 min')
    expect(formatDuration(60)).toBe('1 hr')
    expect(formatDuration(90)).toBe('1.5 hr')
    expect(formatDuration(120)).toBe('2 hr')
    expect(formatDuration(100)).toBe('1 hr 40 min')
  })
})
