/**
 * TodayScreen.onboarding.test.js — a new device sees the walkthrough on
 * Today; its example button opens chat with a draft and remembers it was
 * seen (ADR-0032). One render per file; see chatScreenTestUtils.js.
 */
import { describe, it, expect, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

jest.mock('../api', () => ({
  listCommitments: jest.fn(() => Promise.resolve([])),
  createCommitment: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
}))
jest.mock('../contexts/AuthContext', () => {
  const auth = { user: { name: 'Ada Lovelace', email: 'ada@example.com' }, logout: () => {}, preview: true }
  // The header's account avatar reads the same state (ADR-0033).
  return { useAuth: () => auth, useOptionalAuth: () => auth }
})
jest.mock('../lib/notifications', () => ({ syncCommitmentReminders: () => {} }))
jest.mock('../lib/ringAlarm', () => ({ reconcileRingAlarms: () => {} }))
jest.mock('../onboarding/onboardingStore', () => ({
  hasSeenOnboarding: jest.fn(() => Promise.resolve(false)),
  markOnboardingSeen: jest.fn(() => Promise.resolve()),
}))

import { markOnboardingSeen } from '../onboarding/onboardingStore'
import { EXAMPLE_CHAT_MESSAGE } from '../onboarding/onboardingSteps'
import TodayScreen from './TodayScreen'

describe('TodayScreen — first-run walkthrough', () => {
  it('shows once on a new device, opens chat with the example, and replays from How it works', async () => {
    const navigation = { navigate: jest.fn() }
    const screen = await render(
      <NavigationContainer>
        <TodayScreen navigation={navigation} />
      </NavigationContainer>,
    )

    await waitFor(() => expect(screen.getByText('Say what you’ll do')).toBeTruthy())
    expect(screen.getByText(/sample data/)).toBeTruthy()

    for (let i = 0; i < 3; i++) {
      await act(async () => {
        fireEvent.press(screen.getByText('Next'))
      })
    }
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Try an example in chat'))
    })
    expect(navigation.navigate).toHaveBeenCalledWith('Chat', { draft: EXAMPLE_CHAT_MESSAGE })
    expect(markOnboardingSeen).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Get pulled back on time')).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByLabelText('How it works'))
    })
    expect(screen.getByText('Say what you’ll do')).toBeTruthy()
  })
})
