/**
 * SettingsScreen.intensity.test.js — the must-do nudge intensity
 * (ADR-0044): Chill / Normal / Unhinged, Android only.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  getCalendarConnection: jest.fn(() => Promise.resolve({ connected: false })),
  connectCalendar: jest.fn(),
  disconnectCalendar: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'T', email: 't@example.com' }, logout: jest.fn() }),
  useOptionalAuth: () => null,
}))
jest.mock('../lib/taskNudges', () => ({
  ...jest.requireActual('../lib/taskNudges'),
  isTaskNudgesSupported: () => true,
  getNudgeIntensity: jest.fn(() => Promise.resolve('normal')),
  setNudgeIntensity: jest.fn(() => Promise.resolve()),
}))

import { setNudgeIntensity } from '../lib/taskNudges'
import SettingsScreen from './SettingsScreen'

describe('SettingsScreen — must-do nudge intensity', () => {
  it('shows the current intensity and saves a new one', async () => {
    const screen = await render(
      <NavigationContainer>
        <SettingsScreen navigation={{ goBack: jest.fn() }} />
      </NavigationContainer>,
    )
    await waitFor(() => expect(screen.getByText('Normal')).toBeTruthy())
    expect(screen.getByText(/one full-screen last call/)).toBeTruthy()

    await fireEvent.press(screen.getByText('Unhinged'))

    expect(setNudgeIntensity).toHaveBeenCalledWith('unhinged')
    expect(screen.getByText(/Duolingo-owl energy/)).toBeTruthy()
  })
})
