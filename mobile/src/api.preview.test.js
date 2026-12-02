/**
 * api.preview.test.js — while the web preview runs (ADR-0030), every API
 * call is answered from sample data: no fetch, no stored token read.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals'
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(() => Promise.resolve('real-token')),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { apiBaseUrl: 'https://api.test' } } },
}))

jest.mock('../modules/widget', () => ({
  __esModule: true,
  default: { configure: jest.fn(), clear: jest.fn(), refreshNow: jest.fn() },
}))

import { listCommitments, sendChatMessage, getCurrentUser } from './api'
import { startPreview, stopPreview } from './preview/previewMode'

afterEach(() => {
  stopPreview()
  jest.restoreAllMocks()
})

describe('api.js — web preview', () => {
  it('answers from sample data without the network or the stored token', async () => {
    jest.replaceProperty(Platform, 'OS', 'web')
    global.fetch = jest.fn()
    startPreview()

    expect((await listCommitments()).length).toBeGreaterThan(0)
    expect((await getCurrentUser()).name).toBe('Preview')
    expect((await sendChatMessage('hi', [], 'UTC')).intent).toBe('general')

    expect(global.fetch).not.toHaveBeenCalled()
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled()
  })

  it('goes back to the real backend once the preview stops', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: true, status: 200, statusText: 'OK', json: () => Promise.resolve([]) }),
    )
    await listCommitments()
    expect(global.fetch).toHaveBeenCalledWith('https://api.test/commitments', expect.anything())
  })
})
