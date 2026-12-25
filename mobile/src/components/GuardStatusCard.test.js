/**
 * GuardStatusCard.test.js — the Today card names what is stopping
 * the distraction nudge, opens the right screen, and shrinks to "Guard
 * ready" with a test action (ADR-0034).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (cb) => require('react').useEffect(cb, [cb]),
}))
jest.mock('../api', () => ({ listFocusTargets: jest.fn() }))
jest.mock('../lib/focusGuard', () => {
  const actual = jest.requireActual('../lib/focusGuard')
  return {
    androidTargets: actual.androidTargets,
    isFocusGuardSupported: jest.fn(() => true),
    hasConsent: jest.fn(),
    isServiceEnabled: jest.fn(),
    addDefaultDistractions: jest.fn(() => Promise.resolve([])),
    openAccessibilitySettings: jest.fn(() => Promise.resolve()),
    openAppSettings: jest.fn(() => Promise.resolve()),
    startGuardTest: jest.fn(() => Promise.resolve(true)),
    subscribeGuardTestAnswers: jest.fn(() => () => {}),
  }
})

import { listFocusTargets } from '../api'
import * as guard from '../lib/focusGuard'
import GuardStatusCard from './GuardStatusCard'

const YT = { id: 't1', kind: 'android_package', value: 'com.google.android.youtube' }

function setup({ consent = true, targets = [YT], serviceOn = true } = {}) {
  guard.hasConsent.mockResolvedValue(consent)
  guard.isServiceEnabled.mockResolvedValue(serviceOn)
  listFocusTargets.mockResolvedValue(targets)
}

describe('GuardStatusCard', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    guard.isFocusGuardSupported.mockReturnValue(true)
    guard.startGuardTest.mockResolvedValue(true)
  })

  it('lists everything missing and sends the user to the disclosure first', async () => {
    setup({ consent: false, targets: [], serviceOn: false })
    const { findByLabelText, getByText, queryByLabelText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('See what it reads'))
    expect(mockNavigate).toHaveBeenCalledWith('FocusDisclosure', { returnTo: 'Today' })
    expect(getByText('Then: Choose your distracting apps')).toBeTruthy()
    expect(getByText('Then: Turn on the guard in Android')).toBeTruthy()
    expect(queryByLabelText('Open Accessibility settings')).toBeNull()
  })

  it('adds the common list in one tap, then moves on', async () => {
    setup({ targets: [] })
    guard.addDefaultDistractions.mockImplementation(async () => {
      listFocusTargets.mockResolvedValue([YT])
      return [YT]
    })
    const { findByLabelText, findByText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText('Guard ready')).toBeTruthy()
    expect(await findByText('1 app on your list')).toBeTruthy()
    fireEvent.press(await findByLabelText('Edit apps'))
    expect(mockNavigate).toHaveBeenCalledWith('FocusGuard')
    expect(guard.addDefaultDistractions).toHaveBeenCalledWith([])
  })

  it('says why when none of the common apps is installed', async () => {
    setup({ targets: [] })
    guard.addDefaultDistractions.mockResolvedValue([])
    const { findByLabelText, findByText, getByLabelText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/None of these apps is on this phone/)).toBeTruthy()
    fireEvent.press(getByLabelText('Choose apps myself'))
    expect(mockNavigate).toHaveBeenCalledWith('FocusGuard')
  })

  it('says when the list could not be saved', async () => {
    setup({ targets: [] })
    guard.addDefaultDistractions.mockRejectedValue(new Error('offline'))
    const { findByLabelText, findByText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/Couldn't save the list/)).toBeTruthy()
  })

  it('points at Accessibility settings and explains restricted settings', async () => {
    setup({ serviceOn: false })
    const { findByLabelText, findByText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Open Accessibility settings'))
    expect(guard.openAccessibilitySettings).toHaveBeenCalled()
    fireEvent.press(await findByLabelText('Android won’t let you turn it on?'))
    expect(await findByText('3. Tap “Allow restricted settings”')).toBeTruthy()
    fireEvent.press(await findByLabelText('Open App info'))
    expect(guard.openAppSettings).toHaveBeenCalled()
  })

  it('runs the test and reports that the popup opened', async () => {
    setup()
    const { findByText, findByLabelText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Test the guard'))
    expect(await findByText(/Now open one of your distracting apps/)).toBeTruthy()
    expect(await findByLabelText('Test again')).toBeTruthy()
    await act(async () => guard.subscribeGuardTestAnswers.mock.calls[0][0]('went_back'))
    expect(await findByText('It works: the popup opened. You tapped Go now.')).toBeTruthy()
  })

  it('says when the test could not start', async () => {
    setup()
    guard.startGuardTest.mockResolvedValue(false)
    const { findByText, findByLabelText } = await render(<GuardStatusCard />)
    fireEvent.press(await findByLabelText('Test the guard'))
    expect(await findByText(/Couldn't start the test/)).toBeTruthy()
  })

  it('offline, still reports the switch but never claims the list is empty', async () => {
    setup({ serviceOn: false })
    listFocusTargets.mockRejectedValue(new Error('offline'))
    const first = await render(<GuardStatusCard />)
    expect(await first.findByLabelText('Open Accessibility settings')).toBeTruthy()
    await first.unmount()

    guard.isServiceEnabled.mockResolvedValue(true)
    const { findByText, getByLabelText, queryByText } = await render(<GuardStatusCard />)
    expect(await findByText("Couldn't check your app list")).toBeTruthy()
    expect(queryByText('Guard ready')).toBeNull()
    listFocusTargets.mockResolvedValue([YT])
    fireEvent.press(getByLabelText('Try again'))
    await waitFor(() => expect(queryByText('Guard ready')).toBeTruthy())
  })

  it('renders nothing where the guard is unsupported', async () => {
    guard.isFocusGuardSupported.mockReturnValue(false)
    setup()
    const { toJSON } = await render(<GuardStatusCard />)
    expect(toJSON()).toBeNull()
  })
})
