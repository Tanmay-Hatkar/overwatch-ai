/**
 * onboardingStore.native.test.js — on Android the "walkthrough seen" flag
 * lives in SecureStore, and a storage failure reads as "not seen" (ADR-0032).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}))

import * as SecureStore from 'expo-secure-store'
import { ONBOARDING_SEEN_KEY, hasSeenOnboarding, markOnboardingSeen } from './onboardingStore'

beforeEach(() => jest.clearAllMocks())

describe('onboardingStore on Android', () => {
  it('is unseen until marked, then seen', async () => {
    SecureStore.getItemAsync.mockResolvedValueOnce(null)
    expect(await hasSeenOnboarding()).toBe(false)

    await markOnboardingSeen()
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(ONBOARDING_SEEN_KEY, '1')

    SecureStore.getItemAsync.mockResolvedValueOnce('1')
    expect(await hasSeenOnboarding()).toBe(true)
  })

  it('treats storage errors as unseen and never throws', async () => {
    SecureStore.getItemAsync.mockRejectedValueOnce(new Error('keystore locked'))
    expect(await hasSeenOnboarding()).toBe(false)

    SecureStore.setItemAsync.mockRejectedValueOnce(new Error('keystore locked'))
    await expect(markOnboardingSeen()).resolves.toBeUndefined()
  })
})
