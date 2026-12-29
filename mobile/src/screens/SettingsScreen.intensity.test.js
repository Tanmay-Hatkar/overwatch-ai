/**
 * SettingsScreen.intensity.test.js — the must-do nudge intensity
 * (ADR-0044): Chill / Normal / Unhinged, Android only.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'
import { act } from 'react'
import { AppState } from 'react-native'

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
  canUseFullScreenAlerts: jest.fn(() => Promise.resolve(true)),
  openFullScreenAlertSettings: jest.fn(() => Promise.resolve()),
}))

import { canUseFullScreenAlerts, openFullScreenAlertSettings, setNudgeIntensity } from '../lib/taskNudges'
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

  it('offers the system switch when Android blocks the full-screen last call', async () => {
    const appStateSpy = jest.spyOn(AppState, 'addEventListener')
    canUseFullScreenAlerts.mockResolvedValueOnce(false)
    const screen = await render(
      <NavigationContainer>
        <SettingsScreen navigation={{ goBack: jest.fn() }} />
      </NavigationContainer>,
    )
    await waitFor(() => expect(screen.getByText('Let the last call fill the screen')).toBeTruthy())
    await fireEvent.press(screen.getByText('Allow'))
    expect(openFullScreenAlertSettings).toHaveBeenCalled()

    // Back from the system switch, now allowed: the row goes away.
    canUseFullScreenAlerts.mockResolvedValueOnce(true)
    const onChange = appStateSpy.mock.calls.at(-1)[1]
    await act(async () => onChange('active'))
    await waitFor(() => expect(screen.queryByText('Let the last call fill the screen')).toBeNull())
    canUseFullScreenAlerts.mockResolvedValueOnce(false)
    await act(async () => onChange('active'))

    await fireEvent.press(screen.getByText('Chill')) // Chill has no full-screen step
    expect(screen.queryByText('Let the last call fill the screen')).toBeNull()
  })
})
