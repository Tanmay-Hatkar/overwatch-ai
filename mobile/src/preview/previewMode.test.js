/**
 * previewMode.test.js — the preview can only ever start in a web build
 * (ADR-0030); native builds must keep signing in for real.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals'
import { Platform } from 'react-native'
import { canUsePreview, isPreviewActive, startPreview, stopPreview } from './previewMode'

afterEach(() => {
  stopPreview()
  jest.restoreAllMocks()
})

describe('previewMode', () => {
  it('is offered and starts on web', () => {
    jest.replaceProperty(Platform, 'OS', 'web')
    expect(canUsePreview()).toBe(true)
    startPreview()
    expect(isPreviewActive()).toBe(true)
    stopPreview()
    expect(isPreviewActive()).toBe(false)
  })

  it('refuses to start on Android', () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    expect(canUsePreview()).toBe(false)
    expect(() => startPreview()).toThrow('only available on web')
    expect(isPreviewActive()).toBe(false)
  })
})
