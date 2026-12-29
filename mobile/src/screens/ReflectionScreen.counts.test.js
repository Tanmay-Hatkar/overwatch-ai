/**
 * ReflectionScreen.counts.test.js — the "still open" and "let go" tiles say
 * what the list under the note shows, and follow it as items are finished,
 * moved or let go (ADR-0052), whatever number the saved note came with.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  getEveningReflection: jest.fn(),
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(),
}))
jest.mock('../lib/taskNudges', () => ({
  onTaskNudgesChanged: jest.fn(() => () => {}),
  refreshTaskNudges: jest.fn(() => Promise.resolve([])),
  stopTaskTimer: jest.fn(() => Promise.resolve()),
}))
jest.mock('../lib/focusGuard', () => ({ syncFocusPlan: jest.fn() }))

import { getEveningReflection, listCommitments, updateCommitment } from '../api'
import { onTaskNudgesChanged } from '../lib/taskNudges'
import ReflectionScreen from './ReflectionScreen'

const day = (offset) => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12).toISOString()
}
const invoice = { id: 'a', text: 'Send invoice', status: 'open', due_at: day(-1) }
const mom = { id: 'b', text: 'Call mom', status: 'open', due_at: day(0) }
const plants = { id: 'c', text: 'Water plants', status: 'open', due_at: null }
const dentist = { id: 'd', text: 'Dentist', status: 'open', due_at: day(4) }

beforeEach(() => {
  jest.clearAllMocks()
  getEveningReflection.mockResolvedValue({ content: 'A calm day.', done_count: 1, open_count: 7, abandoned_count: 0 })
  listCommitments.mockResolvedValue([invoice, mom, plants, dentist])
  updateCommitment.mockResolvedValue({})
})

async function renderReflection() {
  const screen = await render(
    <NavigationContainer>
      <ReflectionScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
  await screen.findByText('Send invoice')
  return screen
}

// What the phone's nudge module does on a notification answer or a refresh.
const taskChanged = () => act(async () => { onTaskNudgesChanged.mock.calls[0][0]() })

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

const press = (element) => act(async () => { fireEvent.press(element) })

describe('ReflectionScreen — counts', () => {
  it('counts the listed items, not later ones', async () => {
    const screen = await renderReflection()
    expect(screen.getByText('3 still open')).toBeTruthy()
    expect(screen.queryByText('Dentist')).toBeNull()
  })

  it('goes down on a move and on a let go, which counts as let go', async () => {
    const screen = await renderReflection()
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    expect(screen.getByText('2 still open')).toBeTruthy()
    expect(screen.queryByText('1 let go')).toBeNull()

    await press(screen.getByLabelText('Let Call mom go'))
    await press(screen.getByRole('button', { name: 'Let it go' }))
    expect(screen.getByText('1 still open')).toBeTruthy()
    expect(screen.getByText('1 let go')).toBeTruthy()
  })

  it('has no "still open" tile once the list is clear', async () => {
    listCommitments.mockResolvedValue([invoice, dentist])
    const screen = await renderReflection()
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    expect(screen.queryByText(/still open/)).toBeNull()
  })

  it('puts the counts back when a change was not saved', async () => {
    updateCommitment.mockRejectedValue(new TypeError('Network request failed'))
    const screen = await renderReflection()
    await press(screen.getByLabelText('Let Call mom go'))
    await press(screen.getByRole('button', { name: 'Let it go' }))
    expect(screen.getByText('3 still open')).toBeTruthy()
    expect(screen.queryByText('1 let go')).toBeNull()
  })

  it('follows a task finished from its notification while the screen is open', async () => {
    const screen = await renderReflection()
    listCommitments.mockResolvedValue([invoice, { ...mom, status: 'done' }, plants, dentist])
    getEveningReflection.mockResolvedValue({ content: 'Mom called.', done_count: 2, open_count: 2, abandoned_count: 0 })
    await taskChanged()
    expect(screen.getByText('2 still open')).toBeTruthy()
    expect(screen.getByText('2 done')).toBeTruthy()
  })

  it('keeps the note and list when a Done is tapped offline, and catches up on the next change', async () => {
    const screen = await renderReflection()
    const offline = new TypeError('Network request failed')
    getEveningReflection.mockRejectedValue(offline)
    listCommitments.mockRejectedValue(offline)
    await taskChanged()
    expect(screen.getByText('A calm day.')).toBeTruthy()
    expect(screen.getByText('3 still open')).toBeTruthy()
    expect(screen.getByText('Call mom')).toBeTruthy()
    expect(screen.queryByText('Network request failed')).toBeNull()

    getEveningReflection.mockResolvedValue({ content: 'Mom called.', done_count: 2, open_count: 2, abandoned_count: 0 })
    listCommitments.mockResolvedValue([invoice, { ...mom, status: 'done' }, plants, dentist])
    await taskChanged()
    expect(screen.getByText('Mom called.')).toBeTruthy()
    expect(screen.getByText('2 still open')).toBeTruthy()
  })

  it('shows the error when the first load fails, then the note once a reload works', async () => {
    getEveningReflection.mockRejectedValueOnce(new TypeError('Network request failed'))
    const screen = await render(
      <NavigationContainer>
        <ReflectionScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )
    expect(await screen.findByText('Network request failed')).toBeTruthy()
    await taskChanged()
    expect(screen.getByText('A calm day.')).toBeTruthy()
    expect(screen.queryByText('Network request failed')).toBeNull()
  })

  it('ignores a slow older note that arrives after a newer one', async () => {
    const screen = await renderReflection()
    const slow = deferred()
    getEveningReflection.mockReturnValueOnce(slow.promise)
    await taskChanged()
    getEveningReflection.mockResolvedValue({ content: 'Mom called.', done_count: 2, open_count: 2, abandoned_count: 0 })
    await taskChanged()
    await act(async () => { slow.resolve({ content: 'Before the Done.', done_count: 1, open_count: 3, abandoned_count: 0 }) })
    expect(screen.getByText('Mom called.')).toBeTruthy()
    expect(screen.getByText('2 done')).toBeTruthy()
  })

  it('keeps a moved item off and still shows a Done when both overlap a list load', async () => {
    const screen = await renderReflection()
    const slow = deferred()
    listCommitments.mockReturnValueOnce(slow.promise)
    await taskChanged()
    const momDone = { ...mom, status: 'done' }
    listCommitments.mockResolvedValue([{ ...invoice, due_at: day(1) }, momDone, plants, dentist])
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    await act(async () => { slow.resolve([invoice, momDone, plants, dentist]) })
    expect(screen.queryByText('Send invoice')).toBeNull()
    expect(screen.queryByText('Call mom')).toBeNull()
    expect(screen.getByText('1 still open')).toBeTruthy()
  })

  it.each([
    ['saved', () => Promise.resolve({}), 1],
    ['refused', () => Promise.reject(new TypeError('Network request failed')), 0],
  ])('counts a Done whose note was loading when a let go was %s', async (_, answer, letGo) => {
    const screen = await renderReflection()
    const slow = deferred()
    getEveningReflection.mockReturnValueOnce(slow.promise)
    await taskChanged()
    getEveningReflection.mockResolvedValue({ content: 'Mom called.', done_count: 2, open_count: 1, abandoned_count: letGo })
    updateCommitment.mockImplementation(answer)
    await press(screen.getByLabelText('Let Send invoice go'))
    await press(screen.getByRole('button', { name: 'Let it go' }))
    await act(async () => { slow.resolve({ content: 'Before.', done_count: 2, open_count: 2, abandoned_count: 0 }) })
    expect(screen.getByText('Mom called.')).toBeTruthy()
    expect(screen.getByText('2 done')).toBeTruthy()
    expect(screen.queryAllByText('1 let go')).toHaveLength(letGo)
  })

  it('waits for every change to save before reloading what they overlapped', async () => {
    const screen = await renderReflection()
    let server = [invoice, mom, plants, dentist]
    listCommitments.mockImplementation(async () => server)
    const saves = { a: deferred(), b: deferred() }
    updateCommitment.mockImplementation((id) => saves[id].promise)
    const save = (id) => act(async () => {
      server = server.map((c) => (c.id === id ? { ...c, due_at: day(1) } : c))
      saves[id].resolve({})
    })
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    await press(screen.getByLabelText('Move Call mom to tomorrow'))
    await taskChanged()
    await save('a')
    expect(screen.getByText('1 still open')).toBeTruthy()
    server = server.map((c) => (c.id === 'c' ? { ...c, status: 'done' } : c))
    await save('b')
    expect(screen.queryByText(/still open/)).toBeNull()
  })

  it('does not reload after a change when nothing was loading', async () => {
    const screen = await renderReflection()
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    await press(screen.getByLabelText('Let Call mom go'))
    await press(screen.getByRole('button', { name: 'Let it go' }))
    expect(getEveningReflection).toHaveBeenCalledTimes(1)
    expect(listCommitments).toHaveBeenCalledTimes(1)
  })

  it("falls back to the note's number when the list can't load", async () => {
    listCommitments.mockRejectedValue(new TypeError('Network request failed'))
    const screen = await render(
      <NavigationContainer>
        <ReflectionScreen navigation={{ navigate: jest.fn() }} />
      </NavigationContainer>,
    )
    expect(await screen.findByText('7 still open')).toBeTruthy()
  })
})
