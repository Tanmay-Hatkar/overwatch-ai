/**
 * UpcomingScreen.alarm.test.js — alarms on Upcoming (ADR-0050, ADR-0051): they
 * look like alarms, one that already rang isn't offered another day, and the
 * edit sheet turns one off.
 */
import { describe, it, expect, jest, beforeAll, afterAll, beforeEach } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

let mockTasks = []
jest.mock('../api', () => ({
  listCommitments: jest.fn(() => Promise.resolve(mockTasks)),
  updateCommitment: jest.fn(),
  createCommitment: jest.fn(),
  deleteCommitment: jest.fn(() => Promise.resolve(null)),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
  getCalendarConnection: jest.fn(() => Promise.resolve({ connected: false })),
  getFocusToday: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: jest.fn() }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))

import { Alert } from 'react-native'
import { deleteCommitment, updateCommitment } from '../api'
import UpcomingScreen from './UpcomingScreen'

const NOW = new Date(2026, 11, 30, 14, 0) // a Wednesday
const at = (day, h) => new Date(2026, 11, day, h).toISOString()
const alarm = (id, text, fields) => ({ id, text, kind: 'alarm', status: 'open', due_on: null, recurrence: 'none', ...fields })

beforeAll(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval',
      'clearInterval', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
      'requestIdleCallback', 'cancelIdleCallback', 'hrtime', 'performance',
    ],
  })
})
afterAll(() => jest.useRealTimers())
beforeEach(() => {
  jest.clearAllMocks()
  updateCommitment.mockImplementation((id, changes) => {
    mockTasks = mockTasks.map((t) => (t.id === id ? { ...t, ...changes } : t))
    return Promise.resolve(mockTasks.find((t) => t.id === id))
  })
})

async function open(tasks) {
  mockTasks = tasks
  const screen = await render(
    <NavigationContainer>
      <UpcomingScreen />
    </NavigationContainer>,
  )
  await waitFor(() => screen.getByText('Dec 28 – Jan 3'))
  await act(async () => {})
  return screen
}
const press = (node) => act(async () => fireEvent.press(node))

describe('alarms on Upcoming', () => {
  it('does not offer to move an alarm that already rang, only a task that slipped', async () => {
    const slipped = { ...alarm('t', 'Pay rent', { due_at: at(29, 9) }), kind: 'todo' }
    const screen = await open([alarm('a', 'Catch the bus', { due_at: at(29, 8) }), slipped])
    expect(screen.getByText('Catch the bus')).toBeTruthy()
    expect(screen.getAllByText('Alarm')).toHaveLength(1)
    expect(screen.getAllByText('Pick a day')).toHaveLength(1)
  })

  it('says a daily and a weekly one are alarms, with their times', async () => {
    const screen = await open([
      alarm('d', 'Wake up', { due_at: at(31, 6), recurrence: 'daily' }),
      alarm('w', 'Bins out', { due_at: at(31, 20), recurrence: 'weekly' }),
    ])
    expect(screen.getByText('Every day: Wake up (alarm, 6:00 AM)')).toBeTruthy()
    await press(screen.getByText('Next week'))
    expect(screen.getByText('Alarm · 8:00 PM · every week')).toBeTruthy()
  })

  it('turns one off from its sheet, so it is gone for good', async () => {
    const screen = await open([alarm('a', 'Catch the train', { due_at: at(31, 8), recurrence: 'weekly' })])
    await press(screen.getByLabelText('Edit Catch the train'))
    await press(screen.getByText('Turn off alarm'))
    expect(updateCommitment).toHaveBeenCalledWith('a', { status: 'abandoned' })
    await waitFor(() => expect(screen.queryByText('Catch the train')).toBeNull())
  })

  it('says so when turning one off fails', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    updateCommitment.mockRejectedValue(new Error('No connection.'))
    const screen = await open([alarm('a', 'Catch the train', { due_at: at(31, 8) })])
    await press(screen.getByLabelText('Edit Catch the train'))
    await press(screen.getByText('Turn off alarm'))
    expect(alert).toHaveBeenCalledWith("Couldn't turn it off", 'No connection.')
    expect(screen.getByText('Catch the train')).toBeTruthy()
  })

  it('asks about deleting an alarm, not a todo', async () => {
    const screen = await open([alarm('a', 'Catch the train', { due_at: at(31, 8) })])
    await press(screen.getByLabelText('Edit Catch the train'))
    await press(screen.getByText('Delete alarm'))
    expect(screen.getByText('Delete alarm?')).toBeTruthy()
    await press(screen.getByText('Delete'))
    expect(deleteCommitment).toHaveBeenCalledWith('a')
  })
})
