import { Platform } from 'react-native'

/**
 * theme.js — the design tokens for every screen and component (ADR-0033).
 *
 * Direction: a calm, warm "paper" planner. A light off-white canvas, white
 * cards with soft shadows, one quiet indigo accent for "now" and primary
 * actions, warm amber kept only for "from earlier", and red only for
 * destructive actions (PRD §5 principle 3: recall, never judgment).
 *
 * Every text/background pair used for readable text meets WCAG AA (4.5:1)
 * on the surfaces it sits on; see ADR-0033 for the measured ratios.
 */

export const color = {
  // Canvas and surfaces
  background: '#F7F5F1', // warm paper canvas behind everything
  surface: '#FFFFFF', // cards, sheets, bars
  surfaceMuted: '#EFECE6', // inputs, segmented tracks, quiet buttons
  surfacePressed: '#E8E4DC',
  border: '#E6E2DA',
  borderStrong: '#D3CEC4',

  // Text
  textPrimary: '#1F1D1A',
  textSecondary: '#5C5750',
  textMuted: '#6E6961',
  onAccent: '#FFFFFF',

  // Accent: "now", primary actions, the active tab
  accent: '#5B5BD6',
  accentPressed: '#4A4AC2',
  accentText: '#4B4BC4', // accent used as text on white/paper
  accentSoft: '#EEEEFB', // tinted backgrounds (now card, chips)
  accentBorder: '#D5D5F6',

  // "Still open from earlier": warm amber, never alarm red
  earlier: '#9A5800',
  earlierSoft: '#FFF5E3',
  earlierBorder: '#F1D9A8',

  // Destructive actions only (delete, sign out)
  danger: '#C62F2F',
  dangerSoft: '#FDECEC',

  // Switch thumb when off
  thumbOff: '#FFFFFF',

  backdrop: 'rgba(31, 29, 26, 0.45)',
}

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
}

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
}

/** Font sizes. Nothing readable goes below `xs` (12). */
export const font = {
  xs: 12,
  sm: 13,
  md: 15,
  lg: 16,
  xl: 18,
  xxl: 22,
  display: 28,
}

/** A serif for the morning brief and evening reflection prose. */
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, "Times New Roman", serif' })

/** Ready-made text styles; spread them and add colour. */
export const type = {
  largeTitle: { fontSize: font.display, lineHeight: 34, fontWeight: '700', letterSpacing: -0.5 },
  title: { fontSize: font.xxl, lineHeight: 28, fontWeight: '700', letterSpacing: -0.3 },
  headline: { fontSize: font.xl, lineHeight: 24, fontWeight: '600', letterSpacing: -0.2 },
  body: { fontSize: font.lg, lineHeight: 22 },
  callout: { fontSize: font.md, lineHeight: 21 },
  footnote: { fontSize: font.sm, lineHeight: 18 },
  caption: { fontSize: font.xs, lineHeight: 16 },
  eyebrow: { fontSize: font.xs, lineHeight: 16, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
}

/** Soft shadows, as cross-platform boxShadow (Android new arch and web). */
export const elevation = {
  card: { boxShadow: '0px 1px 3px rgba(31, 29, 26, 0.06), 0px 1px 2px rgba(31, 29, 26, 0.04)' },
  raised: { boxShadow: '0px 6px 20px rgba(31, 29, 26, 0.10)' },
  overlay: { boxShadow: '0px 16px 40px rgba(31, 29, 26, 0.20)' },
}

/** Widest a screen's content column grows on a tablet or desktop browser. */
export const contentMaxWidth = 720

/** Minimum touch target edge, in dp. */
export const touchTarget = 44
