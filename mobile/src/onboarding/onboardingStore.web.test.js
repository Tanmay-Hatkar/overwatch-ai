/**
 * onboardingStore.web.test.js — in the browser (web preview, ADR-0030)
 * the "walkthrough seen" flag lives in localStorage (ADR-0032).
 */
import { describe, it, expect, jest, beforeEach, afterAll } from '@jest/globals'

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.reject(new Error('SecureStore must not be used on web'))),
  setItemAsync: jest.fn(() => Promise.reject(new Error('SecureStore must not be used on web'))),
}))

import { ONBOARDING_SEEN_KEY, hasSeenOnboarding, markOnboardingSeen } from './onboardingStore'

const saved = globalThis.localStorage
const items = new Map()

beforeEach(() => {
  items.clear()
  globalThis.localStorage = {
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => items.set(k, v),
  }
})
afterAll(() => {
  globalThis.localStorage = saved
})

describe('onboardingStore on web', () => {
  it('remembers the walkthrough in localStorage', async () => {
    expect(await hasSeenOnboarding()).toBe(false)
    await markOnboardingSeen()
    expect(items.get(ONBOARDING_SEEN_KEY)).toBe('1')
    expect(await hasSeenOnboarding()).toBe(true)
  })

  it('reads as unseen when the browser has no localStorage', async () => {
    globalThis.localStorage = undefined
    expect(await hasSeenOnboarding()).toBe(false)
    await expect(markOnboardingSeen()).resolves.toBeUndefined()
  })
})
