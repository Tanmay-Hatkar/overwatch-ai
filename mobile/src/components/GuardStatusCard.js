import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Pressable, Text, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { listFocusTargets } from '../api'
import {
  addDefaultDistractions,
  androidTargets,
  hasConsent,
  isFocusGuardSupported,
  openAccessibilitySettings,
  openAppSettings,
  startGuardTest,
  subscribeFocusPlan,
  subscribeGuardTestAnswers,
} from '../lib/focusGuard'
import { BLOCKER, DEFAULT_APP_NAMES, TEST_BLOCK_MS, blockers, guardWindow } from '../lib/guardReadiness'
import { clockTime } from '../lib/today'
import { GUARD_SERVICE, useGuardService } from '../lib/useGuardService'
import { accessibilityListName, isXiaomiPhone } from '../lib/xiaomi'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'
import { LinkButton, StoppedGuardSteps, XiaomiHelp } from './GuardHelp'

const TEST_MINUTES = TEST_BLOCK_MS / 60_000

const COPY = {
  [BLOCKER.CONSENT]: {
    step: 'Read and accept what the guard sees',
    body: 'Hyperfocus can show a popup when you open Instagram or another distracting app during a focus block. First, see exactly what it reads.',
    action: 'See what it reads',
  },
  [BLOCKER.APPS]: {
    step: 'Choose your distracting apps',
    body: `Start with the ones on this phone from: ${DEFAULT_APP_NAMES.join(', ')}. You can change the list any time.`,
    action: 'Use this list',
  },
  [BLOCKER.SERVICE]: {
    step: 'Turn on the guard in Android',
    get body() {
      return `In Accessibility, open ${accessibilityListName()}, tap “Hyperfocus distraction guard” and switch it on.`
    },
    action: 'Open Accessibility settings',
  },
}

const SAVE = { FAILED: 'failed', NONE_INSTALLED: 'none_installed' }

const SAVE_NOTE = {
  [SAVE.FAILED]: "Couldn't save the list. Check your connection and try again.",
  [SAVE.NONE_INSTALLED]: 'None of these apps is on this phone. Tap “Choose apps myself” to pick others.',
}

const TEST_RESULT = {
  went_back: 'You tapped Go now.',
  moved: 'You tapped Move it. On a real block that opens its time.',
  snoozed: 'You tapped 5 more minutes.',
  dismissed: 'You closed it.',
}

/**
 * GuardStatusCard — says exactly what stops the distraction popup (ADR-0034).
 *
 * The popup needs the in-app disclosure accepted, a list of distracting
 * apps and Android's accessibility service on, and stays silent without
 * any of them. The card lists what is missing and gives the first item a
 * button that opens the right screen; consent always comes first. With all
 * in place it shrinks to a "Guard ready" row that says when the popup is
 * active today, with "Test the guard". It says so only while Android is
 * really running the service and the latest popup appeared; otherwise it says
 * what the phone did and how to undo it (ADR-0047). Android-only; renders
 * nothing elsewhere.
 *
 * @param {{now: Date}} props the screen's ticking clock
 */
