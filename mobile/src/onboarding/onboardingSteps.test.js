/**
 * onboardingSteps.test.js — one card per moment of the app, in order, and
 * the web preview says what it can't show (ADR-0030, ADR-0054).
 */
import { describe, it, expect } from '@jest/globals'
import { onboardingSteps } from './onboardingSteps'

describe('onboardingSteps', () => {
  it('walks through start, drift and finish, each with a title and a line', () => {
    const steps = onboardingSteps()
    expect(steps.map((s) => s.key)).toEqual(['start', 'drift', 'finish'])
    for (const step of steps) expect(step.title && step.body).toBeTruthy()
  })

  it('mentions the preview only in the preview, where there is no popup', () => {
    const words = (preview) => onboardingSteps({ preview }).map((s) => s.body).join(' ')
    expect(words(false)).not.toMatch(/preview/i)
    expect(words(true)).toMatch(/Android app/)
  })
})
