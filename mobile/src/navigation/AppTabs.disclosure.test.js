/**
 * AppTabs.disclosure.test.js — once agreed to, the distraction guard's
 * consent screen is never what Back returns to, from any of the ways in
 * (ADR-0054). The disclosure and guard screens are real; the tabs are stubs.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native'

function mockScreen(label) {
  const { Text } = require('react-native')
  return function MockScreen() {
    return <Text>{label}</Text>
  }
}
jest.mock('../screens/FocusScreen', () => mockScreen('focus screen'))
jest.mock('../screens/TodayScreen', () => mockScreen('today screen'))
jest.mock('../screens/UpcomingScreen', () => mockScreen('upcoming screen'))
jest.mock('../screens/ChatScreen', () => mockScreen('chat screen'))
jest.mock('../screens/GoalsScreen', () => mockScreen('goals screen'))
jest.mock('../screens/ReflectScreen', () => mockScreen('reflect screen'))
jest.mock('../screens/SettingsScreen', () => mockScreen('settings screen'))
jest.mock('../contexts/AuthContext', () => ({ useOptionalAuth: () => null }))
jest.mock('../api', () => ({ listFocusTargets: jest.fn(() => Promise.resolve([])) }))
jest.mock('../lib/focusGuard', () => {
  let consent = false
  return {
    androidTargets: () => [],
    isFocusGuardSupported: () => true,
    hasConsent: jest.fn(() => Promise.resolve(consent)),
    grantConsent: jest.fn(async () => {
      consent = true
    }),
    withdrawConsent: jest.fn(async () => {
      consent = false
    }),
    guardServiceStatus: jest.fn(() => Promise.resolve({ enabled: true, running: true, popupBlockedAt: 0 })),
    listLaunchableApps: jest.fn(() => Promise.resolve([])),
    syncFocusPlan: jest.fn(() => Promise.resolve()),
  }
})

import { withdrawConsent } from '../lib/focusGuard'
import AppTabs from './AppTabs'

describe('AppTabs — leaving the disclosure', () => {
  it('goes back to where it was opened, never to the disclosure', async () => {
    const ref = createNavigationContainerRef()
    const screen = await render(
      <NavigationContainer ref={ref}>
        <AppTabs />
      </NavigationContainer>,
    )
    const go = (work) => act(async () => work())
    const at = () => ref.getCurrentRoute().name
    const agree = async (lands) => {
      await go(() => fireEvent.press(screen.getByLabelText('Agree and continue')))
      await waitFor(() => expect(at()).toBe(lands))
    }

    // The line on Focus that says the popup isn't on.
    await go(() => ref.navigate('FocusDisclosure', { returnTo: 'Today' }))
    await agree('Today')
    await go(() => ref.goBack())
    expect(at()).toBe('Focus')

    // The status card on Today.
    await go(() => ref.navigate('Today'))
    await go(() => ref.navigate('FocusDisclosure', { returnTo: 'Today' }))
    await agree('Today')
    await go(() => ref.goBack())
    expect(at()).toBe('Focus')

    // The shield icon on Today, then Back.
    await go(() => ref.navigate('Today'))
    await go(() => ref.navigate('FocusDisclosure', { returnTo: undefined }))
    await agree('FocusGuard')
    await go(() => fireEvent.press(screen.getByLabelText('Back')))
    expect(at()).toBe('Today')

    // The same way in, then Turn off.
    await go(() => ref.navigate('FocusDisclosure', { returnTo: undefined }))
    await agree('FocusGuard')
    await go(() => fireEvent.press(screen.getByLabelText('Turn off distraction guard')))
    await go(() => fireEvent.press(screen.getByText('Turn off')))
    await waitFor(() => expect(at()).toBe('Today'))
    expect(withdrawConsent).toHaveBeenCalled()

    // The guard without consent hands over to the disclosure; Not now leaves both.
    await go(() => ref.navigate('FocusGuard'))
    await waitFor(() => expect(at()).toBe('FocusDisclosure'))
    await go(() => fireEvent.press(screen.getByLabelText('Not now')))
    expect(at()).toBe('Today')
  })
})
