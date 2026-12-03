import { useState } from 'react'
import { Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { useAuth } from '../contexts/AuthContext'
import Button from '../components/Button'
import { makeStyles, radius, spacing, type, useTheme } from '../theme'

/**
 * LoginScreen — Google sign-in on Android. On web, where the sign-in
 * redirect (overwatch://auth) can't come back to a browser tab, it offers
 * the read-only sample-data preview instead (ADR-0030).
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
    <View style={styles.container}>
      <View style={styles.column}>
        <Hero />
        <Button
          label="Sign in with Google"
          icon="logo-google"
          size="lg"
          onPress={handleLogin}
          disabled={loading}
          loading={signingIn}
        />
        {error && <Text style={styles.error}>{error}</Text>}
      </View>
    </View>
  )
}

function PreviewLogin({ onEnter, disabled }) {
  const styles = useStyles()
  return (
    <View style={styles.container}>
      <View style={styles.column}>
        <Hero />
        <Button label="Explore the preview" icon="arrow-forward" size="lg" onPress={onEnter} disabled={disabled} />
        <Text style={styles.note}>
          This web version is a preview with sample data. Nothing you do here is saved. Sign-in, reminders and the
          focus guard are in the Android app.
        </Text>
      </View>
    </View>
  )
}

/**
 * The welcome block: app glyph, wordmark and tagline (ADR-0033).
 */
function Hero() {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.hero}>
      <View style={styles.glyph}>
        <Ionicons name="telescope" size={36} color={color.onAccent} />
      </View>
      <Text style={styles.wordmark} accessibilityRole="header">
        Overwatch
      </Text>
      <Text style={styles.tagline}>Say what you'll do. Get pulled back to it.</Text>
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation }) => ({
  container: {
    flex: 1,
    backgroundColor: color.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
  },
  column: { width: '100%', maxWidth: 380 },
  hero: { alignItems: 'center', marginBottom: spacing.xxxl + spacing.lg },
  glyph: {
    width: 80,
    height: 80,
    borderRadius: radius.xl + 4,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xl,
    ...elevation.raised,
  },
  wordmark: { ...type.largeTitle, color: color.textPrimary },
  tagline: { ...type.body, color: color.textSecondary, marginTop: spacing.sm, textAlign: 'center' },
  note: { ...type.footnote, color: color.textMuted, marginTop: spacing.xl, textAlign: 'center' },
  error: { ...type.footnote, color: color.danger, marginTop: spacing.xl, textAlign: 'center' },
}))
