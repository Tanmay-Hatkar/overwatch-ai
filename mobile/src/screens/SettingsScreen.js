import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, AppState, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { connectCalendar, disconnectCalendar, getCalendarConnection } from '../api'
import { useAuth } from '../contexts/AuthContext'
import { calendarErrorMessage } from '../lib/googleCalendar'
import ScreenHeader from '../components/ScreenHeader'
import IconButton from '../components/IconButton'
import Button from '../components/Button'
import ConfirmModal from '../components/ConfirmModal'
import SegmentedControl from '../components/SegmentedControl'
import {
  canUseFullScreenAlerts,
  DEFAULT_INTENSITY,
  getNudgeIntensity,
  INTENSITIES,
  isTaskNudgesSupported,
  openFullScreenAlertSettings,
  setNudgeIntensity,
} from '../lib/taskNudges'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * SettingsScreen — the account and its connections (ADR-0031).
 *
 * Google Calendar: Connect opens Google's consent screen in the system
 * browser (read-only access); once linked, today's events show on the
 * Today timeline. Disconnect revokes the access and forgets the token.
 * Nudges (ADR-0044, Android): how hard the starred must-do's nudges push,
 * Chill / Normal / Unhinged. Other tasks always get one quiet nudge.
 * Sign out lives here too, under the account. Opened from Today's header;
 * a hidden route in the tab navigator (ADR-0033), so back returns to Today.
 */
export default function SettingsScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  const { user, logout } = useAuth()
  // null while unknown (loading, or the check failed), else a boolean
  const [connected, setConnected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null) // 'disconnect' | 'signout' | null
  const [intensity, setIntensity] = useState(DEFAULT_INTENSITY)
  const [fullScreenOk, setFullScreenOk] = useState(true)

  const loadConnection = useCallback(async () => {
    try {
      const { connected: isConnected } = await getCalendarConnection()
      setConnected(isConnected)
    } catch {
      setConnected(null)
    }
  }, [])

  useFocusEffect(
    useCallback(() => {
      loadConnection()
      getNudgeIntensity().then(setIntensity)
      canUseFullScreenAlerts().then(setFullScreenOk)
    }, [loadConnection]),
  )

  // Coming back from Android's full-screen switch ("Allow" below) doesn't
  // refocus this screen, so check again whenever the app returns.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') canUseFullScreenAlerts().then(setFullScreenOk)
    })
    return () => subscription.remove()
  }, [])

  function pickIntensity(value) {
    setIntensity(value)
    setNudgeIntensity(value)
  }

  async function handleConnect() {
    setBusy(true)
    try {
      await connectCalendar()
      setConnected(true)
    } catch (err) {
      if (err?.message !== 'calendar_cancelled') Alert.alert('Google Calendar', calendarErrorMessage(err))
      await loadConnection()
    } finally {
      setBusy(false)
    }
  }

  async function handleDisconnect() {
    setConfirm(null)
    setBusy(true)
    try {
      await disconnectCalendar()
      setConnected(false)
    } catch (err) {
      Alert.alert("Couldn't disconnect", err.message || 'Try again.')
    } finally {
      setBusy(false)
    }
  }

  const back = <IconButton icon="close" label="Back" tone="plain" size={24} onPress={() => navigation.goBack()} />

  return (
    <View style={styles.container}>
      <ScreenHeader title="Settings" right={back} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + insets.bottom }]}>
        <Text style={styles.sectionTitle}>Calendar</Text>
        <View style={styles.card}>
          <View style={styles.rowTop}>
            <View style={styles.glyph}>
              <Ionicons name="calendar-outline" size={18} color={color.calendar} />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>Google Calendar</Text>
              <Text style={styles.rowSub}>{calendarStatusText(connected)}</Text>
            </View>
          </View>
          <CalendarAction
            connected={connected}
            busy={busy}
            spinnerColor={color.accent}
            onConnect={handleConnect}
            onDisconnect={() => setConfirm('disconnect')}
          />
        </View>
        <Text style={styles.footnote}>
          Read-only. Hyperfocus never changes your calendar; it only shows today’s events next to your plan.
        </Text>

        {isTaskNudgesSupported() && (
          <>
            <Text style={styles.sectionTitle}>Must-do nudges</Text>
            <SegmentedControl options={INTENSITIES} value={intensity} onChange={pickIntensity} />
            <Text style={styles.footnote}>
              {INTENSITIES.find((i) => i.value === intensity)?.description} Only your starred must-do escalates; other
              tasks get one quiet nudge.
            </Text>
            {intensity !== 'chill' && !fullScreenOk && (
              <View style={[styles.card, styles.fullScreenCard]}>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>Let the last call fill the screen</Text>
                  <Text style={styles.rowSub}>
                    Android has full-screen alerts off for Hyperfocus, so the late-day last call shows as a normal
                    notification.
                  </Text>
                </View>
                <Button label="Allow" variant="secondary" onPress={openFullScreenAlertSettings} />
              </View>
            )}
          </>
        )}

        <Text style={styles.sectionTitle}>Account</Text>
        <View style={styles.card}>
          <View>
            <Text style={styles.rowTitle}>{user?.name}</Text>
            <Text style={styles.rowSub}>{user?.email}</Text>
          </View>
          <Button label="Sign out" variant="dangerGhost" onPress={() => setConfirm('signout')} />
        </View>
      </ScrollView>

      <ConfirmModal
        visible={confirm === 'disconnect'}
        title="Disconnect Google Calendar?"
        message="Today's events will stop showing on your timeline."
        confirmLabel="Disconnect"
        destructive
        onConfirm={handleDisconnect}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmModal
        visible={confirm === 'signout'}
        title="Sign out?"
        message={user?.email}
        confirmLabel="Sign out"
        destructive
        onConfirm={() => {
          setConfirm(null)
          logout()
        }}
        onCancel={() => setConfirm(null)}
      />
    </View>
  )
}

function calendarStatusText(connected) {
  if (connected === true) return 'Connected — today’s events are on your timeline'
  if (connected === false) return 'Not connected'
  return 'Checking…'
}

function CalendarAction({ connected, busy, spinnerColor, onConnect, onDisconnect }) {
  if (busy) return <ActivityIndicator style={{ height: 44 }} color={spinnerColor} />
  if (connected === true) return <Button label="Disconnect" variant="secondary" onPress={onDisconnect} />
  return <Button label="Connect Google Calendar" icon="calendar-outline" onPress={onConnect} />
}

const useStyles = makeStyles(({ color, elevation }) => ({
  container: { flex: 1, backgroundColor: color.background },
  content: { padding: spacing.xl },
  sectionTitle: { ...type.eyebrow, color: color.textMuted, marginTop: spacing.lg, marginBottom: spacing.sm },
  card: {
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
    ...elevation.card,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  glyph: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: color.calendarTint,
    borderWidth: 1,
    borderColor: color.calendarBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1 },
  fullScreenCard: { marginTop: spacing.md },
  rowTitle: { color: color.textPrimary, fontSize: font.lg, ...weight('700') },
  rowSub: { color: color.textSecondary, fontSize: font.sm, marginTop: 2 },
  footnote: { color: color.textMuted, fontSize: font.sm, marginTop: spacing.sm, lineHeight: 18 },
}))
