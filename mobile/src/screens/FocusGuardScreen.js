import { useCallback, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import ScreenHeader from '../components/ScreenHeader'
import { BackButton } from './FocusDisclosureScreen'
import ConfirmModal from '../components/ConfirmModal'
import { BLOCKED_POPUP_TITLE, BlockedPopupSteps, StoppedGuardSteps, XiaomiHelp } from '../components/GuardHelp'
import { listFocusTargets } from '../api'
import {
  androidTargets,
  hasConsent,
  listLaunchableApps,
  openAccessibilitySettings,
  setAppDistracting,
  syncFocusPlan,
  withdrawConsent,
} from '../lib/focusGuard'
import { GUARD_SERVICE, useGuardService } from '../lib/useGuardService'
import { font, makeStyles, radius, spacing, useTheme, weight } from '../theme'

const STATUS = {
  [GUARD_SERVICE.RUNNING]: {
    title: 'Guard is on',
    body: 'During your focus blocks, opening an app below shows a reminder of your plan.',
  },
  [GUARD_SERVICE.STARTING]: { title: 'Checking the guard…' },
  [GUARD_SERVICE.STOPPED]: { title: 'The guard has stopped' },
  [GUARD_SERVICE.BLOCKED]: { title: BLOCKED_POPUP_TITLE },
  [GUARD_SERVICE.OFF]: {
    title: 'One more step',
    body: 'Turn on “Hyperfocus distraction guard” in Android’s Accessibility settings.',
  },
}

/**
 * FocusGuardScreen — pick the apps that distract you (ADR-0034).
 *
 * Shows whether Android is running the accessibility service (with a shortcut
 * to its settings) and whether the phone blocked its latest popup, then every launchable app with a switch. A switch
 * writes an android_package target through the focus targets API
 * (ADR-0029) and re-syncs the plan the native guard evaluates. Reached
 * only after the disclosure was accepted; without consent it hands over
 * to FocusDisclosureScreen.
 */
export default function FocusGuardScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  const [loading, setLoading] = useState(true)
  const { service } = useGuardService()
  const [apps, setApps] = useState([])
  const [targets, setTargets] = useState([])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(null) // package being saved
  const [confirmOff, setConfirmOff] = useState(false)

  const load = useCallback(async () => {
    if (!(await hasConsent())) {
      navigation.navigate('FocusDisclosure')
      return
    }
    try {
      const [installed, saved] = await Promise.all([listLaunchableApps(), listFocusTargets()])
      setApps(installed)
      setTargets(saved)
    } catch (err) {
      Alert.alert('Could not load your apps', err.message || 'Try again.')
    } finally {
      setLoading(false)
    }
  }, [navigation])

  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  const chosen = useMemo(() => new Set(androidTargets(targets).map((t) => t.value)), [targets])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const known = new Set(apps.map((a) => a.packageName))
    // Targets for apps no longer installed still show, so they can be removed.
    const orphans = [...chosen].filter((p) => !known.has(p)).map((p) => ({ packageName: p, label: p }))
    return [...orphans, ...apps]
      .filter((a) => !q || a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q))
      .sort((a, b) => Number(chosen.has(b.packageName)) - Number(chosen.has(a.packageName)))
  }, [apps, chosen, query])

  async function toggle(app, distracting) {
    setBusy(app.packageName)
    try {
      const next = await setAppDistracting(app.packageName, distracting, targets)
      setTargets(next)
      await syncFocusPlan()
    } catch (err) {
      Alert.alert("Couldn't save", err.message || 'Try again.')
    } finally {
      setBusy(null)
    }
  }

  async function turnOff() {
    setConfirmOff(false)
    await withdrawConsent()
    navigation.goBack()
  }

  if (loading || !service) {
    return (
      <View style={styles.container}>
        <ScreenHeader title="Distraction guard" right={<BackButton onPress={() => navigation.goBack()} />} />
        <View style={styles.center}>
          <ActivityIndicator color={color.accent} />
        </View>
      </View>
    )
  }

  const serviceOn = service.state === GUARD_SERVICE.RUNNING
  const blocked = service.state === GUARD_SERVICE.BLOCKED
  const status = STATUS[service.state]
  const header = (
    <View>
      <View style={[styles.status, serviceOn ? styles.statusOn : styles.statusOff]}>
        <Ionicons
          name={serviceOn ? 'shield-checkmark' : 'alert-circle-outline'}
          size={20}
          color={serviceOn ? color.accentText : color.earlier}
        />
        <View style={styles.statusText}>
          <Text style={styles.statusTitle}>{status.title}</Text>
          {status.body && <Text style={styles.statusBody}>{status.body}</Text>}
          {service.state === GUARD_SERVICE.STOPPED && <StoppedGuardSteps />}
          {blocked && (
            <BlockedPopupSteps blockedAt={service.popupBlockedAt}>
              <Text style={styles.statusBody}>“Test the guard” is on the Today screen.</Text>
            </BlockedPopupSteps>
          )}
        </View>
      </View>
      {service.state === GUARD_SERVICE.OFF && (
        <Pressable
          style={({ pressed }) => [styles.settingsBtn, pressed && styles.pressed]}
          onPress={openAccessibilitySettings}
          accessibilityRole="button"
          accessibilityLabel="Open Accessibility settings"
        >
          <Text style={styles.settingsText}>Open Accessibility settings</Text>
        </Pressable>
      )}
      {!blocked && <XiaomiHelp />}
      <Text style={styles.sectionTitle}>Distracting apps</Text>
      <Text style={styles.sectionSub}>
        {chosen.size === 0 ? 'Pick the apps that pull you away.' : `${chosen.size} picked`}
      </Text>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search apps"
        placeholderTextColor={color.textMuted}
        accessibilityLabel="Search apps"
      />
    </View>
  )

  return (
    <View style={styles.container}>
      <ScreenHeader title="Distraction guard" right={<BackButton onPress={() => navigation.goBack()} />} />
      <FlatList
        data={rows}
        keyExtractor={(a) => a.packageName}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowLabel} numberOfLines={1}>
                {item.label}
              </Text>
              <Text style={styles.rowPackage} numberOfLines={1}>
                {item.packageName}
              </Text>
            </View>
            <Switch
              value={chosen.has(item.packageName)}
              onValueChange={(v) => toggle(item, v)}
              disabled={busy !== null}
              trackColor={{ true: color.accentBorder, false: color.border }}
              thumbColor={chosen.has(item.packageName) ? color.accent : color.textSecondary}
              accessibilityLabel={`${item.label} is distracting`}
            />
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No apps found.</Text>}
        ListFooterComponent={
          <Pressable
            style={({ pressed }) => [styles.offBtn, pressed && styles.pressed]}
            onPress={() => setConfirmOff(true)}
            accessibilityRole="button"
            accessibilityLabel="Turn off distraction guard"
          >
            <Text style={styles.offText}>Turn off distraction guard</Text>
          </Pressable>
        }
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
      />

      <ConfirmModal
        visible={confirmOff}
        title="Turn off the guard?"
        message="Hyperfocus stops checking apps right away and forgets your plan on this phone. You can also switch the service off in Android's Accessibility settings."
        confirmLabel="Turn off"
        destructive
        onConfirm={turnOff}
        onCancel={() => setConfirmOff(false)}
      />
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.lg },
  pressed: { opacity: 0.75 },
  status: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  statusOn: { backgroundColor: color.accentSoft, borderColor: color.accentBorder },
  statusOff: { backgroundColor: color.surfaceMuted, borderColor: color.border },
  statusText: { flex: 1 },
  statusTitle: { color: color.textPrimary, fontSize: font.lg, ...weight('700') },
  statusBody: { color: color.textSecondary, fontSize: font.md, lineHeight: 20, marginTop: 2 },
  settingsBtn: {
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    backgroundColor: color.accent,
  },
  settingsText: { color: color.onAccent, fontSize: font.md, ...weight('700') },
  sectionTitle: { color: color.textPrimary, fontSize: font.xl, ...weight('700'), marginTop: spacing.xl },
  sectionSub: { color: color.textMuted, fontSize: font.md, marginTop: 2 },
  search: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    height: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: color.surfaceMuted,
    borderWidth: 1,
    borderColor: color.border,
    color: color.textPrimary,
    fontSize: font.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: color.border,
  },
  rowText: { flex: 1 },
  rowLabel: { color: color.textPrimary, fontSize: font.lg },
  rowPackage: { color: color.textMuted, fontSize: font.xs, marginTop: 2 },
  empty: { color: color.textMuted, fontSize: font.md, textAlign: 'center', marginTop: spacing.xl },
  offBtn: { marginTop: spacing.xxl, paddingVertical: spacing.md, alignItems: 'center' },
  offText: { color: color.danger, fontSize: font.md, ...weight('600') },
}))
