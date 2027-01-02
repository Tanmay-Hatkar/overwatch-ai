/**
 * GuardStatusCard.test.js — the Today card names what is stopping
 * the distraction nudge, opens the right screen, and shrinks to "Guard
 * ready" with a test action (ADR-0034).
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { AppState, Platform } from 'react-native'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native'
import { requireOptionalNativeModule } from 'expo'

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn(() => null) }))

const mockNavigate = jest.fn()
const mockFocusEffects = new Set()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (cb) =>
    require('react').useEffect(() => {
      mockFocusEffects.add(cb)
      cb()
      return () => mockFocusEffects.delete(cb)
    }, [cb]),
}))
jest.mock('../api', () => ({ listFocusTargets: jest.fn() }))
jest.mock('../lib/focusGuard', () => {
  const actual = jest.requireActual('../lib/focusGuard')
  return {
    androidTargets: actual.androidTargets,
    isFocusGuardSupported: jest.fn(() => true),
    hasConsent: jest.fn(),
    guardServiceStatus: jest.fn(),
    openPhoneSettings: jest.fn(() => Promise.resolve(true)),
    addDefaultDistractions: jest.fn(() => Promise.resolve([])),
    openAccessibilitySettings: jest.fn(() => Promise.resolve()),
    openAppSettings: jest.fn(() => Promise.resolve()),
    startGuardTest: jest.fn(() => Promise.resolve(true)),
    subscribeFocusPlan: jest.fn(),
    subscribeGuardTestAnswers: jest.fn(() => () => {}),
  }
})

import { listFocusTargets } from '../api'
import * as guard from '../lib/focusGuard'
import { clockTime } from '../lib/today'
import GuardStatusCard from './GuardStatusCard'

const NOW = new Date(2026, 10, 30, 12, 0)
const at = (h) => new Date(2026, 10, 30, h, 0)
const planWith = (...spans) => ({
  day: '2026-11-30',
  blocks: spans.map(([from, to]) => ({ startMillis: at(from).getTime(), endMillis: at(to).getTime() })),
})
const refocus = () => act(async () => mockFocusEffects.forEach((cb) => cb()))

const YT = { id: 't1', kind: 'android_package', value: 'com.google.android.youtube' }

const NEVER_BLOCKED = { popupBlockedAt: 0 }

/** The guard's service as Android reports it. */
const serviceIs = (status) => guard.guardServiceStatus.mockResolvedValue({ ...NEVER_BLOCKED, ...status })

/** Coming back to Hyperfocus from another app. */
const returnToApp = () =>
  act(async () => AppState.addEventListener.mock.calls.forEach(([, listener]) => listener('active')))

function setup({ consent = true, targets = [YT], serviceOn = true, plan = null } = {}) {
  guard.subscribeFocusPlan.mockImplementation((fn) => {
    fn(plan)
    return () => {}
  })
  guard.hasConsent.mockResolvedValue(consent)
  serviceIs({ enabled: serviceOn, running: serviceOn })
  listFocusTargets.mockResolvedValue(targets)
}

