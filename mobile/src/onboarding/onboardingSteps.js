/**
 * onboardingSteps.js — the words of the first-run walkthrough (ADR-0032):
 * three cards, one per moment of the app (ADR-0054): start, drift, finish.
 * The web preview (ADR-0030) has no popup, so that card says where it lives.
 */

/**
 * The walkthrough cards to show.
 *
 * Args:
 *   preview: true while the web sample-data preview is running.
 *
 * Returns:
 *   An array of { key, title, body } cards, in order.
 */
export function onboardingSteps({ preview = false } = {}) {
  return [
    {
      key: 'start',
      title: 'Say the one thing',
      body: 'Type what you’re doing now, pick a time and press Start.',
    },
    {
      key: 'drift',
      title: 'Drift, and hear yourself',
      body: preview
        ? 'In the Android app, opening a distracting app brings your own words back. This preview can’t show that.'
        : 'Open a distracting app and your own words come back. Go back, or take 5 minutes.',
    },
    {
      key: 'finish',
      title: 'Say if you did it',
      body: 'When time is up, answer one question and see how it went in one line.',
    },
  ]
}
