/**
 * previewBackend.test.js — the in-memory API the web preview answers from
 * (ADR-0030). Pure: no network, no native modules.
 */
import { describe, it, expect, beforeEach } from '@jest/globals'
import { PreviewBackend } from './previewBackend'
import { PREVIEW_CHAT_REPLY, SAMPLE_USER_ID } from './sampleData'

// A Wednesday at 10:07 local time: 5 days left in the week, no check-in yet.
const NOW = new Date(2026, 11, 2, 10, 7)

let backend
beforeEach(() => {
  backend = new PreviewBackend(() => NOW)
})

const json = (body) => ({ body: JSON.stringify(body) })

describe('PreviewBackend — auth', () => {
  it('answers /auth/me with the sample user', async () => {
    const user = await backend.handle('/auth/me')
    expect(user.id).toBe(SAMPLE_USER_ID)
    expect(user.name).toBe('Preview')
  })

  it('treats logout as a no-op', async () => {
    expect(await backend.handle('/auth/logout', { method: 'POST' })).toBeNull()
  })
})

describe('PreviewBackend — commitments', () => {
  it('lists sample commitments and filters by status', async () => {
    const all = await backend.handle('/commitments')
    const done = await backend.handle('/commitments?status_filter=done')
    expect(all.length).toBeGreaterThan(done.length)
    expect(done.every((c) => c.status === 'done')).toBe(true)
  })

  it('creates, updates and deletes in memory', async () => {
    const created = await backend.handle('/commitments', {
      method: 'POST',
      ...json({ text: 'Water the plants', due_at: null, duration_minutes: null, focus: false }),
    })
    expect(created).toMatchObject({ text: 'Water the plants', status: 'open' })

    const updated = await backend.handle(`/commitments/${created.id}`, { method: 'PATCH', ...json({ status: 'done' }) })
    expect(updated.status).toBe('done')

    await backend.handle(`/commitments/${created.id}`, { method: 'DELETE' })
    const ids = (await backend.handle('/commitments')).map((c) => c.id)
    expect(ids).not.toContain(created.id)
  })

  it('returns copies, so callers cannot mutate the store by accident', async () => {
    const [first] = await backend.handle('/commitments')
    first.text = 'changed'
    const [again] = await backend.handle('/commitments')
    expect(again.text).not.toBe('changed')
  })

  it('reset() throws away preview changes', async () => {
    const before = (await backend.handle('/commitments')).length
    await backend.handle('/commitments', { method: 'POST', ...json({ text: 'x' }) })
    backend.reset()
    expect((await backend.handle('/commitments')).length).toBe(before)
  })
})

describe('PreviewBackend — goals', () => {
  it('logs, undoes and reaches the target', async () => {
    const goals = await backend.handle('/goals?timezone=UTC')
    const reading = goals.find((g) => g.text === 'Read before bed')
    expect(reading).toMatchObject({ done_this_week: 2, remaining: 3, state: 'in_progress' })

    const logged = await backend.handle(`/goals/${reading.id}/log?timezone=UTC`, { method: 'POST', ...json({ amount: 3 }) })
    expect(logged).toMatchObject({ done_this_week: 5, remaining: 0, state: 'met' })

    const undone = await backend.handle(`/goals/${reading.id}/log?timezone=UTC`, { method: 'DELETE' })
    expect(undone).toMatchObject({ done_this_week: 4, state: 'in_progress' })
  })

  it('settles a week the user calls good', async () => {
    const [goal] = await backend.handle('/goals')
    const settled = await backend.handle(`/goals/${goal.id}/week-decision`, {
      method: 'POST',
      ...json({ decision: 'call_it_good' }),
    })
    expect(settled.state).toBe('settled')
  })

  it('creates, edits and deletes a goal', async () => {
    const created = await backend.handle('/goals', { method: 'POST', ...json({ text: 'Meditate', target_count: 3 }) })
    expect(created).toMatchObject({ text: 'Meditate', done_this_week: 0, remaining: 3 })

    const edited = await backend.handle(`/goals/${created.id}`, { method: 'PATCH', ...json({ target_count: 2 }) })
    expect(edited.remaining).toBe(2)

    await backend.handle(`/goals/${created.id}`, { method: 'DELETE' })
    expect((await backend.handle('/goals')).map((g) => g.id)).not.toContain(created.id)
  })
})

describe('PreviewBackend — chat, brief, reflection', () => {
  it('has sample history and answers every message with the preview reply', async () => {
    expect((await backend.handle('/chat/history?limit=50')).length).toBeGreaterThan(0)

    const result = await backend.handle('/chat', { method: 'POST', ...json({ message: 'gym at 6', history: [] }) })
    expect(result).toMatchObject({ reply: PREVIEW_CHAT_REPLY, intent: 'general', commitment: null })

    const history = await backend.handle('/chat/history')
    expect(history.slice(-2).map((t) => t.content)).toEqual(['gym at 6', PREVIEW_CHAT_REPLY])
  })

  it('clears chat history', async () => {
    await backend.handle('/chat/history', { method: 'DELETE' })
    expect(await backend.handle('/chat/history')).toEqual([])
  })

  it('serves the morning brief and evening reflection', async () => {
    const brief = await backend.handle('/briefings/today?timezone=UTC')
    const reflection = await backend.handle('/reflections/today?force_regenerate=true')
    expect(brief.content).toMatch(/pitch deck/)
    expect(reflection.content).toMatch(/flights/)
  })
})

describe('PreviewBackend — unknown routes', () => {
  it('rejects with a 404 instead of guessing', async () => {
    await expect(backend.handle('/focus/rules')).rejects.toMatchObject({ status: 404 })
    await expect(backend.handle('/commitments/nope', { method: 'PATCH', body: '{}' })).rejects.toMatchObject({
      status: 404,
    })
  })
})
