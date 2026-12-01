/**
 * SettingsScreen.test.js — Connect / Disconnect Google Calendar (ADR-0030)
 * and sign out.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'
import { Alert } from 'react-native'

const mockLogout = jest.fn()

jest.mock('../api', () => ({
  getCalendarConnection: jest.fn(),
  connectCalendar: jest.fn(),
  disconnectCalendar: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: mockLogout }),
  useOptionalAuth: () => null,
}))

import { connectCalendar, disconnectCalendar, getCalendarConnection } from '../api'
import SettingsScreen from './SettingsScreen'

function renderSettings() {
  return render(
    <NavigationContainer>
      <SettingsScreen navigation={{ goBack: jest.fn() }} />
    </NavigationContainer>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
})

describe('SettingsScreen', () => {
  it('connects Google Calendar', async () => {
    getCalendarConnection.mockResolvedValue({ connected: false })
    connectCalendar.mockResolvedValue(undefined)
    const screen = await renderSettings()

    await waitFor(() => expect(screen.getByText('Not connected')).toBeTruthy())
    fireEvent.press(screen.getByText('Connect Google Calendar'))
    await waitFor(() => expect(screen.getByText('Disconnect')).toBeTruthy())
    expect(connectCalendar).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/^Connected/)).toBeTruthy()
  })

  it('explains a failed connect, but stays quiet when the user backs out', async () => {
    getCalendarConnection.mockResolvedValue({ connected: false })
    connectCalendar.mockRejectedValueOnce(new Error('denied'))
    const screen = await renderSettings()

    await waitFor(() => expect(screen.getByText('Connect Google Calendar')).toBeTruthy())
    fireEvent.press(screen.getByText('Connect Google Calendar'))
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Google Calendar', expect.stringMatching(/declined/)))

    connectCalendar.mockRejectedValueOnce(new Error('calendar_cancelled'))
    await waitFor(() => expect(screen.getByText('Connect Google Calendar')).toBeTruthy())
    fireEvent.press(screen.getByText('Connect Google Calendar'))
    await waitFor(() => expect(connectCalendar).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByText('Connect Google Calendar')).toBeTruthy())
    expect(Alert.alert).toHaveBeenCalledTimes(1)
  })

  it('disconnects after confirming', async () => {
    getCalendarConnection.mockResolvedValue({ connected: true })
    disconnectCalendar.mockResolvedValue(null)
    const screen = await renderSettings()

    await waitFor(() => expect(screen.getByText('Disconnect')).toBeTruthy())
    fireEvent.press(screen.getByText('Disconnect'))
    await waitFor(() => expect(screen.getByText('Disconnect Google Calendar?')).toBeTruthy())
    // The confirm sheet's own "Disconnect" button is the last one rendered.
    const buttons = screen.getAllByText('Disconnect')
    fireEvent.press(buttons[buttons.length - 1])
    await waitFor(() => expect(screen.getByText('Not connected')).toBeTruthy())
    expect(disconnectCalendar).toHaveBeenCalledTimes(1)
  })

  it('signs out after confirming', async () => {
    getCalendarConnection.mockResolvedValue({ connected: false })
    const screen = await renderSettings()

    await waitFor(() => expect(screen.getByText('ada@example.com')).toBeTruthy())
    fireEvent.press(screen.getByText('Sign out'))
    const buttons = await waitFor(() => {
      const found = screen.getAllByText('Sign out')
      expect(found.length).toBeGreaterThan(1)
      return found
    })
    fireEvent.press(buttons[buttons.length - 1])
    expect(mockLogout).toHaveBeenCalledTimes(1)
  })
})