export default function GuardStatusCard({ now }) {
  const navigation = useNavigation()
  const styles = useStyles()
  const { state, refresh } = useGuardState()
  const { service } = useGuardService()
  const test = useGuardTest(service?.popupBlockedAt ?? 0)
  const [plan, setPlan] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveProblem, setSaveProblem] = useState(null)

  useEffect(() => subscribeFocusPlan(setPlan), [])

  useFocusEffect(useCallback(() => setSaveProblem(null), []))

  if (!state || !service) return null

  async function useCommonApps() {
    setSaving(true)
    setSaveProblem(null)
    try {
      const before = await listFocusTargets()
      const after = await addDefaultDistractions(before)
      if (after.length === before.length) setSaveProblem(SAVE.NONE_INSTALLED)
    } catch {
      setSaveProblem(SAVE.FAILED)
    } finally {
      await refresh()
      setSaving(false)
    }
  }

  const missing = blockers({ ...state, serviceOn: service.state !== GUARD_SERVICE.OFF })
  const openPicker = () => navigation.navigate('FocusGuard')

  if (!missing.length && state.appCount === null) {
    return (
      <View style={styles.ready}>
        <Row icon="cloud-offline-outline" text="Couldn't check your app list" action="Try again" onPress={refresh} />
      </View>
    )
  }

  if (!missing.length && service.state === GUARD_SERVICE.STARTING) {
    return (
      <View style={styles.ready}>
        <Row icon="shield-outline" text="Checking the guard…" />
      </View>
    )
  }

  if (!missing.length && service.state === GUARD_SERVICE.STOPPED) {
    return (
      <View style={styles.card}>
        <CardTitle text="The guard has stopped" />
        <StoppedGuardSteps />
      </View>
    )
  }

  // A running test says for itself how it went, so it isn't judged by an older popup.
  const blocked = service.popupBlockedAt > 0 && !(test.running && !test.blocked)
  if (!missing.length && blocked) {
    return (
      <View style={styles.card}>
        <CardTitle text="Your phone blocked the popup" />
        <Text style={styles.body}>
          {`Hyperfocus tried to show it at ${clockTime(new Date(service.popupBlockedAt))}, but it never appeared. ${
            isXiaomiPhone()
              ? 'Allow the first setting below, then test the guard.'
              : 'In App info, allow Hyperfocus to show pop-ups or start from the background, then test the guard.'
          }`}
        </Text>
        <PrimaryButton label="Test the guard" busy={test.starting} onPress={test.start} />
        {test.note && !test.running && !test.blocked && <Text style={styles.note}>{test.note}</Text>}
        {isXiaomiPhone() ? <XiaomiHelp startOpen /> : <LinkButton label="Open App info" onPress={openAppSettings} />}
      </View>
    )
  }

  if (!missing.length) {
    return (
      <View style={styles.ready}>
        <Row
          icon="shield-checkmark"
          text="Guard ready"
          action={test.running ? 'Test again' : 'Test the guard'}
          busy={test.starting}
          onPress={test.start}
        />
        {test.note && <Text style={styles.note}>{test.note}</Text>}
        {!test.running && <Text style={styles.note}>{windowText(guardWindow(plan, now))}</Text>}
        {saveProblem === SAVE.FAILED && (
          <Text style={styles.note}>Some apps may not have been saved. Tap “Edit apps” to check your list.</Text>
        )}
        <View style={styles.row}>
          <Text style={[styles.note, styles.grow]}>{`${state.appCount} ${state.appCount === 1 ? 'app' : 'apps'} on your list`}</Text>
          <LinkButton label="Edit apps" onPress={openPicker} />
        </View>
        <XiaomiHelp />
      </View>
    )
  }

  const [current, ...later] = missing
  const copy = COPY[current]
  const act = {
    [BLOCKER.CONSENT]: () => navigation.navigate('FocusDisclosure', { returnTo: 'Today' }),
    [BLOCKER.APPS]: useCommonApps,
    [BLOCKER.SERVICE]: openAccessibilitySettings,
  }[current]

  return (
    <View style={styles.card}>
      <CardTitle text="Distraction popup is off" />
      <Text style={styles.step}>{`${missing.length === 1 ? 'Last step' : 'Next'}: ${copy.step}`}</Text>
      <Text style={styles.body}>{copy.body}</Text>
      <PrimaryButton label={copy.action} busy={saving} onPress={act} />
      {current === BLOCKER.APPS && saveProblem && <Text style={styles.note}>{SAVE_NOTE[saveProblem]}</Text>}
      {current === BLOCKER.APPS && <LinkButton label="Choose apps myself" onPress={openPicker} />}
      {current === BLOCKER.SERVICE && <RestrictedHelp />}
      {current === BLOCKER.SERVICE && <XiaomiHelp startOpen />}
      {later.map((b) => (
        <Text key={b} style={styles.note}>{`Then: ${COPY[b].step}`}</Text>
      ))}
    </View>
  )
}

/** A card's headline, with the alert icon. */
function CardTitle({ text }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.row}>
      <Ionicons name="alert-circle-outline" size={20} color={color.earlier} />
      <Text style={styles.title} accessibilityRole="header">
        {text}
      </Text>
    </View>
  )
}

function PrimaryButton({ label, busy, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <Pressable
      style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {busy ? <ActivityIndicator color={color.onAccent} /> : <Text style={styles.primaryText}>{label}</Text>}
    </Pressable>
  )
}

/** When the popup is active, from guardWindow's answer. */
function windowText(window) {
  switch (window?.phase) {
    case 'active':
      return `The popup is active until ${clockTime(window.at)}.`
    case 'next':
      return `The popup is active from ${clockTime(window.at)}, when your next focus block starts.`
    case 'none':
      return "No focus blocks left today, so the popup won't show. Add a task with a time, a length and focus on."
    default:
      return 'The popup shows during your focus blocks.'
  }
}

/**
 * The guard's setup state, re-read when Today gains focus and when the app
 * returns to the front (coming back from Android settings doesn't refocus).
 *
 * @returns {{state: object|null, refresh: () => Promise<void>}} state is
 *   {consent, appCount}, or null until loaded or if unsupported
 */
