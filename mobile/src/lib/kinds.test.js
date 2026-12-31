/**
 * kinds.test.js — commitment kinds' labels, icons and guard rule (ADR-0041).
 */
import { describe, it, expect } from '@jest/globals'
import { guardForKind, kindMeta, kindNoun, KINDS } from './kinds'

describe('kinds', () => {
  it('lists the kinds in picker order', () => {
    expect(KINDS.map((k) => k.value)).toEqual(['todo', 'meeting', 'event', 'reminder', 'alarm', 'focus', 'routine', 'follow_up'])
  })

  it('falls back to todo for a missing or unknown kind', () => {
    expect(kindMeta(undefined).value).toBe('todo')
    expect(kindMeta('errand').value).toBe('todo')
    expect(kindMeta('meeting')).toMatchObject({ label: 'Meeting', icon: 'people-outline' })
  })

  it('names a kind with its article', () => {
    expect(kindNoun('event')).toBe('an event')
    expect(kindNoun('focus')).toBe('a focus block')
  })

  it('guards a focus block, never a meeting, event, reminder, alarm or follow-up, and leaves the rest', () => {
    expect(guardForKind('focus')).toBe(true)
    expect(['meeting', 'event', 'reminder', 'alarm', 'follow_up'].map(guardForKind)).toEqual(Array(5).fill(false))
    expect(guardForKind('todo')).toBeNull()
    expect(guardForKind('routine')).toBeNull()
  })
})
