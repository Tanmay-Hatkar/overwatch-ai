import { Platform, StyleSheet, useColorScheme } from 'react-native'

/**
 * theme.js — the design tokens for every screen and component (ADR-0033).
 *
 * Shapes, type and shadows follow the Stitch "bold hero" designs picked in
 * round 3 of the redesign: Plus Jakarta Sans with real bold headings, big
 * rounded cards with soft shadows, a dark Now card with an orange ring.
 *
 * Direction: black, orange and white, tuned for eye comfort. The light
 * theme is a warm off-white canvas (never pure white) with near-black text
 * (never pure black); the dark theme is a near-black canvas (#121212, not
 * pure black) with off-white text. Orange is the single accent, kept for
 * primary actions, the active tab and the Now card. Orange text only
 * appears in its darker `accentText` shade, and labels on an orange fill
 * are near-black, because white on #F97316 is only 2.8:1.
 *
 * The app follows the device light/dark setting: components read the
 * palette through `useTheme()` and build their styles with `makeStyles()`.
 *
 * Every text/background pair used for readable text meets WCAG AA (4.5:1)
 * in both themes; ADR-0033 lists the measured ratios.
 */

const light = {
  // Canvas and surfaces
  background: '#F6F3EE', // warm off-white canvas behind everything
  surface: '#FFFDF9', // sheets, the capture bar, the tab bar
  surfaceMuted: '#EEEAE3', // inputs, segmented tracks, quiet buttons
  surfacePressed: '#E6E1D9',
  border: '#E7E2DA',
  borderStrong: '#CFC8BD',

  // Text
  textPrimary: '#1C1917',
  textSecondary: '#57524C',
  textMuted: '#6B655E',

  // Accent: primary actions, the active tab, the Now card
  accent: '#F97316',
  accentPressed: '#EA580C',
  onAccent: '#1C1917', // labels on an orange fill
  accentText: '#B43B0B', // orange used as text on the canvas or a tint
  accentSoft: '#FDEBDD',
  accentBorder: '#F9CDA8',
  accentGradientEnd: '#FB923C', // the login hero's orange gradient

  // The Now card: an inverse panel, the one strong block on Today
  nowSurface: '#1C1917',
  nowText: '#FAF7F2',
  nowTextSecondary: '#C9C2B8',
  nowAccent: '#FB923C',
  nowTrack: '#3A332E',
  nowRaised: '#2E2925', // chips and the ring's well on the Now card

  // "Still open from earlier": a quiet warm grey, never alarm red, and
  // distinct from the orange accent
  earlier: '#6B5B4E',

  // Destructive actions only (delete, sign out)
  danger: '#B42318',
  dangerSoft: '#FCE8E6',
  onDanger: '#FFFDF9',

  // Read-only Google Calendar events on the Today timeline (ADR-0031): a
  // cool blue so they never read as the user's own (orange) blocks.
  calendar: '#1D4ED8',
  calendarBorder: '#BFD3F5',
  calendarTint: '#EBF1FB',

  thumbOff: '#FFFDF9',
  backdrop: 'rgba(28, 25, 23, 0.45)',
}

const dark = {
  background: '#121212',
  surface: '#1C1B1A',
  surfaceMuted: '#262524',
  surfacePressed: '#302E2C',
  border: '#2C2A28',
  borderStrong: '#46423E',

  textPrimary: '#F2EEE8',
  textSecondary: '#BEB7AE',
  textMuted: '#9E978F',

  accent: '#F97316',
  accentPressed: '#FB8A3C',
  onAccent: '#121212',
  accentText: '#FB923C',
  accentSoft: '#33231A',
  accentBorder: '#5A3518',
  accentGradientEnd: '#FB923C',

  nowSurface: '#2B1F17',
  nowText: '#F2EEE8',
  nowTextSecondary: '#C9C0B5',
  nowAccent: '#FB923C',
  nowTrack: '#4A3426',
  nowRaised: '#3A2B20',

  earlier: '#CDBFB1',

  danger: '#F87171',
  dangerSoft: '#3A1D1D',
  onDanger: '#121212',

  // Read-only Google Calendar events (ADR-0031)
  calendar: '#60A5FA',
  calendarBorder: '#1E3A5F',
  calendarTint: '#17202B',

  thumbOff: '#E7E2DA',
  backdrop: 'rgba(0, 0, 0, 0.6)',
}

