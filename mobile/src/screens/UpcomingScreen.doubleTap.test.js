/**
 * UpcomingScreen.doubleTap.test.js — a second tap on a sheet that is sliding
 * away does nothing. On iOS a closing Modal keeps its children mounted until
 * its animation ends, so here every Modal keeps them mounted.
 */
import { it, expect, jest, beforeEach } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('react-native/Libraries/Modal/Modal', () => ({ __esModule: true, default: ({ children }) => children }))
jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(() => Promise.resolve({})),
  createCommitment: jest.fn(() => Promise.resolve({})),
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

import { createCommitment, deleteCommitment, listCommitments, updateCommitment } from '../api'
import UpcomingScreen from './UpcomingScreen'

const loose = { id: 'l', text: 'Fix the bike', kind: 'todo', status: 'open', due_at: null, due_on: null, recurrence: 'none' }

beforeEach(() => {
  jest.clearAllMocks()
  listCommitments.mockResolvedValue([loose])
})

async function open() {
  const screen = await render(
    <NavigationContainer>
      <UpcomingScreen />
    </NavigationContainer>,
  )
  await waitFor(() => screen.getByLabelText('Edit Fix the bike'))
  return screen
}
const press = (node) => act(async () => fireEvent.press(node))

it('deletes once', async () => {
  const screen = await open()
  await press(screen.getByLabelText('Edit Fix the bike'))
  await press(screen.getByLabelText('Delete Fix the bike'))
  const confirm = screen.getByText('Delete')
  await press(confirm)
  await press(confirm)
  expect(deleteCommitment.mock.calls).toEqual([['l']])
})

it('moves once', async () => {
  const screen = await open()
  await press(screen.getByLabelText('Pick a day for Fix the bike'))
  const day = screen.getAllByLabelText(/^Sunday, /).at(-1)
  await press(day)
  await press(day)
  expect(updateCommitment).toHaveBeenCalledTimes(1)
})

it('saves an edit once, and never as a new task', async () => {
  const screen = await open()
  await press(screen.getByLabelText('Edit Fix the bike'))
  const save = screen.getByText('Save')
  await press(save)
  await press(save)
  expect(updateCommitment).toHaveBeenCalledTimes(1)
  expect(createCommitment).not.toHaveBeenCalled()
})
