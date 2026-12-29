/**
 * TodayScreen.moveIt.test.js — "Move it" on the Now card and on a row offers
 * a few times: one tap moves the task, Undo puts it back, and Pick a time
 * opens the edit sheet (ADR-0053).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { Alert } from 'react-native'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getFocusToday: jest.fn(),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import { listCommitments, updateCommitment } from '../api'
import { tomorrowFor } from '../lib/when'
import TodayScreen from './TodayScreen'

// Started a minute ago, so it is the Now card whatever time the test runs.
const prep = {
  id: 'prep', text: 'Interview prep', status: 'open', recurrence: 'none', reminder_phrase: 'Starting prep?',
  due_at: new Date(Date.now() - 60_000).toISOString(), duration_minutes: 60,
}
const plants = { id: 'plants', text: 'Water plants', status: 'open', due_at: null, recurrence: 'none' }

let rows
beforeEach(() => {
  jest.clearAllMocks()
  rows = [prep, plants]
  listCommitments.mockImplementation(async () => rows)
  updateCommitment.mockImplementation(async (id, changes) => {
    rows = rows.map((c) => (c.id === id ? { ...c, ...changes } : c))
    return rows.find((c) => c.id === id)
  })
})

async function renderToday() {
  const screen = await render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
  await screen.findByLabelText('Move Interview prep')
  return screen
}

const press = (element) => act(async () => { fireEvent.press(element) })

describe('TodayScreen — Move it', () => {
  it('moves the Now card task in one tap, and Undo puts it back', async () => {
    const screen = await renderToday()
    await press(screen.getByLabelText('Move Interview prep'))
    expect(screen.queryByDisplayValue('Interview prep')).toBeNull()
    await press(screen.getByLabelText(/^Tomorrow, /))

    const moved = { due_at: tomorrowFor(prep).toISOString() }
    expect(updateCommitment.mock.calls).toEqual([['prep', moved]])
    expect(screen.getByText(/^Moved to tomorrow, /)).toBeTruthy()

    await press(screen.getByLabelText('Undo'))
    expect(updateCommitment).toHaveBeenLastCalledWith('prep', { due_at: prep.due_at, reminder_phrase: 'Starting prep?' })
    expect(rows[0]).toEqual(prep)
    expect(screen.queryByText(/^Moved to/)).toBeNull()
  })

  it('offers the same from a row, and none on a done one', async () => {
    rows = [prep, plants, { id: 'run', text: 'Run', status: 'done', due_at: null }]
    const screen = await renderToday()
    expect(screen.queryByLabelText('Move Run to another time')).toBeNull()
    await press(screen.getByLabelText('Move Water plants to another time'))
    await press(screen.getByLabelText(/^Tomorrow, /))
    expect(updateCommitment).toHaveBeenCalledWith('plants', { due_at: tomorrowFor(plants).toISOString() })
    await press(screen.getByLabelText('Undo'))
    expect(updateCommitment).toHaveBeenLastCalledWith('plants', { due_at: null })
  })

  it('offers none on an alarm that already rang, and does on one still to come', async () => {
    const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()
    const alarm = { kind: 'alarm', status: 'open', recurrence: 'none' }
    rows = [prep, { ...alarm, id: 'rang', text: 'Wake up', due_at: hours(-30) }, { ...alarm, id: 'next', text: 'Train', due_at: hours(30) }]
    const screen = await renderToday()
    expect(screen.getByLabelText('Edit Wake up')).toBeTruthy()
    expect(screen.queryByLabelText('Move Wake up to another time')).toBeNull()
    expect(screen.getByLabelText('Move Train to another time')).toBeTruthy()
  })

  it.each(['before', 'after'])('keeps the Undo of a move saved %s an earlier undo finishes', async (when) => {
    const screen = await renderToday()
    await press(screen.getByLabelText('Move Interview prep'))
    await press(screen.getByLabelText(/^Tomorrow, /))

    const saveNow = updateCommitment.getMockImplementation()
    const finish = {}
    updateCommitment.mockImplementation(async (id, changes) => {
      await new Promise((resolve) => { finish[id] = resolve })
      return saveNow(id, changes)
    })
    await press(screen.getByLabelText('Undo'))
    await press(screen.getByLabelText('Move Water plants to another time'))
    await press(screen.getByLabelText(/^Tomorrow, /))
    for (const id of when === 'before' ? ['plants', 'prep'] : ['prep', 'plants']) {
      await act(async () => { finish[id]() })
    }

    updateCommitment.mockImplementation(saveNow)
    await press(screen.getByLabelText('Undo'))
    expect(rows).toEqual([prep, plants])
  })

  it('opens the edit sheet for Pick a time', async () => {
    const screen = await renderToday()
    await press(screen.getByLabelText('Move Interview prep'))
    await press(screen.getByLabelText('Pick a time'))
    expect(screen.getByDisplayValue('Interview prep')).toBeTruthy()
    expect(updateCommitment).not.toHaveBeenCalled()
  })

  it('stops offering Undo once the task is done, so it cannot come back', async () => {
    const screen = await renderToday()
    await press(screen.getByLabelText('Move Water plants to another time'))
    await press(screen.getByLabelText(/^Tomorrow, /))
    await press(screen.getAllByLabelText('Mark Interview prep done')[0])
    expect(screen.queryByLabelText('Undo')).toBeNull()
  })

  it('says so and offers no Undo when the move was not saved', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    updateCommitment.mockRejectedValue(new Error('Offline'))
    const screen = await renderToday()
    await press(screen.getByLabelText('Move Interview prep'))
    await press(screen.getByLabelText(/^Tomorrow, /))
    expect(alert).toHaveBeenCalledWith("Couldn't save", 'Offline')
    expect(screen.queryByLabelText('Undo')).toBeNull()
  })
})
