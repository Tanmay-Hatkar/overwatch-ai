/**
 * chatReceipts.test.js — the receipts under chat replies, and which ones
 * can be undone.
 */
import { describe, it, expect } from '@jest/globals'
import { commitmentDetail, mergeReceipts, receiptFor } from './chatReceipts'
import { clockTime } from './today'

const NOW = new Date(2026, 9, 13, 14, 0)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 13 + dayOffset, h, m)

describe('receiptFor', () => {
  it('offers Undo for a todo chat just added', () => {
    const r = receiptFor({ intent: 'add_commitment', commitment: { id: 'c1', text: 'Call mom' } }, NOW)
    expect(r).toMatchObject({ kind: 'added', title: 'Added: Call mom', detail: null })
    expect(r.undo).toEqual({ id: 'c1' })
  })

  it('has no Undo for an update or a new goal, which it cannot reverse exactly', () => {
    const updated = receiptFor({ intent: 'modify_commitment', commitment: { id: 'c1', text: 'Finish the deck' } }, NOW)
    expect(updated).toMatchObject({ kind: 'updated', title: 'Updated: Finish the deck', undo: null })
    const goal = receiptFor({ intent: 'add_goal', goal: { id: 'g1', text: 'Gym', target_count: 4 } }, NOW)
    expect(goal).toMatchObject({ title: 'Weekly goal: Gym', detail: '4 a week', undo: null })
  })

  it('shows logged progress with a ring fraction and no Undo (the backend removes the latest log, not this one)', () => {
    const r = receiptFor(
      { intent: 'log_goal', goal: { id: 'g1', text: 'Job applications', done_this_week: 6, target_count: 10 } },
      NOW,
    )
    expect(r).toMatchObject({ title: 'Job applications', detail: '6 of 10 this week', progress: 0.6 })
    expect(r.undo).toBeNull()
  })

  it('is null for a reply that changed nothing', () => {
    expect(receiptFor({ intent: 'clarify', reply: 'What time?' }, NOW)).toBeNull()
    expect(receiptFor({ intent: 'add_commitment', commitment: null }, NOW)).toBeNull()
  })
})

describe('mergeReceipts', () => {
  const receipt = (title) => ({ title, undo: null })

  it('puts each receipt back on the matching reply, in order, keeping its Undo state', () => {
    const local = [
      { role: 'user', content: 'gym at 7' },
      { role: 'assistant', content: 'Got it.', receipt: { ...receipt('Added: Gym'), undoState: 'done' } },
      { role: 'user', content: 'call mom at 3' },
      { role: 'assistant', content: 'Got it.', receipt: receipt('Added: Call mom') },
    ]
    const server = [
      { role: 'assistant', content: 'Morning!' },
      { role: 'user', content: 'gym at 7' },
      { role: 'assistant', content: 'Got it.' },
      { role: 'user', content: 'call mom at 3' },
      { role: 'assistant', content: 'Got it.' },
      { role: 'assistant', content: 'Still on for the gym?' },
    ]
    const merged = mergeReceipts(server, local)
    expect(merged.map((t) => t.receipt?.title)).toEqual([
      undefined,
      undefined,
      'Added: Gym',
      undefined,
      'Added: Call mom',
      undefined,
    ])
    expect(merged[2].receipt.undoState).toBe('done')
  })

  it('keeps a receipt off an older reply with the same text', () => {
    const local = [
      { id: 'old', role: 'assistant', content: 'Got it.' },
      { id: 'u1', role: 'user', content: 'gym at 7' },
      { id: 'new', role: 'assistant', content: 'Got it.', receipt: receipt('Added: Gym') },
    ]
    const server = [
      { id: 's1', role: 'assistant', content: 'Got it.' },
      { id: 's2', role: 'user', content: 'gym at 7' },
      { id: 's3', role: 'assistant', content: 'Got it.' },
      { id: 's4', role: 'assistant', content: 'Still on for the gym?' },
    ]
    const merged = mergeReceipts(server, local)
    expect(merged.map((t) => t.receipt?.title)).toEqual([undefined, undefined, 'Added: Gym', undefined])
    expect(merged.map((t) => t.id)).toEqual(['old', 's2', 'new', 's4'])
  })

  it('drops a receipt whose reply is no longer in the history', () => {
    const local = [{ role: 'assistant', content: 'Got it.', receipt: receipt('Added: Gym') }]
    const server = [{ role: 'assistant', content: 'Something else.' }]
    expect(mergeReceipts(server, local)).toEqual(server)
  })
})

describe('commitmentDetail', () => {
  it('reads the span and guard for a block today, and the weekday for another day', () => {
    const block = { due_at: at(19).toISOString(), duration_minutes: 90, focus: true }
    expect(commitmentDetail(block, NOW)).toBe(`${clockTime(at(19))} – ${clockTime(at(20, 30))} · Guarded`)
    const tomorrow = { due_at: at(15, 0, 1).toISOString() }
    expect(commitmentDetail(tomorrow, NOW)).toBe(
      `${at(15, 0, 1).toLocaleDateString([], { weekday: 'short' })} ${clockTime(at(15, 0, 1))}`,
    )
  })
})
