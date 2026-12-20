/**
 * contrast.js — WCAG 2.x contrast between two sRGB colours, used to keep
 * the theme's text colours readable (ADR-0033).
 */

/**
 * Relative luminance of a #RRGGBB colour (WCAG 2.x definition).
 *
 * @param {string} hex - '#RRGGBB'
 * @returns {number} 0 (black) to 1 (white)
 */
export function luminance(hex) {
  const value = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Contrast ratio between two #RRGGBB colours, from 1 to 21.
 *
 * @param {string} a - '#RRGGBB'
 * @param {string} b - '#RRGGBB'
 * @returns {number} the ratio, e.g. 4.5 for the AA minimum
 */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
