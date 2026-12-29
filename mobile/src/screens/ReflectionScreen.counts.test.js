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
    await act(async () => { onTaskNudgesChanged.mock.calls[0][0]() })
    expect(screen.getByText('2 still open')).toBeTruthy()
    expect(screen.getByText('2 done')).toBeTruthy()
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
