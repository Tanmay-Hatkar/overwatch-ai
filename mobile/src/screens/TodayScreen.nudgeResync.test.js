/**
 * TodayScreen.nudgeResync.test.js — ticking a task done (or un-done) or
 * deleting it on Today re-plans the phone's task nudges once the server has
 * the change (ADR-0044), so a finished task's ladder or last call doesn't
 * still fire. One scenario per file (see TodayScreen.test.js).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getTodayCalendarEvents: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {} }
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../lib/taskNudges', () => ({
  onTaskNudgesChanged: () => () => {},
  refreshTaskNudges: jest.fn(() => Promise.resolve([])),
  stopTaskTimer: jest.fn(() => Promise.resolve()),
  reopenTask: jest.fn(() => Promise.resolve()),
}))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: () => Promise.resolve(true),
  markOnboardingSeen: () => Promise.resolve(),
}))

import { deleteCommitment, listCommitments, updateCommitment } from '../api'
import { refreshTaskNudges, reopenTask, stopTaskTimer } from '../lib/taskNudges'
import TodayScreen from './TodayScreen'

const task = { id: 'xyz', text: 'Edit the video', status: 'open', due_at: null, must_do: true }

function renderToday() {
  return render(
    <NavigationContainer>
      <TodayScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  listCommitments.mockResolvedValue([task])
})

describe('TodayScreen — task nudges follow in-app changes', () => {
  it('re-plans nudges after a task is ticked done, not before the server has it', async () => {
    let finishWrite
    updateCommitment.mockReturnValue(new Promise((resolve) => (finishWrite = resolve)))
    const screen = await renderToday()
    await waitFor(() => screen.getByLabelText('Mark Edit the video done'))

    fireEvent.press(screen.getByLabelText('Mark Edit the video done'))
    expect(updateCommitment).toHaveBeenCalledWith('xyz', { status: 'done' })
    expect(refreshTaskNudges).not.toHaveBeenCalled()
    expect(stopTaskTimer).not.toHaveBeenCalled()

    finishWrite({})
    await waitFor(() => expect(refreshTaskNudges).toHaveBeenCalledTimes(1))
    expect(stopTaskTimer).toHaveBeenCalledWith('xyz', 'done')
  })

  it('clears a reopened task on the phone after the server has it and before re-planning', async () => {
    listCommitments.mockResolvedValue([{ ...task, status: 'done', updated_at: new Date().toISOString() }])
    let finishWrite
    updateCommitment.mockReturnValue(new Promise((resolve) => (finishWrite = resolve)))
    const screen = await renderToday()
    fireEvent.press(await screen.findByLabelText('Mark Edit the video not done'))
    expect(updateCommitment).toHaveBeenCalledWith('xyz', { status: 'open' })
    expect(reopenTask).not.toHaveBeenCalled()

    finishWrite({})
    await waitFor(() => expect(refreshTaskNudges).toHaveBeenCalledTimes(1))
    expect(reopenTask).toHaveBeenCalledWith('xyz')
    expect(reopenTask.mock.invocationCallOrder[0]).toBeLessThan(refreshTaskNudges.mock.invocationCallOrder[0])
  })

  it('stops a routine\'s timer when it is ticked done, though the server keeps it open', async () => {
    listCommitments.mockResolvedValue([{ ...task, id: 'str', text: 'Stretch', recurrence: 'daily' }])
    updateCommitment.mockResolvedValue({ id: 'str', status: 'open', recurrence: 'daily' })
    const screen = await renderToday()
    await waitFor(() => screen.getByLabelText('Mark Stretch done'))

    fireEvent.press(screen.getByLabelText('Mark Stretch done'))

    await waitFor(() => expect(stopTaskTimer).toHaveBeenCalledWith('str', 'done'))
  })

  it('re-plans nudges after a task is deleted', async () => {
    deleteCommitment.mockResolvedValue(true)
    const screen = await renderToday()
    await waitFor(() => screen.getByLabelText('Edit Edit the video'))

    fireEvent.press(screen.getByLabelText('Edit Edit the video'))
    fireEvent.press(await screen.findByLabelText('Delete Edit the video'))
    fireEvent.press(await screen.findByText('Delete'))

    await waitFor(() => expect(deleteCommitment).toHaveBeenCalledWith('xyz'))
    await waitFor(() => expect(refreshTaskNudges).toHaveBeenCalledTimes(1))
    expect(stopTaskTimer).toHaveBeenCalledWith('xyz', 'deleted')
  })

  it('leaves nudges alone when the server rejects the change', async () => {
    updateCommitment.mockRejectedValue(new Error('offline'))
    const screen = await renderToday()
    await waitFor(() => screen.getByLabelText('Mark Edit the video done'))

    fireEvent.press(screen.getByLabelText('Mark Edit the video done'))

    await waitFor(() => expect(listCommitments).toHaveBeenCalledTimes(2))
    expect(refreshTaskNudges).not.toHaveBeenCalled()
    expect(stopTaskTimer).not.toHaveBeenCalled()
  })
})
