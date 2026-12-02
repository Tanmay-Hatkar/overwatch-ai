import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useAuth } from '../contexts/AuthContext'
import { color, font, radius, spacing } from '../theme'

/**
 * LoginScreen — Google sign-in on Android. On web, where the sign-in
 * redirect (overwatch://auth) can't come back to a browser tab, it offers
 * the read-only sample-data preview instead (ADR-0030).
 */
export default function LoginScreen() {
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
      <Text style={styles.wordmark}>Overwatch</Text>
      <Text style={styles.tagline}>Say what you'll do. Get pulled back to it.</Text>

      <Pressable style={styles.button} onPress={handleLogin} disabled={signingIn || loading}>
        {signingIn ? (
          <ActivityIndicator color={color.onAccent} />
        ) : (
          <Text style={styles.buttonText}>Sign in with Google</Text>
        )}
      </Pressable>

      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  )
}

function PreviewLogin({ onEnter, disabled }) {
  return (
    <View style={styles.container}>
      <Text style={styles.wordmark}>Overwatch</Text>
      <Text style={styles.tagline}>Say what you'll do. Get pulled back to it.</Text>

      <Pressable
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        onPress={onEnter}
        disabled={disabled}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>Explore the preview</Text>
      </Pressable>

      <Text style={styles.note}>
        This web version is a preview with sample data. Nothing you do here is saved. Sign-in, reminders and the
        focus guard are in the Android app.
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  wordmark: { color: color.textPrimary, fontSize: 28, fontWeight: '700', marginBottom: spacing.sm },
  tagline: { color: color.textSecondary, fontSize: font.md, marginBottom: 40, textAlign: 'center' },
  button: {
    backgroundColor: color.accent,
    paddingVertical: spacing.md + 2,
    paddingHorizontal: spacing.xxl,
    borderRadius: radius.md,
    minWidth: 220,
    alignItems: 'center',
  },
  pressed: { opacity: 0.8 },
  note: {
    color: color.textMuted,
    fontSize: font.sm + 1,
    lineHeight: 19,
    marginTop: spacing.xl,
    maxWidth: 320,
    textAlign: 'center',
  },
  buttonText: { color: color.onAccent, fontSize: font.lg, fontWeight: '700' },
  error: { color: color.danger, fontSize: font.sm + 1, marginTop: spacing.xl, textAlign: 'center' },
})
