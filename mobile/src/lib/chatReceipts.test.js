/**
 * chatReceipts.test.js — the receipts under chat replies, and which ones
 * can be undone.
 */
import { describe, it, expect } from '@jest/globals'
import { closeReceipt, commitmentDetail, mergeReceipts, planReceipt, receiptFor, quickPlanFor } from './chatReceipts'
import { clockTime } from './today'

const NOW = new Date(2026, 9, 13, 14, 0)
const at = (h, m = 0, dayOffset = 0) => new Date(2026, 9, 13 + dayOffset, h, m)

describe('receiptFor', () => {
  it('offers Undo for a todo chat just added', () => {
    const r = receiptFor({ intent: 'add_commitment', commitment: { id: 'c1', text: 'Call mom' } }, NOW)
    expect(r).toMatchObject({ kind: 'added', title: 'Added a todo: Call mom', detail: null })
    expect(r.undo).toEqual({ id: 'c1' })
  })

  it("names and shows the added item's kind", () => {
    const meeting = { id: 'c1', text: 'Meeting with Sam', kind: 'meeting', due_at: at(15, 0, 4).toISOString() }
    const r = receiptFor({ intent: 'add_commitment', commitment: meeting }, NOW)
    expect(r).toMatchObject({ title: 'Added a meeting: Meeting with Sam', icon: 'people-outline' })
    const reminder = receiptFor(
      { intent: 'add_commitment', commitment: { id: 'c2', text: 'Call mom', kind: 'reminder' } },
      NOW,
    )
    expect(reminder).toMatchObject({ title: 'Added a reminder: Call mom', icon: 'notifications-outline' })
    const guarded = receiptFor(
      { intent: 'add_commitment', commitment: { id: 'c3', text: 'Write', kind: 'focus', focus: true } },
      NOW,
    )
    expect(guarded).toMatchObject({ title: 'Added a focus block: Write', icon: 'shield' })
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

  it('sums up a locked-in day plan, with an Undo that takes every block back', () => {
    const lockedIn = {
      created: [
        { id: 'c2', text: 'Gym', due_at: at(18).toISOString(), duration_minutes: 60 },
        { id: 'c1', text: 'Write', due_at: at(15).toISOString(), duration_minutes: 90 },
      ],
      scheduled: [{ id: 'c3', text: 'Renew passport', due_at: at(16, 30).toISOString(), duration_minutes: 30 }],
      skipped: 0,
    }
    const r = receiptFor({ intent: 'confirm_plan', locked_in: lockedIn }, NOW)
    expect(r).toMatchObject({ kind: 'planned', icon: 'calendar', title: 'Locked in: 3 blocks' })
    expect(r.detail).toBe(`${clockTime(at(15))} – ${clockTime(at(19))}`)
    expect(r.undo).toEqual({ ids: ['c2', 'c1'], unschedule: ['c3'] })
  })

  it('has no receipt for a lock-in that saved nothing, and names the day when it is not today', () => {
    expect(receiptFor({ intent: 'confirm_plan', locked_in: { created: [], scheduled: [], skipped: 2 } }, NOW)).toBeNull()
    const one = planReceipt({ created: [{ id: 'c1', text: 'Write', due_at: at(9, 0, 1).toISOString() }] }, NOW)
    expect(one.title).toBe('Locked in: 1 block')
    expect(one.detail.startsWith(at(9, 0, 1).toLocaleDateString([], { weekday: 'short' }))).toBe(true)
  })

  it('is null for a reply that changed nothing', () => {
    expect(receiptFor({ intent: 'clarify', reply: 'What time?' }, NOW)).toBeNull()
    expect(receiptFor({ intent: 'add_commitment', commitment: null }, NOW)).toBeNull()
  })
})

describe('closeReceipt', () => {
  it('reopens a finished todo at the time it had', () => {
    const report = { id: 'c1', text: 'Finish the report', kind: 'todo', due_at: at(17, 0, 2).toISOString() }
    const r = receiptFor({ intent: 'close_commitment', close_action: 'done', closed: [report] }, NOW)
    expect(r).toMatchObject({ kind: 'closed', title: 'Done: Finish the report', icon: 'checkmark-circle-outline' })
    expect(r.detail).toBe(commitmentDetail(report, NOW))
    expect(r.undo).toEqual({ reopen: [{ id: 'c1', due_at: report.due_at }] })
  })

  it('reopens a dropped meeting, and an untimed one with no time', () => {
    const meeting = { id: 'c2', text: 'Meeting with Sam', kind: 'meeting', due_at: at(15, 0, 4).toISOString() }
    const r = closeReceipt([meeting, { id: 'c3', text: 'Call mom' }], 'abandoned', NOW)
    expect(r).toMatchObject({ title: 'Dropped: Meeting with Sam, Call mom', icon: 'close-circle-outline', detail: null })
    expect(r.undo).toEqual({
      reopen: [
        { id: 'c2', due_at: meeting.due_at },
        { id: 'c3', due_at: null },
      ],
    })
  })

  it('has no Undo for a delete, which is permanent', () => {
    const r = closeReceipt([{ id: 'c4', text: 'Do laundry' }], 'deleted', NOW)
    expect(r).toMatchObject({ title: 'Deleted: Do laundry', icon: 'trash-outline', undo: null })
  })

  it('is null when nothing closed or the action is unknown', () => {
    expect(receiptFor({ intent: 'close_commitment', close_action: 'done', closed: null }, NOW)).toBeNull()
    expect(closeReceipt([], 'done', NOW)).toBeNull()
    expect(closeReceipt([{ id: 'c1', text: 'X' }], 'archived', NOW)).toBeNull()
  })
})

describe('mergeReceipts', () => {
  const receipt = (title) => ({ title, undo: null })

  it('keeps a day plan and its lock-in state on the reply it came with', () => {
    const plan = [{ text: 'Gym', start: at(18).toISOString(), duration_minutes: 60, kind: 'task' }]
    const local = [{ id: 'l1', role: 'assistant', content: 'One block. Lock it in?', plan, planState: 'locked' }]
    const merged = mergeReceipts([{ role: 'assistant', content: 'One block. Lock it in?' }], local)
    expect(merged[0]).toMatchObject({ id: 'l1', plan, planState: 'locked' })
  })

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

describe('day tasks (ADR-0049)', () => {
  const now = new Date(2026, 11, 28, 10, 0)
  const followUp = {
    id: 'f1',
    text: 'Follow up with Acme',
    kind: 'follow_up',
    due_at: null,
    due_on: '2027-01-01',
    repeat_every_days: 4,
    times_done: 2,
    last_done_on: '2026-12-28',
  }

  it('says the day and how often, with no clock time', () => {
    const receipt = receiptFor({ intent: 'add_commitment', commitment: followUp }, now)
    expect(receipt.title).toBe('Added a follow-up: Follow up with Acme')
    expect(receipt.detail).toMatch(/Jan 1.* · every 4 days$/)
    expect(receipt.detail).not.toMatch(/\d:\d/)
  })

  it('undoing a finish puts back the count of a timed weekly one, and a one-off is unchanged', () => {
    const due = new Date(2027, 0, 4, 10, 0).toISOString()
    const weekly = { id: 'w1', text: 'x', due_at: due, due_on: null, recurrence: 'weekly', times_done: 0, last_done_on: null }
    const oneOff = { ...weekly, id: 'o1', recurrence: 'none' }
    const closed = [weekly, oneOff]
    const receipt = receiptFor({ intent: 'close_commitment', close_action: 'done', closed }, now)
    expect(receipt.undo.reopen).toEqual([
      { id: 'w1', due_at: due, due_on: null, times_done: 0, last_done_on: null },
      { id: 'o1', due_at: due },
    ])
  })

  it('undoing a close puts back the day and the count', () => {
    const receipt = receiptFor({ intent: 'close_commitment', close_action: 'abandoned', closed: [followUp] }, now)
    expect(receipt.undo).toEqual({
      reopen: [{ id: 'f1', due_at: null, due_on: '2027-01-01', times_done: 2, last_done_on: '2026-12-28' }],
    })
  })
})

describe('quickPlanFor (ADR-0044)', () => {
  const NOW = new Date(2026, 11, 21, 15, 0)

  it('asks when and how long for a task chat added with no time', () => {
    expect(quickPlanFor({ id: 'c1', due_at: null }, NOW)).toEqual({ id: 'c1', needsWhen: true, needsLength: true })
  })

  it('asks when again for a "today" saved at a time already gone', () => {
    const nineAm = new Date(2026, 11, 21, 9, 0).toISOString()
    expect(quickPlanFor({ id: 'c1', due_at: nineAm, duration_minutes: 60 }, NOW)).toEqual({
      id: 'c1',
      needsWhen: true,
      needsLength: false,
    })
  })

  it('asks only how long for a task with a time ahead', () => {
    const sixPm = new Date(2026, 11, 21, 18, 0).toISOString()
    expect(quickPlanFor({ id: 'c1', due_at: sixPm }, NOW)).toEqual({ id: 'c1', needsWhen: false, needsLength: true })
  })

  it('asks nothing for a timed task with a length, or a routine', () => {
    const sixPm = new Date(2026, 11, 21, 18, 0).toISOString()
    expect(quickPlanFor({ id: 'c1', due_at: sixPm, duration_minutes: 30 }, NOW)).toBeNull()
    expect(quickPlanFor({ id: 'c1', due_at: null, recurrence: 'daily' }, NOW)).toBeNull()
  })

  it('asks nothing for a follow-up on a day (ADR-0049)', () => {
    expect(quickPlanFor({ id: 'c1', kind: 'follow_up', due_at: null, due_on: '2026-12-25' }, NOW)).toBeNull()
  })

  it('rides on the added receipt', () => {
    const r = receiptFor({ intent: 'add_commitment', commitment: { id: 'c1', text: 'XYZ', due_at: null } }, NOW)
    expect(r.quickPlan).toEqual({ id: 'c1', needsWhen: true, needsLength: true })
  })
})
