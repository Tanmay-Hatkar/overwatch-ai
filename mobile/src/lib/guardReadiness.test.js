/**
 * guardReadiness.test.js — which parts of the distraction guard are missing,
 * the one-tap default list and the throwaway test block (ADR-0034).
 */
import { describe, it, expect } from '@jest/globals'
import {
  BLOCKER,
  DEFAULT_DISTRACTION_APPS,
  TEST_BLOCK_MS,
  DEFAULT_APP_NAMES,
  blockers,
  defaultsToAdd,
  isTestBlockId,
  testBlock,
} from './guardReadiness'

describe('blockers', () => {
  it('lists everything missing: consent, then apps, then the service', () => {
    expect(blockers({ consent: false, appCount: 0, serviceOn: false })).toEqual([
      BLOCKER.CONSENT,
      BLOCKER.APPS,
      BLOCKER.SERVICE,
    ])
    expect(blockers({ consent: true, appCount: 2, serviceOn: false })).toEqual([BLOCKER.SERVICE])
  })
  it('is empty when everything is in place', () => {
    expect(blockers({ consent: true, appCount: 2, serviceOn: true })).toEqual([])
  })
  it('does not call an unknown app list empty', () => {
    expect(blockers({ consent: true, appCount: null, serviceOn: true })).toEqual([])
  })
})

describe('defaultsToAdd', () => {
  it('keeps only installed defaults not already chosen', () => {
    const installed = [{ packageName: 'com.google.android.youtube' }, { packageName: 'com.instagram.android' }, { packageName: 'com.other' }]
    expect(defaultsToAdd(installed, ['com.instagram.android'])).toEqual(['com.google.android.youtube'])
  })
  it('offers every default when the installed list is unknown', () => {
    expect(defaultsToAdd([], [])).toHaveLength(DEFAULT_DISTRACTION_APPS.length)
  })
  it('is exactly the seven agreed apps, with unique package names', () => {
    expect(DEFAULT_APP_NAMES).toEqual(['Instagram', 'YouTube', 'TikTok', 'Reddit', 'X', 'Facebook', 'Snapchat'])
    const pkgs = DEFAULT_DISTRACTION_APPS.map((a) => a.packageName)
    expect(new Set(pkgs).size).toBe(pkgs.length)
  })
})

describe('testBlock', () => {
  it('ends after TEST_BLOCK_MS and starts before any real block', () => {
    const b = testBlock(1_000_000)
    expect(b.startMillis).toBe(0)
    expect(b.endMillis).toBe(1_000_000 + TEST_BLOCK_MS)
    expect(isTestBlockId(b.id)).toBe(true)
    expect(isTestBlockId('abc')).toBe(false)
  })
})
