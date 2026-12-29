/**
 * FocusGuardScreen.test.js — picking distracting apps (ADR-0034): the
 * installed apps are listed with switches, a switch writes an
 * android_package target and re-syncs the native plan, and the service
 * status points at Android's Accessibility settings until it's on.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listFocusTargets: jest.fn(),
}))

jest.mock('../lib/focusGuard', () => {
  const actual = jest.requireActual('../lib/focusGuard')
  return {
    androidTargets: actual.androidTargets,
    hasConsent: jest.fn(() => Promise.resolve(true)),
    guardServiceStatus: jest.fn(),
    listLaunchableApps: jest.fn(),
    openAccessibilitySettings: jest.fn(() => Promise.resolve()),
    setAppDistracting: jest.fn(),
    syncFocusPlan: jest.fn(() => Promise.resolve()),
    withdrawConsent: jest.fn(() => Promise.resolve()),
  }
})

import { listFocusTargets } from '../api'
import {
  guardServiceStatus,
  hasConsent,
  listLaunchableApps,
  openAccessibilitySettings,
  setAppDistracting,
  syncFocusPlan,
  withdrawConsent,
} from '../lib/focusGuard'
import FocusGuardScreen from './FocusGuardScreen'

const APPS = [
  { packageName: 'com.android.chrome', label: 'Chrome' },
  { packageName: 'com.instagram.android', label: 'Instagram' },
  { packageName: 'com.reddit.frontpage', label: 'Reddit' },
]
const TARGETS = [
  { id: 't1', kind: 'android_package', value: 'com.instagram.android' },
  { id: 't2', kind: 'web_domain', value: 'youtube.com' },
]

async function renderScreen() {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() }
  const screen = await render(
    <NavigationContainer>
      <FocusGuardScreen navigation={navigation} />
    </NavigationContainer>,
  )
  return { screen, navigation }
}

describe('FocusGuardScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    listLaunchableApps.mockResolvedValue(APPS)
    listFocusTargets.mockResolvedValue(TARGETS)
    guardServiceStatus.mockResolvedValue({ enabled: false, running: false, popupBlockedAt: 0 })
  })

  it('lists apps with the saved distracting ones switched on', async () => {
    const { screen } = await renderScreen()
    await waitFor(() => expect(screen.getByText('Instagram')).toBeTruthy())
    expect(screen.getByLabelText('Instagram is distracting').props.value).toBe(true)
    expect(screen.getByLabelText('Reddit is distracting').props.value).toBe(false)
    expect(screen.getByText('1 picked')).toBeTruthy()
  })

  it('points to Accessibility settings while the service is off', async () => {
    const { screen } = await renderScreen()
    await waitFor(() => expect(screen.getByText('One more step')).toBeTruthy())
    await fireEvent.press(screen.getByLabelText('Open Accessibility settings'))
    expect(openAccessibilitySettings).toHaveBeenCalled()
  })

  it('says the guard is on only while Android is running it', async () => {
    guardServiceStatus.mockResolvedValue({ enabled: true, running: false, popupBlockedAt: 0 })
    const stopped = await renderScreen()
    await waitFor(() => expect(stopped.screen.getByText('Checking the guard…')).toBeTruthy())
    expect(stopped.screen.queryByText('Guard is on')).toBeNull()
    await stopped.screen.unmount()

    guardServiceStatus.mockResolvedValue({ enabled: true, running: true, popupBlockedAt: 0 })
    const { screen } = await renderScreen()
    await waitFor(() => expect(screen.getByText('Guard is on')).toBeTruthy())
  })

  it('switching an app on saves a target and re-syncs the plan', async () => {
    const created = { id: 't3', kind: 'android_package', value: 'com.reddit.frontpage' }
    setAppDistracting.mockResolvedValue([...TARGETS, created])
    const { screen } = await renderScreen()
    await waitFor(() => expect(screen.getByText('Reddit')).toBeTruthy())

    await fireEvent(screen.getByLabelText('Reddit is distracting'), 'valueChange', true)

    await waitFor(() => expect(syncFocusPlan).toHaveBeenCalled())
    expect(setAppDistracting).toHaveBeenCalledWith('com.reddit.frontpage', true, TARGETS)
    await waitFor(() => expect(screen.getByText('2 picked')).toBeTruthy())
  })

  it('search narrows the list', async () => {
    const { screen } = await renderScreen()
    await waitFor(() => expect(screen.getByText('Chrome')).toBeTruthy())
    await fireEvent.changeText(screen.getByLabelText('Search apps'), 'redd')
    expect(screen.queryByText('Chrome')).toBeNull()
    expect(screen.getByText('Reddit')).toBeTruthy()
  })

  it('turning the guard off withdraws consent', async () => {
    const { screen, navigation } = await renderScreen()
    await waitFor(() => expect(screen.getByText('Instagram')).toBeTruthy())
    await fireEvent.press(screen.getByLabelText('Turn off distraction guard'))
    await fireEvent.press(await screen.findByText('Turn off'))
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled())
    expect(withdrawConsent).toHaveBeenCalled()
  })

  it('without consent, hands over to the disclosure', async () => {
    hasConsent.mockResolvedValueOnce(false)
    const { navigation } = await renderScreen()
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('FocusDisclosure'))
    expect(listLaunchableApps).not.toHaveBeenCalled()
  })
})