describe('GuardStatusCard', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() })
    guard.isFocusGuardSupported.mockReturnValue(true)
    guard.startGuardTest.mockResolvedValue(true)
  })

  it('lists everything missing and sends the user to the disclosure first', async () => {
    setup({ consent: false, targets: [], serviceOn: false })
    const { findByLabelText, getByText, queryByLabelText } = await render(<GuardStatusCard now={NOW} />)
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
    const { findByLabelText, findByText } = await render(<GuardStatusCard now={NOW} />)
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
    const { findByLabelText, findByText, getByLabelText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/None of these apps is on this phone/)).toBeTruthy()
    fireEvent.press(getByLabelText('Choose apps myself'))
    expect(mockNavigate).toHaveBeenCalledWith('FocusGuard')
  })

  it('says when the list could not be saved', async () => {
    setup({ targets: [] })
    guard.addDefaultDistractions.mockRejectedValue(new Error('offline'))
    const { findByLabelText, findByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/Couldn't save the list/)).toBeTruthy()
  })

  it.each([true, false])('stays on the apps step with the error when offline (service on: %s)', async (serviceOn) => {
    setup({ targets: [], serviceOn })
    guard.addDefaultDistractions.mockImplementation(async () => {
      listFocusTargets.mockRejectedValue(new Error('offline'))
      throw new Error('offline')
    })
    const { findByLabelText, findByText, getByLabelText, queryByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/Couldn't save the list/)).toBeTruthy()
    await waitFor(() => expect(getByLabelText('Use this list')).toBeEnabled())
    expect(queryByText(/Couldn't save the list/)).toBeTruthy()
    await refocus()
    expect(getByLabelText('Use this list')).toBeTruthy()
  })

  it('keeps the save error when a partly saved list makes the guard ready', async () => {
    setup({ targets: [] })
    guard.addDefaultDistractions.mockImplementation(async () => {
      listFocusTargets.mockResolvedValue([YT])
      throw new Error('offline')
    })
    const { findByLabelText, findByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText('Guard ready')).toBeTruthy()
    expect(await findByText(/Some apps may not have been saved/)).toBeTruthy()
    await refocus()
    expect(queryByText(/Some apps may not have been saved/)).toBeNull()
  })

  it('drops the app list note once the apps are chosen elsewhere', async () => {
    setup({ targets: [], serviceOn: false })
    guard.addDefaultDistractions.mockResolvedValue([])
    const { findByLabelText, findByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Use this list'))
    expect(await findByText(/None of these apps is on this phone/)).toBeTruthy()
    listFocusTargets.mockResolvedValue([YT])
    await refocus()
    expect(await findByLabelText('Open Accessibility settings')).toBeTruthy()
    expect(queryByText(/None of these apps is on this phone/)).toBeNull()
  })

  it.each([
    ['running', planWith([11, 13]), `The popup is active until ${clockTime(at(13))}.`],
    ['coming up', planWith([15, 16]), `The popup is active from ${clockTime(at(15))}, when your next focus block starts.`],
    ['over', planWith([9, 10]), /^The popup shows once you start something on Focus\./],
    ['unknown', null, 'The popup shows while you focus: after Start, and during planned focus blocks.'],
  ])('ready, says when the popup is active: focus block %s', async (_, plan, text) => {
    setup({ plan })
    const { findByText } = await render(<GuardStatusCard now={NOW} />)
    expect(await findByText('Guard ready')).toBeTruthy()
    expect(await findByText(text)).toBeTruthy()
  })

  it('does not say the popup is off while a test is running', async () => {
    setup({ plan: planWith() })
    const { findByText, findByLabelText, queryByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Test the guard'))
    expect(await findByText(/Now open one of your distracting apps/)).toBeTruthy()
    expect(queryByText(/once you start something on Focus/)).toBeNull()
    await act(async () => guard.subscribeGuardTestAnswers.mock.calls[0][0]('went_back'))
    expect(await findByText(/It works: the popup opened/)).toBeTruthy()
    expect(await findByText(/once you start something on Focus/)).toBeTruthy()
  })

  it('points at Accessibility settings and explains restricted settings', async () => {
    setup({ serviceOn: false })
    const { findByLabelText, findByText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Open Accessibility settings'))
    expect(guard.openAccessibilitySettings).toHaveBeenCalled()
    fireEvent.press(await findByLabelText('Android won’t let you turn it on?'))
    expect(await findByText('3. Tap “Allow restricted settings”')).toBeTruthy()
    fireEvent.press(await findByLabelText('Open App info'))
    expect(guard.openAppSettings).toHaveBeenCalled()
  })

  it('runs the test and reports that the popup opened', async () => {
    setup()
    const { findByText, findByLabelText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Test the guard'))
    expect(await findByText(/Now open one of your distracting apps/)).toBeTruthy()
    expect(await findByLabelText('Test again')).toBeTruthy()
    await act(async () => guard.subscribeGuardTestAnswers.mock.calls[0][0]('went_back'))
    expect(await findByText('It works: the popup opened. You tapped Go back.')).toBeTruthy()
  })

  it('says when the test could not start', async () => {
    setup()
    guard.startGuardTest.mockResolvedValue(false)
    const { findByText, findByLabelText } = await render(<GuardStatusCard now={NOW} />)
    fireEvent.press(await findByLabelText('Test the guard'))
    expect(await findByText(/Couldn't start the test/)).toBeTruthy()
  })

  it('offline, still reports the switch but never claims the list is empty', async () => {
    setup({ serviceOn: false })
    listFocusTargets.mockRejectedValue(new Error('offline'))
    const first = await render(<GuardStatusCard now={NOW} />)
    expect(await first.findByLabelText('Open Accessibility settings')).toBeTruthy()
    await first.unmount()

    serviceIs({ enabled: true, running: true })
    const { findByText, getByLabelText, queryByText } = await render(<GuardStatusCard now={NOW} />)
    expect(await findByText("Couldn't check your app list")).toBeTruthy()
    expect(queryByText('Guard ready')).toBeNull()
    listFocusTargets.mockResolvedValue([YT])
    fireEvent.press(getByLabelText('Try again'))
    await waitFor(() => expect(queryByText('Guard ready')).toBeTruthy())
  })

  it('renders nothing where the guard is unsupported', async () => {
    guard.isFocusGuardSupported.mockReturnValue(false)
    setup()
    const { toJSON } = await render(<GuardStatusCard now={NOW} />)
    expect(toJSON()).toBeNull()
  })

  describe('when the phone gets in the way (ADR-0047)', () => {
    const { OS } = Platform
    let brandSpy = null
    afterEach(async () => {
      await cleanup() // before the real timers are back, or its polling timer is left behind
      jest.useRealTimers()
      Platform.OS = OS
      brandSpy?.mockRestore()
      guard.openPhoneSettings.mockResolvedValue(true)
    })

    /** Pretend to run on a phone of this brand. */
    const onPhone = (Brand) => {
      Platform.OS = 'android'
      brandSpy = jest.spyOn(Platform, 'constants', 'get').mockReturnValue({ Brand, Manufacturer: Brand })
    }
    const BLOCKED_AT = new Date(2026, 10, 30, 11, 50).getTime()

    it('never says ready while Android is not running the guard, and waits before saying it stopped', async () => {
      jest.useFakeTimers()
      setup()
      serviceIs({ enabled: true, running: false })
      const { getByText, queryByText, getByLabelText } = await render(<GuardStatusCard now={NOW} />)
      await act(async () => jest.advanceTimersByTimeAsync(5_000))
      expect(getByText('Checking the guard…')).toBeTruthy()
      expect(queryByText('Guard ready')).toBeNull()
      expect(queryByText('The guard has stopped')).toBeNull()

      await act(async () => jest.advanceTimersByTimeAsync(7_000))
      expect(getByText('The guard has stopped')).toBeTruthy()
      expect(getByText('1. Let Hyperfocus run in the background without battery limits')).toBeTruthy()
      expect(getByText('2. Open App info and tap “Force stop”')).toBeTruthy()
      expect(getByText('3. Open Hyperfocus again and switch the guard on in Accessibility')).toBeTruthy()
      expect(getByText(/open Battery and choose the option without limits/)).toBeTruthy()
      await fireEvent.press(getByLabelText('Open App info for battery'))
      expect(guard.openPhoneSettings).toHaveBeenLastCalledWith('battery')
      await fireEvent.press(getByLabelText('Open App info'))
      expect(guard.openAppSettings).toHaveBeenCalled()

      serviceIs({ enabled: true, running: true })
      await act(async () => jest.advanceTimersByTimeAsync(2_000))
      expect(getByText('Guard ready')).toBeTruthy()
    })

    it('says a normal restart is ready without ever calling it stopped', async () => {
      jest.useFakeTimers()
      setup()
      serviceIs({ enabled: true, running: false })
      const { getByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      serviceIs({ enabled: true, running: true })
      await act(async () => jest.advanceTimersByTimeAsync(3_000))
      expect(getByText('Guard ready')).toBeTruthy()
      expect(queryByText('The guard has stopped')).toBeNull()
    })

    it('adds the maker’s own background setting to the recovery', async () => {
      jest.useFakeTimers()
      onPhone('Redmi')
      setup()
      serviceIs({ enabled: true, running: false })
      const { getByText, getByLabelText } = await render(<GuardStatusCard now={NOW} />)
      await act(async () => jest.advanceTimersByTimeAsync(12_000))
      expect(getByText('2. Let Hyperfocus start in the background')).toBeTruthy()
      expect(getByText('On your phone this is called “Background autostart”.')).toBeTruthy()
      expect(getByText('3. Open App info and tap “Force stop”')).toBeTruthy()
      await fireEvent.press(getByLabelText('Open autostart'))
      expect(guard.openPhoneSettings).toHaveBeenCalledWith('autostart')
    })

    it('a test whose popup the phone blocked says so, not that it works', async () => {
      onPhone('Xiaomi')
      setup()
      const { findByLabelText, findByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      await fireEvent.press(await findByLabelText('Test the guard'))
      expect(await findByText(/Now open one of your distracting apps/)).toBeTruthy()

      serviceIs({ enabled: true, running: true, popupBlockedAt: Date.now() + 1 })
      await returnToApp()
      expect(await findByText('Your phone blocked the popup')).toBeTruthy()
      expect(await findByText(/Display pop-up windows while running in the background”/)).toBeTruthy()
      expect(queryByText(/It works/)).toBeNull()
      expect(queryByText('Guard ready')).toBeNull()
    })

    it('stays on blocked until a popup appears, and lets the user test again', async () => {
      setup()
      serviceIs({ enabled: true, running: true, popupBlockedAt: BLOCKED_AT })
      const { findByLabelText, findByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText('Your phone blocked the popup')).toBeTruthy()
      expect(await findByText(new RegExp(clockTime(new Date(BLOCKED_AT))))).toBeTruthy()

      await fireEvent.press(await findByLabelText('Test the guard'))
      expect(await findByText(/Now open one of your distracting apps/)).toBeTruthy()
      expect(queryByText('Your phone blocked the popup')).toBeNull()

      serviceIs({ enabled: true, running: true })
      await act(async () => guard.subscribeGuardTestAnswers.mock.calls[0][0]('went_back'))
      await returnToApp()
      expect(await findByText('It works: the popup opened. You tapped Go back.')).toBeTruthy()
      expect(await findByText('Guard ready')).toBeTruthy()
    })

    it('says when the test could not start, on the blocked card too', async () => {
      setup()
      serviceIs({ enabled: true, running: true, popupBlockedAt: BLOCKED_AT })
      guard.startGuardTest.mockResolvedValue(false)
      const { findByLabelText, findByText } = await render(<GuardStatusCard now={NOW} />)
      await fireEvent.press(await findByLabelText('Test the guard'))
      expect(await findByText(/Couldn't start the test/)).toBeTruthy()
    })

    it('gives a phone it has no entry for complete steps, one flow for every phone', async () => {
      onPhone('samsung')
      setup()
      serviceIs({ enabled: true, running: true, popupBlockedAt: BLOCKED_AT })
      const { findByText, findByLabelText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText('Your phone blocked the popup')).toBeTruthy()
      for (const [button, page] of [
        ['Open App info', 'popups'],
        ['Open App info for battery', 'battery'],
        ['Open notifications', 'notifications'],
      ]) {
        await fireEvent.press(await findByLabelText(button))
        expect(guard.openPhoneSettings).toHaveBeenLastCalledWith(page)
      }
      expect(queryByText(/On your phone this is called/)).toBeNull()
    })

    it.each(['Xiaomi', 'Redmi', 'POCO'])('adds the names and extra steps known for a %s phone', async (brand) => {
      onPhone(brand)
      setup()
      serviceIs({ enabled: true, running: true, popupBlockedAt: BLOCKED_AT })
      guard.openPhoneSettings.mockImplementation(async (page) => page !== 'autostart')
      const { findByLabelText, findByText } = await render(<GuardStatusCard now={NOW} />)
      expect(
        await findByText('On your phone this is called “Display pop-up windows while running in the background”.'),
      ).toBeTruthy()
      for (const [button, page] of [
        ['Open permissions', 'popups'],
        ['Open App info for battery', 'battery'],
        ['Open notifications', 'notifications'],
        ['Open autostart', 'autostart'],
      ]) {
        await fireEvent.press(await findByLabelText(button))
        expect(guard.openPhoneSettings).toHaveBeenLastCalledWith(page)
      }
      expect(await findByText('Security › Background autostart › Hyperfocus')).toBeTruthy()
      expect(await findByText(/wouldn’t open that page/)).toBeTruthy()
    })

    it('names the maker’s list, and its extra step only once Android refuses the switch', async () => {
      onPhone('Redmi')
      setup({ serviceOn: false })
      const { findByText, findByLabelText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText(/open “Downloaded services”/)).toBeTruthy()
      expect(queryByText(/Quick ball/)).toBeNull()
      await fireEvent.press(await findByLabelText('Android won’t let you turn it on?'))
      expect(await findByText('On your phone this is called “Quick ball”.')).toBeTruthy()
    })

    it('calls the list by Android’s names on a phone without an entry', async () => {
      onPhone('samsung')
      setup({ serviceOn: false })
      const { findByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText(/“Downloaded apps” or “Installed apps”/)).toBeTruthy()
    })

    it('shows no phone help while the guard is ready, whatever the brand', async () => {
      onPhone('Redmi')
      setup()
      const { findByText, queryByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText('Guard ready')).toBeTruthy()
      expect(queryByText(/Your phone|On your phone|settings your/i)).toBeNull()
    })

    it.each([
      ['samsung', { enabled: true, running: true, popupBlockedAt: BLOCKED_AT }],
      ['Xiaomi', { enabled: true, running: true, popupBlockedAt: BLOCKED_AT }],
      ['Redmi', { enabled: true, running: false }],
      ['POCO', { enabled: false, running: false }],
    ])('never names a brand on a %s phone (%j)', async (brand, status) => {
      jest.useFakeTimers()
      onPhone(brand)
      setup()
      serviceIs(status)
      const screen = await render(<GuardStatusCard now={NOW} />)
      await act(async () => jest.advanceTimersByTimeAsync(12_000))
      const shown = JSON.stringify(screen.toJSON())
      expect(shown).toMatch(/blocked the popup|has stopped|popup is off/)
      expect(shown).not.toMatch(/xiaomi|redmi|poco|miui|samsung/i)
    })

    it.each([
      [{ off: ['reminders', 'lastCall', 'timer'] }, /right now reminders, the must-do last call and the timer are switched off\.$/],
      [{ off: ['timer'] }, /right now the timer is switched off\.$/],
      [{ silent: ['lastCall'] }, /right now the must-do last call is silent\.$/],
      [{ hiddenOnLockScreen: ['timer'] }, /right now the timer is hidden on the lock screen\.$/],
      [
        { silent: ['reminders'], hiddenOnLockScreen: ['reminders', 'timer'] },
        /right now reminders are silent; reminders and the timer are hidden on the lock screen\.$/,
      ],
      [{ off: [], silent: [], hiddenOnLockScreen: [] }, /Some phones switch these off/],
    ])('says what Android reports, naming each kind: %j', async (limits, text) => {
      requireOptionalNativeModule.mockReturnValue({ notificationLimits: () => limits, is24HourClock: () => false })
      setup()
      serviceIs({ enabled: true, running: true, popupBlockedAt: BLOCKED_AT })
      const { findByText } = await render(<GuardStatusCard now={NOW} />)
      expect(await findByText(text)).toBeTruthy()
      requireOptionalNativeModule.mockReturnValue(null)
    })
  })
})
