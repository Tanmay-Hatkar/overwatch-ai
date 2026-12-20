/**
 * onboardingSteps.test.js — the walkthrough covers the core loop in order,
 * and the web preview's wording fits sample data (ADR-0030, ADR-0032).
 */
import { describe, it, expect } from '@jest/globals'
import { EXAMPLE_CHAT_MESSAGE, onboardingSteps } from './onboardingSteps'

describe('onboardingSteps', () => {
  it('walks through chat, Today, weekly goals and reminders', () => {
    const steps = onboardingSteps()
    expect(steps.map((s) => s.key)).toEqual(['chat', 'today', 'goals', 'reminders'])
    for (const step of steps) {
      expect(step.title).toBeTruthy()
      expect(step.body).toBeTruthy()
      expect(step.icon).toBeTruthy()
    }
    expect(EXAMPLE_CHAT_MESSAGE).toBeTruthy()
  })

  it('in the app, never mentions the preview', () => {
    const text = onboardingSteps({ preview: false }).map((s) => s.body).join(' ')
    expect(text).not.toMatch(/preview|sample/i)
  })

  it('in the preview, says nothing is saved and reminders are Android-only', () => {
    const [chat, today, , reminders] = onboardingSteps({ preview: true })
    expect(chat.body).toMatch(/sample data/)
    expect(chat.body).toMatch(/won’t save/)
    expect(today.body).toMatch(/sample day/)
    expect(reminders.body).toMatch(/Android app/)
    expect(reminders.body).toMatch(/can’t send reminders/)
  })
})
