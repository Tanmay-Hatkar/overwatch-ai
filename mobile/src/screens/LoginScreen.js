import { useState } from 'react'
import { Text, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { useAuth } from '../contexts/AuthContext'
import Button from '../components/Button'
import { makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * LoginScreen — Google sign-in on Android. On web, where the sign-in
 * redirect (hyperfocus://auth) can't come back to a browser tab, it offers
 * the read-only sample-data preview instead (ADR-0030).
 *
 * Laid out after the Stitch "editorial" login (ADR-0033): the wordmark,
 * an orange card quoting the kind of thing you'd tell Hyperfocus, a bold
 * headline with one calm line under it, and a single near-black button.
 */
export default function LoginScreen() {
  const styles = useStyles()
  const { login, error, loading, canPreview, enterPreview } = useAuth()
  const [signingIn, setSigningIn] = useState(false)

  if (canPreview) return <PreviewLogin onEnter={enterPreview} disabled={loading} />

  async function handleLogin() {
    setSigningIn(true)
    try {
      await login()
    } finally {
      setSigningIn(false)
    }
  }

  return (
    <Layout>
      <Button
        label="Sign in with Google"
        variant="inverse"
        size="lg"
        leading={<GoogleLogo />}
        onPress={handleLogin}
        disabled={loading}
        loading={signingIn}
        style={styles.cta}
      />
      {error && <Text style={styles.error}>{error}</Text>}
    </Layout>
  )
}

function PreviewLogin({ onEnter, disabled }) {
  const styles = useStyles()
  return (
    <Layout>
      <Button
        label="Explore the preview"
        icon="arrow-forward"
        iconAfter
        variant="inverse"
        size="lg"
        onPress={onEnter}
        disabled={disabled}
        style={styles.cta}
      />
      <Text style={styles.note}>
        This web version is a preview with sample data. Nothing you do here is saved. Sign-in, reminders and the
        focus guard are in the Android app.
      </Text>
    </Layout>
  )
}

/**
 * The page around the sign-in action: wordmark, hero card, headline.
 */
function Layout({ children }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.container}>
      <View style={styles.column}>
        <View style={styles.brand}>
          <View style={styles.brandGlyph}>
            <Ionicons name="telescope" size={18} color={color.onAccent} />
          </View>
          <Text style={styles.wordmark} accessibilityRole="header">
            Hyperfocus
          </Text>
        </View>
        <HeroCard />
        <Text style={styles.headline}>Plans you'll actually come back to.</Text>
        <Text style={styles.body}>
          Say what you'll do, and get a gentle pull back to it at the time you said. No guilt when the day changes,
          just a calm place to plan forward.
        </Text>
        {children}
      </View>
    </View>
  )
}

/**
 * The orange card: a gradient with two soft circles, and the kind of line
 * you'd say to Hyperfocus. Text on the orange is near-black (ADR-0033).
 */
function HeroCard() {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.hero}>
      {/* The wrapper has no padding: inside the card, the art's 100% would leave out the card's padding. */}
      <View style={styles.heroArt}>
        <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
          <Defs>
            <LinearGradient id="hero" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={color.accentGradientEnd} />
              <Stop offset="1" stopColor={color.accent} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100" height="100" fill="url(#hero)" />
          <Circle cx="96" cy="96" r="30" fill="#FFFFFF" fillOpacity={0.14} />
          <Circle cx="4" cy="4" r="22" fill="#1C1917" fillOpacity={0.06} />
        </Svg>
      </View>
      <View style={styles.heroGlyph}>
        <Ionicons name="sparkles" size={24} color={color.onAccent} />
      </View>
      <Text style={styles.heroQuote}>“I'll start prep at 2:30 today.”</Text>
    </View>
  )
}

/** Google's four-colour "G", for the sign-in button. */
function GoogleLogo() {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      <Path d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z" fill="#4285F4" />
      <Path d="M12 24c3.2 0 6-1.1 8-2.9l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.7-2.1-6.6-4.9L1.6 17.4C3.6 21.3 7.5 24 12 24z" fill="#34A853" />
      <Path d="M5.4 14.5c-.2-.7-.4-1.5-.4-2.5s.1-1.7.4-2.5L1.6 6.6C.6 8.2 0 10.1 0 12s.6 3.8 1.6 5.4l3.8-2.9z" fill="#FBBC05" />
      <Path d="M12 4.8c1.7 0 3.3.6 4.5 1.8l3.4-3.4C17.9 1.2 15.2 0 12 0 7.5 0 3.6 2.7 1.6 6.6l3.8 2.9C6.3 6.9 8.9 4.8 12 4.8z" fill="#EA4335" />
    </Svg>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  container: {
    flex: 1,
    backgroundColor: color.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
  },
  column: { width: '100%', maxWidth: 420 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xxl },
  brandGlyph: {
    width: 32,
    height: 32,
    borderRadius: radius.sm + 2,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: { ...type.headline, ...weight('800'), color: color.textPrimary },
  hero: {
    height: 192,
    borderRadius: radius.xxl,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
    marginBottom: spacing.xxxl,
    ...elevation.raised,
  },
  heroArt: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  heroGlyph: {
    width: 48,
    height: 48,
    borderRadius: radius.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  heroQuote: { ...type.rowTitle, ...weight('700'), color: color.onAccent, textAlign: 'center' },
  headline: { ...type.display, color: color.textPrimary },
  body: { ...type.body, color: color.textSecondary, marginTop: spacing.md },
  cta: { marginTop: spacing.xxxl, borderRadius: radius.lg, minHeight: 56 },
  note: { ...type.footnote, color: color.textMuted, marginTop: spacing.xl, textAlign: 'center' },
  error: { ...type.footnote, color: color.danger, marginTop: spacing.xl, textAlign: 'center' },
}))