function useGuardState() {
  const [state, setState] = useState(null)

  const refresh = useCallback(async () => {
    if (!isFocusGuardSupported()) return
    const [consent, appCount] = await Promise.all([
      hasConsent(),
      listFocusTargets().then(
        (targets) => androidTargets(targets).length,
        () => null, // offline: keep the last known count, never claim the list is empty
      ),
    ])
    setState((prev) => ({ consent, appCount: appCount ?? prev?.appCount ?? null }))
  }, [])

  useFocusEffect(
    useCallback(() => {
      refresh()
    }, [refresh]),
  )

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => sub.remove()
  }, [refresh])

  return { state, refresh }
}

/**
 * "Test the guard": start a test, say what to do, and report the result.
 *
 * @param {number} popupBlockedAt when the phone last blocked a popup (epoch ms, 0 for never)
 * @returns {{start: () => Promise<void>, starting: boolean, running: boolean, blocked: boolean, note: string|null}}
 *   blocked: the phone blocked this test's popup
 */
function useGuardTest(popupBlockedAt) {
  const [starting, setStarting] = useState(false)
  const [running, setRunning] = useState(false)
  const [note, setNote] = useState(null)
  const [startedAt, setStartedAt] = useState(Infinity)
  const timer = useRef(null)

  useEffect(() => {
    const unsubscribe = subscribeGuardTestAnswers((outcome) => {
      clearTimeout(timer.current)
      setRunning(false)
      setNote(`It works: the popup opened. ${TEST_RESULT[outcome] ?? ''}`.trim())
    })
    return () => {
      unsubscribe()
      clearTimeout(timer.current)
    }
  }, [])

  async function start() {
    clearTimeout(timer.current)
    setStarting(true)
    setStartedAt(Date.now())
    const ok = await startGuardTest()
    setStarting(false)
    setRunning(ok)
    if (!ok) {
      setNote("Couldn't start the test. Check your connection and try again.")
      return
    }
    setNote(`Test on for ${TEST_MINUTES} minutes. Now open one of your distracting apps.`)
    timer.current = setTimeout(() => {
      setRunning(false)
      setNote('Test over: no popup was answered. Try again and open an app from your list.')
    }, TEST_BLOCK_MS)
  }

  return { start, starting, running, blocked: popupBlockedAt >= startedAt, note }
}

/** Android's extra lock on accessibility for apps installed outside the Play Store. */
function RestrictedHelp() {
  const styles = useStyles()
  const [open, setOpen] = useState(false)
  if (!open) return <LinkButton label="Android won’t let you turn it on?" onPress={() => setOpen(true)} />
  return (
    <View style={styles.unlock}>
      <Text style={styles.body}>
        Android locks this switch for apps installed outside the Play Store. To unlock it:
      </Text>
      <Text style={styles.stepLine}>1. In Accessibility, tap the locked guard once and close Android’s message</Text>
      <Text style={styles.stepLine}>2. Open App info below and tap ⋮ (top right)</Text>
      <Text style={styles.stepLine}>3. Tap “Allow restricted settings”</Text>
      <Text style={styles.stepLine}>4. Come back here, open Accessibility settings and switch it on</Text>
      <LinkButton label="Open App info" onPress={openAppSettings} />
    </View>
  )
}

/** One compact line: icon, text and a text button. */
function Row({ icon, text, action, busy = false, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={styles.row}>
      <Ionicons name={icon} size={18} color={color.accentText} />
      <Text style={styles.rowText}>{text}</Text>
      {busy ? <ActivityIndicator color={color.accent} /> : action && <LinkButton label={action} onPress={onPress} />}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  pressed: { opacity: 0.75 },
  card: {
    marginBottom: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surfaceMuted,
    gap: spacing.sm,
  },
  ready: {
    marginBottom: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: color.accentBorder,
    backgroundColor: color.accentSoft,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowText: { flex: 1, color: color.textPrimary, fontSize: font.md, ...weight('600') },
  grow: { flex: 1 },
  title: { flex: 1, color: color.textPrimary, fontSize: font.lg, ...weight('700') },
  step: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  body: { color: color.textSecondary, fontSize: font.md, lineHeight: 20 },
  primary: { paddingVertical: spacing.md, borderRadius: radius.md, alignItems: 'center', backgroundColor: color.accent },
  primaryText: { color: color.onAccent, fontSize: font.md, ...weight('700') },
  unlock: { gap: spacing.xs },
  stepLine: { color: color.textPrimary, fontSize: font.md, lineHeight: 20 },
  note: { color: color.textSecondary, fontSize: font.sm },
}))
