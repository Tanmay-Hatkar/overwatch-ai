/**
 * FocusDisclosureScreen.test.js — the prominent disclosure (ADR-0034):
 * it states what is read, how it's used and what leaves the phone, and
 * nothing is switched on until the user taps "Agree and continue".
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'
import { fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../lib/focusGuard', () => ({
  isFocusGuardSupported: () => true,
  grantConsent: jest.fn(() => Promise.resolve()),
}))
// The header's account avatar reads auth; signed-out state hides it (ADR-0033).
jest.mock('../contexts/AuthContext', () => ({ useOptionalAuth: () => null }))

import { grantConsent } from '../lib/focusGuard'
import FocusDisclosureScreen from './FocusDisclosureScreen'

async function renderScreen() {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() }
  const screen = await render(<FocusDisclosureScreen navigation={navigation} />)
  return { screen, navigation }
}

describe('FocusDisclosureScreen', () => {
  beforeEach(() => jest.clearAllMocks())

  it('discloses the data accessed, its use, and what is shared', async () => {
    const { screen } = await renderScreen()
    expect(await screen.findByText('What it reads')).toBeTruthy()
    expect(screen.getByText(/Accessibility Service/)).toBeTruthy()
    expect(screen.getByText(/never reads what’s on screen/)).toBeTruthy()
    expect(screen.getByText('How it’s used')).toBeTruthy()
    expect(screen.getByText('What leaves your phone')).toBeTruthy()
    expect(screen.getByText(/apps you mark as distracting is saved to your Hyperfocus account/)).toBeTruthy()
    expect(screen.getByText(/apps you actually open, and when, never leave your phone/)).toBeTruthy()
  })

  it('records consent only on an affirmative tap, then opens the app picker', async () => {
    const { screen, navigation } = await renderScreen()
    expect(grantConsent).not.toHaveBeenCalled()
    await fireEvent.press(await screen.findByLabelText('Agree and continue'))
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('FocusGuard'))
    expect(grantConsent).toHaveBeenCalledTimes(1)
  })

  it('"Not now" leaves without consenting', async () => {
    const { screen, navigation } = await renderScreen()
    await fireEvent.press(await screen.findByLabelText('Not now'))
    expect(navigation.goBack).toHaveBeenCalled()
    expect(grantConsent).not.toHaveBeenCalled()
  })
})
