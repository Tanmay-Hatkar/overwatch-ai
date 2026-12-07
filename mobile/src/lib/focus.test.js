import { dailyNoteFor, firstNameOf, greetingFor, relativeTime } from './focus'

const NOW = new Date('2026-10-09T20:00:00')

describe('relativeTime', () => {
  const plus = (min) => new Date(NOW.getTime() + min * 60000)
  it.each([
    [0, 'now'],
    [48, 'in 48 min'],
    [120, 'in 2 hr'],
    [90, 'in 1 hr 30 min'],
    [200, 'in 3 hr'],
    [-20, '20 min ago'],
    [-180, '3 hr ago'],
  ])('%i minutes → %s', (min, expected) => {
    expect(relativeTime(plus(min), NOW)).toBe(expected)
  })
})

describe('greetingFor', () => {
  const atHour = (h) => new Date(2026, 9, 9, h)
  it.each([
    [2, 'Still up'],
    [8, 'Good morning'],
    [13, 'Good afternoon'],
    [20, 'Good evening'],
  ])('%i:00 → %s', (h, expected) => {
    expect(greetingFor(atHour(h))).toBe(expected)
  })
})

describe('firstNameOf', () => {
  it('uses the first word of the display name', () => {
    expect(firstNameOf({ name: 'Tanmay Hatkar', email: 't@example.com' })).toBe('Tanmay')
  })
  it('falls back to the email local part', () => {
    expect(firstNameOf({ email: 'demo@example.com' })).toBe('demo')
  })
  it('returns empty string with no user', () => {
    expect(firstNameOf(null)).toBe('')
  })
})

describe('dailyNoteFor', () => {
  const at = (h) => new Date(2026, 9, 9, h, 0)
  it.each([
    [3, 'evening'],
    [5, 'morning'],
    [9, 'morning'],
    [14, 'morning'],
    [15, 'evening'],
    [22, 'evening'],
  ])('%i:00 → %s', (h, expected) => {
    expect(dailyNoteFor(at(h))).toBe(expected)
  })
})
