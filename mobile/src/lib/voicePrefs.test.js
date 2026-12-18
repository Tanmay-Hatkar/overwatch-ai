/**
 * voicePrefs.test.js — the "read replies aloud" choice is kept on the
 * device, defaults to on, and a storage failure never breaks chat (ADR-0039).
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals'

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}))

import * as SecureStore from 'expo-secure-store'
import { AUTO_READ_KEY, readAutoRead, writeAutoRead } from './voicePrefs'

beforeEach(() => jest.clearAllMocks())

describe('voicePrefs', () => {
  it('is on until turned off, and remembers the choice', async () => {
    SecureStore.getItemAsync.mockResolvedValueOnce(null)
    expect(await readAutoRead()).toBe(true)

    await writeAutoRead(false)
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(AUTO_READ_KEY, '0')
    SecureStore.getItemAsync.mockResolvedValueOnce('0')
    expect(await readAutoRead()).toBe(false)

    await writeAutoRead(true)
    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(AUTO_READ_KEY, '1')
    SecureStore.getItemAsync.mockResolvedValueOnce('1')
    expect(await readAutoRead()).toBe(true)
  })

  it('falls back to on and never throws when storage fails', async () => {
    SecureStore.getItemAsync.mockRejectedValueOnce(new Error('keystore locked'))
    expect(await readAutoRead()).toBe(true)
    SecureStore.setItemAsync.mockRejectedValueOnce(new Error('keystore locked'))
    await expect(writeAutoRead(false)).resolves.toBeUndefined()
  })
})
