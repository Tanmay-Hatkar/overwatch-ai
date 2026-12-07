/**
 * theme.contrast.test.js — every text colour the app draws on a surface
 * meets WCAG AA (4.5:1) in both the light and the dark theme (ADR-0033).
 */
import { describe, it, expect } from '@jest/globals'
import { themes } from './theme'
import { contrastRatio } from './lib/contrast'

// [text token, background token] pairs the screens actually render.
const TEXT_PAIRS = [
  ['textPrimary', 'background'],
  ['textPrimary', 'surface'],
  ['textSecondary', 'background'],
  ['textSecondary', 'surface'],
  ['textSecondary', 'surfaceMuted'],
  ['textMuted', 'background'],
  ['textMuted', 'surface'],
  ['textMuted', 'surfaceMuted'],
  ['onAccent', 'accent'],
  ['accentText', 'background'],
  ['accentText', 'surface'],
  ['accentText', 'accentSoft'],
  ['nowText', 'nowSurface'],
  ['nowTextSecondary', 'nowSurface'],
  ['nowAccent', 'nowSurface'],
  // The Now card's chips and the countdown ring's well.
  ['nowText', 'nowRaised'],
  ['nowTextSecondary', 'nowRaised'],
  // The login hero's orange gradient runs from accent to accentGradientEnd.
  ['onAccent', 'accentGradientEnd'],
  ['earlier', 'background'],
  ['danger', 'surface'],
  ['danger', 'dangerSoft'],
  ['onDanger', 'danger'],
  // Chat's user bubble and the checked chip invert text and canvas.
  ['background', 'textPrimary'],
]

describe('contrastRatio', () => {
  it('matches the WCAG worked values', () => {
    // Black on white is the maximum, 21:1; #777777 on white is the
    // well-known near miss at about 4.48:1.
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2)
    expect(contrastRatio('#FFFFFF', '#F97316')).toBeLessThan(3)
  })
})

describe.each(['light', 'dark'])('%s theme', (scheme) => {
  const { color } = themes[scheme]

  it.each(TEXT_PAIRS)('%s on %s is at least 4.5:1', (text, background) => {
    expect(contrastRatio(color[text], color[background])).toBeGreaterThanOrEqual(4.5)
  })

  it('avoids pure white and pure black for the canvas and body text', () => {
    for (const token of ['background', 'textPrimary']) {
      expect(['#FFFFFF', '#000000']).not.toContain(color[token].toUpperCase())
    }
  })
})
