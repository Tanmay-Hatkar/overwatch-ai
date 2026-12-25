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
  guardWindow,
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
  it('offers nothing when the installed list is empty or unknown', () => {
    expect(defaultsToAdd([], [])).toEqual([])
  })
  it('is exactly the seven agreed apps, with unique package names', () => {
    expect(DEFAULT_APP_NAMES).toEqual(['Instagram', 'YouTube', 'TikTok', 'Reddit', 'X', 'Facebook', 'Snapchat'])
    const pkgs = DEFAULT_DISTRACTION_APPS.map((a) => a.packageName)
    expect(new Set(pkgs).size).toBe(pkgs.length)
  })
})

describe('guardWindow', () => {
  const at = (h, m = 0) => new Date(2026, 10, 30, h, m)
  const block = (from, to) => ({ startMillis: from.getTime(), endMillis: to.getTime() })
  const plan = (...blocks) => ({ day: '2026-11-30', blocks })

  it('is active until the end of the running block, exclusive', () => {
    const p = plan(block(at(9), at(10)))
    expect(guardWindow(p, at(9))).toEqual({ phase: 'active', at: at(10) })
    expect(guardWindow(p, at(10))).toEqual({ phase: 'none' })
  })
  it('joins back-to-back and overlapping blocks but not later ones', () => {
    const p = plan(block(at(14), at(15)), block(at(10), at(11)), block(at(9), at(10)), block(at(9, 15), at(9, 30)))
    expect(guardWindow(p, at(9, 20))).toEqual({ phase: 'active', at: at(11) })
  })
  it('gives the start of the next block', () => {
    expect(guardWindow(plan(block(at(16), at(17)), block(at(14), at(15))), at(12))).toEqual({ phase: 'next', at: at(14) })
  })
  it('says none only for a plan of the same day', () => {
    expect(guardWindow(plan(), at(12))).toEqual({ phase: 'none' })
    expect(guardWindow(plan(), new Date(2026, 11, 1, 8))).toBeNull()
    expect(guardWindow(null, at(12))).toBeNull()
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
