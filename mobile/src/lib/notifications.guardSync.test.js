/**
 * notifications.guardSync.test.js — Done on a reminder updates the
 * distraction guard's plan (ADR-0046), so a finished block stops showing
 * the popup. Snooze, and a Done that wasn't saved, leave it alone.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { Platform } from 'react-native'

jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: { setPlan: jest.fn(() => Promise.resolve()) },
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((key) => Promise.resolve(key === 'ow.focusGuard.consent' ? '1' : null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('id')),
  SchedulableTriggerInputTypes: { DATE: 'date' },
}))
jest.mock('../api', () => ({
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(),
  getFocusToday: jest.fn(),
}))

import FocusGuard from '../../modules/focus-guard'
import * as api from '../api'
import { __resetForTests as resetFocusGuard } from './focusGuard'
import { fakeServer, focusBlock, handedOver, settle } from './guardSyncTestUtils'
import { applyReminderAction } from './notifications'

const originalOS = Platform.OS
let server

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
  Platform.OS = 'android'
  server = fakeServer(api, [focusBlock('a'), focusBlock('b')])
})

afterEach(() => {
  Platform.OS = originalOS
})

describe('applyReminderAction — guard plan', () => {
  it('stops guarding a block marked done', async () => {
    await applyReminderAction('DONE', { commitmentId: 'a' })
    await settle()
    expect(handedOver(FocusGuard)).toEqual([['b']])
  })

  it('leaves the plan alone on Snooze', async () => {
    await applyReminderAction('SNOOZE', { commitmentId: 'a' })
    await settle()
    expect(api.getFocusToday).not.toHaveBeenCalled()
  })

  it('leaves the plan alone when Done was not saved', async () => {
    api.updateCommitment.mockRejectedValue(new TypeError('Network request failed'))
    await applyReminderAction('DONE', { commitmentId: 'a' })
    await settle()
    expect(api.getFocusToday).not.toHaveBeenCalled()
  })

  it('keeps the block done when the sync fails', async () => {
    api.getFocusToday.mockRejectedValue(new TypeError('Network request failed'))
    await expect(applyReminderAction('DONE', { commitmentId: 'a' })).resolves.toBeUndefined()
    await settle()
    expect(api.getFocusToday).toHaveBeenCalledTimes(1)
    expect(server.rows[0].status).toBe('done')
  })
})
