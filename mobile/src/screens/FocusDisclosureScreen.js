import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import ScreenHeader from '../components/ScreenHeader'
import IconButton from '../components/IconButton'
import { grantConsent, isFocusGuardSupported } from '../lib/focusGuard'
import { isUsageLogEnabled, onUsageLogEnabledChange, track } from '../lib/usageLog'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

/**
 * The prominent disclosure for the distraction guard's use of the
 * Accessibility Service API (ADR-0034, Google Play's accessibility and
 * prominent-disclosure policies). It stands alone (not bundled with any
 * other permission or the privacy policy), says what is read, how it is
 * used and what is shared, and nothing is switched on until the user taps
 * "Agree". "Not now" leaves everything off.
 *
 * What leaves the phone depends on the private usage log (ADR-0036): while
 * it is on for this account, the apps opened during focus blocks are sent
 * to the user's own server, and the disclosure says so.
 */
const SHARED_ALWAYS =
  'The list of apps you mark as distracting is saved to your Hyperfocus account. '
const SHARED_WITHOUT_LOG =
  'The apps you actually open, and when, never leave your phone. Otherwise Hyperfocus’s server only ' +
  'gets what you chose on a reminder (went back, moved it, snoozed, or dismissed) and when.'
const SHARED_WITH_LOG =
  'While your private usage log is on, the names of apps you open during focus blocks, and when, are ' +
  'sent to your own Hyperfocus server, along with what you chose on a reminder (went back, moved it, ' +
  'snoozed, or dismissed).'

/**
 * The disclosure's points.
 *
 * @param {boolean} usageLogOn whether the private usage log is on for this account
 * @returns {Array<{icon: string, title: string, body: string}>}
 */
export function disclosurePoints(usageLogOn) {
  return [
    {
      icon: 'eye-outline',
      title: 'What it reads',
      body:
        'Hyperfocus uses Android’s Accessibility Service to see the name of the app on your screen. ' +
        'Only the app’s name, nothing else: it never reads what’s on screen, what you type, or your ' +
        'notifications, and it never taps or does anything for you.',
    },
    {
      icon: 'time-outline',
      title: 'How it’s used',
      body:
        'On your phone, that name is compared with the apps you mark as distracting. If one opens ' +
        'while you focus, after Start or in a focus block you planned, Hyperfocus shows a reminder of ' +
        'what you said you’d do. At any other time nothing happens.',
    },
    {
      icon: 'lock-closed-outline',
      title: 'What leaves your phone',
      body: SHARED_ALWAYS + (usageLogOn ? SHARED_WITH_LOG : SHARED_WITHOUT_LOG),
    },
    {
      icon: 'power-outline',
      title: 'You’re in control',
      body:
        'After you agree, you turn the service on yourself in Android Settings › Accessibility. ' +
        'You can turn it off at any time there or in Hyperfocus.',
    },
  ]
}

/** Closes a guard screen; its header has no tab bar to leave by (ADR-0033). */
export function BackButton({ onPress }) {
  return <IconButton icon="close" label="Back" tone="plain" size={24} onPress={onPress} />
}

export default function FocusDisclosureScreen({ navigation, route }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  const [saving, setSaving] = useState(false)
  const supported = isFocusGuardSupported()
  const [usageLogOn, setUsageLogOn] = useState(isUsageLogEnabled)

  useEffect(() => {
    setUsageLogOn(isUsageLogEnabled())
    return onUsageLogEnabledChange(setUsageLogOn)
  }, [])

  async function handleAgree() {
    setSaving(true)
    track('permission_result', { permission: 'focus_guard_disclosure', granted: true })
    await grantConsent()
    setSaving(false)
    // The Today card walks through the rest of the setup itself.
    navigation.goBack()
    navigation.navigate(route?.params?.returnTo ?? 'FocusGuard')
  }

  return (
    <View style={styles.container}>
      <ScreenHeader title="Distraction guard" right={<BackButton onPress={() => navigation.goBack()} />} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + insets.bottom }]}>
        <Text style={styles.heading} accessibilityRole="header">
          Before you turn it on
        </Text>
        <Text style={styles.lead}>
          The distraction guard keeps your focus blocks on track by noticing when you open an app you find
          distracting. Here is exactly what that needs.
        </Text>

        {disclosurePoints(usageLogOn).map((p) => (
          <View key={p.title} style={styles.point}>
            <View style={styles.pointIcon}>
              <Ionicons name={p.icon} size={18} color={color.accentText} />
            </View>
            <View style={styles.pointText}>
              <Text style={styles.pointTitle}>{p.title}</Text>
              <Text style={styles.pointBody}>{p.body}</Text>
            </View>
          </View>
        ))}

        {supported ? (
          <View style={styles.actions}>
            <Pressable
              style={({ pressed }) => [styles.btn, styles.agreeBtn, pressed && styles.pressed]}
              onPress={handleAgree}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Agree and continue"
            >
              {saving ? (
                <ActivityIndicator color={color.onAccent} />
              ) : (
                <Text style={styles.agreeText}>Agree and continue</Text>
              )}
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.btn, styles.declineBtn, pressed && styles.pressed]}
              onPress={() => {
                track('permission_result', { permission: 'focus_guard_disclosure', granted: false })
                navigation.goBack()
              }}
              accessibilityRole="button"
              accessibilityLabel="Not now"
            >
              <Text style={styles.declineText}>Not now</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={styles.unsupported}>The distraction guard is available on Android for now.</Text>
        )}
      </ScrollView>
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  content: { padding: spacing.xl },
  heading: { color: color.textPrimary, fontSize: font.xxl, ...weight('800'), letterSpacing: -0.3 },
  lead: { color: color.textSecondary, fontSize: font.lg, lineHeight: 22, marginTop: spacing.sm, marginBottom: spacing.lg },
  point: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    marginBottom: spacing.sm,
    backgroundColor: color.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: color.border,
  },
  pointIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointText: { flex: 1 },
  pointTitle: { color: color.textPrimary, fontSize: font.lg, ...weight('700') },
  pointBody: { color: color.textSecondary, fontSize: font.md, lineHeight: 20, marginTop: spacing.xs },
  actions: { gap: spacing.sm, marginTop: spacing.xl },
  btn: { paddingVertical: spacing.md + 2, borderRadius: radius.md, alignItems: 'center' },
  pressed: { opacity: 0.75 },
  agreeBtn: { backgroundColor: color.accent },
  agreeText: { color: color.onAccent, fontSize: font.lg, ...weight('700') },
  declineBtn: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  declineText: { color: color.textSecondary, fontSize: font.lg, ...weight('600') },
  unsupported: { color: color.textMuted, fontSize: font.md, marginTop: spacing.xl, textAlign: 'center' },
}))
