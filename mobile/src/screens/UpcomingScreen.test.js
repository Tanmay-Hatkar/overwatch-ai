/**
 * UpcomingScreen.test.js — looking around the three weeks, moving what slipped
 * and undoing it (ADR-0051). The fake API keeps the tasks, and a time and a
 * day exclusive like the server, so Undo is checked against what is stored.
 */
import { describe, it, expect, jest, beforeAll, afterAll, beforeEach } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native'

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

import { getCalendarConnection, getTodayCalendarEvents, updateCommitment } from '../api'
import { syncCommitmentReminders } from '../lib/notifications'
import UpcomingScreen from './UpcomingScreen'

const NOW = new Date(2026, 11, 30, 14, 0) // a Wednesday
const at = (day, h) => new Date(2026, 11, day, h).toISOString()
const task = (id, text, fields) => ({ id, text, kind: 'todo', status: 'open', due_at: null, due_on: null, recurrence: 'none', ...fields })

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
    const cleared = changes.due_at ? { due_on: null } : changes.due_on ? { due_at: null } : {}
    mockTasks = mockTasks.map((t) => (t.id === id ? { ...t, ...changes, ...cleared } : t))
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

describe('UpcomingScreen', () => {
  it('opens on this week, and says so in one line when a week is empty', async () => {
    const screen = await open([])
    expect(screen.getByText('Nothing planned this week.')).toBeTruthy()
    await press(screen.getByText('Last week'))
    expect(screen.getByText('Nothing to show from last week.')).toBeTruthy()
    await press(screen.getByText('Next week'))
    expect(screen.getByText('Nothing planned next week.')).toBeTruthy()
    expect(screen.getByText('Jan 4 – Jan 10')).toBeTruthy()
  })

  it('says nothing else is planned when a week has only a daily task', async () => {
    const screen = await open([task('r', 'Morning run', { recurrence: 'daily' })])
    expect(screen.getByText('Every day: Morning run')).toBeTruthy()
    expect(screen.getByText('Nothing else planned this week.')).toBeTruthy()
    expect(screen.queryByText('Nothing planned this week.')).toBeNull()
    await press(screen.getByText('Next week'))
    expect(screen.getByText('Every day: Morning run')).toBeTruthy()
    expect(screen.getByText('Nothing else planned next week.')).toBeTruthy()
    expect(screen.queryByText('Nothing planned next week.')).toBeNull()
    await press(screen.getByText('Last week'))
    expect(screen.queryByText('Every day: Morning run')).toBeNull()
    expect(screen.getByText('Nothing to show from last week.')).toBeTruthy()
  })

  const MAY_MISS = 'Finished repeating tasks may not be listed here yet.'
  it.each([
    ['daily', { due_at: at(31, 7), recurrence: 'daily' }],
    ['weekly', { due_at: at(31, 7), recurrence: 'weekly' }],
    ['every-N-days', { due_on: '2026-12-31', recurrence: 'every_n_days', repeat_every_days: 3, last_done_on: '2026-12-28' }],
  ])('says on an empty Last week that finishes of a %s task may be missing', async (_, fields) => {
    const screen = await open([task('r', 'Water plants', fields)])
    expect(screen.queryByText(MAY_MISS)).toBeNull()
    await press(screen.getByText('Last week'))
    expect(screen.getByText('Nothing to show from last week.')).toBeTruthy()
    expect(screen.getByText(MAY_MISS)).toBeTruthy()
    await press(screen.getByText('Next week'))
    expect(screen.queryByText(MAY_MISS)).toBeNull()
  })

  it('says so under a Last week with days too, but only when something repeats', async () => {
    const done = task('d', 'Plan dinner', { due_at: at(22, 18), status: 'done' })
    const plain = await open([done, task('x', 'Old habit', { recurrence: 'daily', status: 'abandoned' })])
    await press(plain.getByText('Last week'))
    expect(plain.getByText('Plan dinner')).toBeTruthy()
    expect(plain.queryByText(MAY_MISS)).toBeNull()
    await plain.unmount()

    const repeating = await open([done, task('w', 'Review', { due_at: at(31, 9), recurrence: 'weekly' })])
    await press(repeating.getByText('Last week'))
    expect(repeating.getByText('Plan dinner')).toBeTruthy()
    expect(repeating.getByText(MAY_MISS)).toBeTruthy()
    expect(repeating.queryByText('Nothing to show from last week.')).toBeNull()
  })

  it('moves a missed follow-up to a day with no time, and Undo puts it back', async () => {
    const followUp = task('f1', 'Follow up with Acme', { kind: 'follow_up', due_on: '2026-12-23', recurrence: 'every_n_days', repeat_every_days: 4 })
    const screen = await open([followUp, task('d', 'Plan dinner', { due_at: at(22, 18), status: 'done' })])
    await press(screen.getByText('Last week'))
    expect(screen.getByText('Tuesday')).toBeTruthy()
    expect(screen.queryByLabelText('Move Plan dinner to today')).toBeNull()

    await press(screen.getByLabelText('Move Follow up with Acme to tomorrow'))
    expect(updateCommitment).toHaveBeenLastCalledWith('f1', { due_on: '2026-12-31' })
    expect(screen.getByText('Moved to tomorrow')).toBeTruthy()
    expect(screen.queryByText('Follow up with Acme')).toBeNull()
    expect(syncCommitmentReminders).toHaveBeenCalledTimes(2) // on opening, and after the move

    await press(screen.getByLabelText('Undo'))
    expect(mockTasks[0]).toEqual(followUp)
    expect(screen.getByText('Follow up with Acme')).toBeTruthy()
    expect(screen.queryByLabelText('Undo')).toBeNull()
  })

  it('offers a task with no day once, picks a day for it, and Undo makes it dayless again', async () => {
    const loose = task('l', 'Fix the bike', { duration_minutes: 30 })
    const screen = await open([loose])
    await press(screen.getByText('Next week'))
    expect(screen.queryByText('Needs a day')).toBeNull()
    await press(screen.getByText('This week'))
    await press(screen.getByLabelText('Pick a day for Fix the bike'))
    expect(screen.queryByLabelText('Tuesday, December 29')).toBeNull() // gone already
    await press(screen.getByLabelText('Sunday, January 10'))
    expect(new Date(mockTasks[0].due_at)).toEqual(new Date(2027, 0, 10, 9, 0))

    await press(screen.getByLabelText('Undo'))
    expect(updateCommitment.mock.calls.slice(1)).toEqual([['l', { due_at: null }], ['l', { duration_minutes: 30 }]])
    expect(screen.getByText('Needs a day')).toBeTruthy()
  })

  it('keeps the task and offers no Undo when a move fails', async () => {
    const { Alert } = require('react-native')
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    updateCommitment.mockRejectedValue(new Error('offline'))
    const screen = await open([task('m', 'Send invoice', { due_at: at(29, 9) })])
    await press(screen.getByLabelText('Move Send invoice to today'))
    expect(alert).toHaveBeenCalledWith("Couldn't save", 'offline')
    expect(screen.queryByLabelText('Undo')).toBeNull()
    expect(screen.getByText('Send invoice')).toBeTruthy()
    alert.mockRestore()
  })

  it('opens the edit sheet from a task, and ticks one off', async () => {
    const screen = await open([task('m', 'Send invoice', { due_at: at(31, 9) })])
    await press(screen.getByLabelText('Edit Send invoice'))
    expect(screen.getByDisplayValue('Send invoice')).toBeTruthy()
    await press(screen.getByText('Cancel'))
    await press(screen.getByLabelText('Mark Send invoice done'))
    expect(updateCommitment).toHaveBeenLastCalledWith('m', { status: 'done' })
  })

  it('shows a ticked weekly task again on next week, where the server moved it', async () => {
    const screen = await open([task('w', 'Water plants', { due_at: at(30, 16), recurrence: 'weekly' })])
    updateCommitment.mockImplementationOnce(() => {
      mockTasks = [{ ...mockTasks[0], due_at: new Date(2027, 0, 6, 16).toISOString() }]
      return Promise.resolve(mockTasks[0])
    })
    await press(screen.getByLabelText('Mark Water plants done'))
    await press(screen.getByText('Next week'))
    expect(screen.getByText('Water plants')).toBeTruthy()
    expect(screen.getByText('Wednesday')).toBeTruthy()
  })

  it('shows a ticked every-N-days task as done today and open on its next day', async () => {
    const screen = await open([task('f', 'Call Acme', { due_on: '2026-12-30', recurrence: 'every_n_days', repeat_every_days: 3, last_done_on: null })])
    updateCommitment.mockImplementationOnce(() => {
      mockTasks = [{ ...mockTasks[0], due_on: '2027-01-02', last_done_on: '2026-12-30' }]
      return Promise.resolve(mockTasks[0])
    })
    await press(screen.getByLabelText('Mark Call Acme done'))
    expect(screen.getByLabelText('Edit Call Acme, done this day')).toBeTruthy()
    expect(screen.getByText('Saturday')).toBeTruthy()
    expect(screen.getByLabelText('Mark Call Acme done')).toBeTruthy()
  })

  const nextWeek = new Date(2027, 0, 6, 16).toISOString()
  it.each([
    ['daily', { due_at: at(30, 16), recurrence: 'daily', times_done: 4, last_done_on: null }, { due_at: at(31, 16), times_done: 5 }],
    ['weekly', { due_at: at(30, 16), recurrence: 'weekly', times_done: 2, last_done_on: null }, { due_at: nextWeek, times_done: 3 }],
    [
      'every-N-days',
      { due_on: '2026-12-30', recurrence: 'every_n_days', repeat_every_days: 3, times_done: 1, last_done_on: '2026-12-27' },
      { due_on: '2027-01-02', times_done: 2, last_done_on: '2026-12-30' },
    ],
    [
      'every-N-days, first time',
      { due_on: '2026-12-30', recurrence: 'every_n_days', repeat_every_days: 3, times_done: 0, last_done_on: null },
      { due_on: '2027-01-02', times_done: 1, last_done_on: '2026-12-30' },
    ],
  ])('undoes ticking a %s task: its day, count and last day done all go back', async (_, fields, rolled) => {
    const before = task('r', 'Water plants', fields)
    const screen = await open([before])
    updateCommitment.mockImplementationOnce(() => {
      mockTasks = [{ ...before, ...rolled }]
      return Promise.resolve(mockTasks[0])
    })
    await press(screen.getByLabelText('Mark Water plants done'))
    expect(screen.getByText('Marked done')).toBeTruthy()
    expect(mockTasks[0]).not.toEqual(before)

    await press(screen.getByLabelText('Undo'))
    expect(mockTasks[0]).toEqual(before)
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByLabelText('Mark Water plants done')).toBeTruthy()
    expect(screen.queryByLabelText('Undo')).toBeNull()
  })

  it('keeps Undo when putting a ticked task back fails', async () => {
    const { Alert } = require('react-native')
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    const screen = await open([task('w', 'Water plants', { due_at: at(30, 16), recurrence: 'weekly' })])
    await press(screen.getByLabelText('Mark Water plants done'))
    updateCommitment.mockRejectedValueOnce(new Error('offline'))
    await press(screen.getByLabelText('Undo'))
    expect(alert).toHaveBeenCalledWith("Couldn't update", 'offline')
    expect(screen.getByLabelText('Undo')).toBeTruthy()
    alert.mockRestore()
  })

  it('unticks an ordinary task from its row, with no Undo bar', async () => {
    const screen = await open([task('m', 'Send invoice', { due_at: at(31, 9) })])
    await press(screen.getByLabelText('Mark Send invoice done'))
    expect(screen.queryByLabelText('Undo')).toBeNull()
    await press(screen.getByLabelText('Mark Send invoice not done'))
    expect(mockTasks[0].status).toBe('open')
  })

  it('has one Undo, for the newest action, even when an older tick saves last', async () => {
    const weekly = task('w', 'Water plants', { due_at: at(30, 16), recurrence: 'weekly' })
    const screen = await open([weekly, task('m', 'Send invoice', { due_at: at(29, 9) })])
    let finishTick
    updateCommitment.mockReturnValueOnce(new Promise((resolve) => (finishTick = resolve)))
    const ticked = fireEvent.press(screen.getByLabelText('Mark Water plants done'))
    await waitFor(() => expect(updateCommitment).toHaveBeenCalledTimes(1))
    await press(screen.getByLabelText('Move Send invoice to tomorrow'))
    await act(async () => {
      finishTick(weekly)
      await ticked
    })
    expect(screen.getByText(/^Moved to tomorrow/)).toBeTruthy()
    expect(screen.queryByText('Marked done')).toBeNull()

    await press(screen.getByLabelText('Mark Water plants done'))
    expect(screen.getByText('Marked done')).toBeTruthy()
    expect(screen.queryByText(/^Moved to/)).toBeNull()
  })

  it('keeps an old task with no day on today once ticked, even before the save lands', async () => {
    const screen = await open([task('l', 'Fix the bike', { updated_at: at(10, 9) })])
    let finishSave
    updateCommitment.mockReturnValueOnce(new Promise((resolve) => (finishSave = resolve)))
    const ticked = fireEvent.press(screen.getByLabelText('Mark Fix the bike done'))
    await waitFor(() => expect(screen.queryByText('Needs a day')).toBeNull())
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Fix the bike')).toBeTruthy()

    mockTasks = [{ ...mockTasks[0], status: 'done', updated_at: NOW.toISOString() }]
    await act(async () => {
      finishSave(mockTasks[0])
      await ticked
    })
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('Fix the bike')).toBeTruthy()
  })

  it('checks the calendar connection each time the tab is opened', async () => {
    const NOTE = 'Google Calendar events show for today only.'
    const Tab = createBottomTabNavigator()
    const nav = createNavigationContainerRef()
    mockTasks = []
    const screen = await render(
      <NavigationContainer ref={nav}>
        <Tab.Navigator screenOptions={{ headerShown: false }}>
          <Tab.Screen name="Upcoming" component={UpcomingScreen} />
          <Tab.Screen name="Elsewhere">{() => null}</Tab.Screen>
        </Tab.Navigator>
      </NavigationContainer>,
    )
    await waitFor(() => screen.getByText('Nothing planned this week.'))
    expect(screen.queryByText(NOTE)).toBeNull()

    async function leaveAndReturn(connected) {
      await act(async () => nav.navigate('Elsewhere'))
      getCalendarConnection.mockResolvedValueOnce({ connected })
      await act(async () => nav.navigate('Upcoming'))
    }
    await leaveAndReturn(true)
    expect(screen.getByText(NOTE)).toBeTruthy()
    await leaveAndReturn(false)
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('shows calendar events read-only on today, and says they stop there', async () => {
    getTodayCalendarEvents.mockResolvedValueOnce([{ id: 'e', title: 'Dentist', start_at: at(30, 16), end_at: at(30, 17), all_day: false }])
    getCalendarConnection.mockResolvedValueOnce({ connected: true })
    const screen = await open([task('r', 'Morning run', { due_at: at(30, 7), recurrence: 'daily' })])
    expect(screen.getByLabelText(/^Calendar event: Dentist/)).toBeTruthy()
    expect(screen.getByText('Google Calendar events show for today only.')).toBeTruthy()
    expect(screen.getByText('Every day: Morning run')).toBeTruthy()
  })
})