/** Soft shadows, as cross-platform boxShadow (Android new arch and web). */
const lightElevation = {
  card: { boxShadow: '0px 2px 6px rgba(17, 17, 17, 0.04)' },
  section: { boxShadow: '0px 8px 24px rgba(17, 17, 17, 0.05)' },
  raised: { boxShadow: '0px 12px 32px rgba(17, 17, 17, 0.12)' },
  hero: { boxShadow: '0px 12px 32px rgba(17, 17, 17, 0.20)' },
  overlay: { boxShadow: '0px 16px 40px rgba(17, 17, 17, 0.20)' },
}

// On a dark canvas shadows barely read; surfaces step up in lightness instead.
const darkElevation = {
  card: {},
  section: {},
  hero: { boxShadow: '0px 12px 32px rgba(249, 115, 22, 0.10)' },
  raised: { boxShadow: '0px 6px 18px rgba(0, 0, 0, 0.45)' },
  overlay: { boxShadow: '0px 16px 40px rgba(0, 0, 0, 0.6)' },
}

/** Both themes, keyed by colour scheme. */
export const themes = {
  light: { scheme: 'light', color: light, elevation: lightElevation },
  dark: { scheme: 'dark', color: dark, elevation: darkElevation },
}

/**
 * The theme for the device's current light/dark setting.
 *
 * Returns:
 *   { scheme, color, elevation } — `scheme` is 'light' or 'dark'.
 */
export function useTheme() {
  return useColorScheme() === 'dark' ? themes.dark : themes.light
}

/**
 * Build a component's styles from the theme, once per scheme.
 *
 * Args:
 *   factory: ({ color, elevation, scheme }) => style object, as passed to
 *     StyleSheet.create.
 *
 * Returns:
 *   A hook, `useStyles()`, returning the StyleSheet for the current scheme.
 */
export function makeStyles(factory) {
  const cache = new Map()
  return function useStyles() {
    const theme = useTheme()
    let styles = cache.get(theme.scheme)
    if (!styles) {
      styles = StyleSheet.create(factory(theme))
      cache.set(theme.scheme, styles)
    }
    return styles
  }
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
  button: 14, // full-width actions, like the Now card's Done
  lg: 16,
  xl: 20, // summary and list cards
  xxl: 24, // the Now card and section cards
  pill: 999,
}

/**
 * Plus Jakarta Sans, one family per weight (loaded in App.js). Android picks
 * a custom font's weight by family name, not fontWeight, so styles say
 * `...weight('700')` instead of `fontWeight: '700'`.
 */
export const family = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
}

const FAMILY_BY_WEIGHT = {
  400: family.regular,
  500: family.medium,
  600: family.semibold,
  700: family.bold,
  800: family.extrabold,
}

/**
 * The font family for a weight.
 *
 * Args:
 *   w: '400' | '500' | '600' | '700' | '800'. Defaults to '400'.
 *
 * Returns:
 *   A style fragment, { fontFamily }.
 */
export function weight(w = '400') {
  return { fontFamily: FAMILY_BY_WEIGHT[w] ?? family.regular }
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
  hero: 32,
}

/** A serif for the morning brief and evening reflection prose. */
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, "Times New Roman", serif' })

/** Ready-made text styles; spread them and add colour. */
export const type = {
  display: { fontSize: font.hero, lineHeight: 38, letterSpacing: -0.6, ...weight('800') },
  largeTitle: { fontSize: font.display - 2, lineHeight: 32, letterSpacing: -0.4, ...weight('800') },
  title: { fontSize: font.xxl, lineHeight: 28, letterSpacing: -0.3, ...weight('700') },
  headline: { fontSize: font.xl, lineHeight: 24, letterSpacing: -0.2, ...weight('700') },
  rowTitle: { fontSize: font.lg, lineHeight: 22, ...weight('600') },
  body: { fontSize: font.lg, lineHeight: 24, ...weight() },
  callout: { fontSize: font.md, lineHeight: 21, ...weight() },
  footnote: { fontSize: font.sm, lineHeight: 18, ...weight() },
  caption: { fontSize: font.xs, lineHeight: 16, ...weight() },
  label: { fontSize: font.xs, lineHeight: 16, letterSpacing: 0.2, ...weight('600') },
  eyebrow: { fontSize: font.xs, lineHeight: 16, letterSpacing: 0.8, textTransform: 'uppercase', ...weight('700') },
}

/** Widest a screen's content column grows on a tablet or desktop browser. */
export const contentMaxWidth = 720

/** Minimum touch target edge, in dp. */
export const touchTarget = 44
