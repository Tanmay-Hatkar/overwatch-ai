import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { openAppSettings, openPhoneSettings } from '../lib/focusGuard'
import { clockTime } from '../lib/today'
import { XIAOMI_SETTINGS, isXiaomiPhone } from '../lib/xiaomi'
import { font, makeStyles, spacing, weight } from '../theme'

/** A text button that starts at the left edge of its text. */
export function LinkButton({ label, onPress }) {
  const styles = useStyles()
  return (
    <Pressable
      onPress={onPress}
      hitSlop={spacing.sm}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  )
}

/**
 * How to bring back a guard the phone has stopped (ADR-0047). Switching it
 * off and on again is not enough: only a force stop clears the dead service.
 */
export function StoppedGuardSteps() {
  const styles = useStyles()
  const xiaomi = isXiaomiPhone()
  const steps = [
    xiaomi && 'Allow Background autostart for Hyperfocus, or this will happen again',
    'Open App info and tap “Force stop”',
    'Open Hyperfocus again and switch the guard on in Accessibility',
  ].filter(Boolean)
  return (
    <View style={styles.block}>
      <Text style={styles.body}>
        It is still switched on in Android, but the phone stopped it, so no popup will show. To bring it back:
      </Text>
      {steps.map((step, i) => (
        <Text key={step} style={styles.step}>{`${i + 1}. ${step}`}</Text>
      ))}
      {xiaomi && <LinkButton label="Open autostart" onPress={() => openPhoneSettings('autostart')} />}
      <LinkButton label="Open App info" onPress={openAppSettings} />
    </View>
  )
}

/** The headline that goes with BlockedPopupSteps. */
export const BLOCKED_POPUP_TITLE = 'Your phone blocked the popup'

/**
 * What to allow after the phone kept the popup from appearing (ADR-0047).
 *
 * @param {{blockedAt: number, children?: React.ReactNode}} props blockedAt is
 *   when it was blocked (epoch ms); children is where the guard can be tested
 */
export function BlockedPopupSteps({ blockedAt, children }) {
  const styles = useStyles()
  const xiaomi = isXiaomiPhone()
  return (
    <View style={styles.blocked}>
      <Text style={styles.body}>
        {`Hyperfocus tried to show it at ${clockTime(new Date(blockedAt))}, but it never appeared. ${
          xiaomi
            ? 'Allow the first setting below, then test the guard.'
            : 'In App info, allow Hyperfocus to show pop-ups or start from the background, then test the guard.'
        }`}
      </Text>
      {children}
      {xiaomi ? <XiaomiHelp startOpen /> : <LinkButton label="Open App info" onPress={openAppSettings} />}
    </View>
  )
}

/**
 * The settings a Xiaomi phone needs, each with the way there. Renders
 * nothing on other phones. It never shows a tick: the app can't read them.
 *
 * @param {{startOpen?: boolean}} props startOpen shows the list at once
 */
export function XiaomiHelp({ startOpen = false }) {
  const styles = useStyles()
  const [open, setOpen] = useState(startOpen)
  const [failed, setFailed] = useState(null)
  if (!isXiaomiPhone()) return null
  if (!open) return <LinkButton label="Settings your Xiaomi phone needs" onPress={() => setOpen(true)} />

  const go = async (page) => setFailed((await openPhoneSettings(page)) ? null : page)

  return (
    <View style={styles.block}>
      <Text style={styles.title}>Your Xiaomi phone also needs</Text>
      <Text style={styles.note}>Hyperfocus can’t read these settings back, so check each one yourself.</Text>
      {XIAOMI_SETTINGS.map(({ page, title, why, path, action }) => (
        <View key={page} style={styles.setting}>
          <Text style={styles.step}>{title}</Text>
          <Text style={styles.note}>{why}</Text>
          <Text style={styles.note}>{path}</Text>
          {failed === page ? (
            <Text style={styles.note}>This phone wouldn’t open that page. Follow the path above.</Text>
          ) : (
            <LinkButton label={action} onPress={() => go(page)} />
          )}
        </View>
      ))}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  pressed: { opacity: 0.75 },
  link: { paddingVertical: spacing.xs, alignItems: 'center' },
  linkText: { color: color.accentText, fontSize: font.md, ...weight('600') },
  block: { gap: spacing.xs },
  blocked: { gap: spacing.sm },
  setting: { marginTop: spacing.sm },
  title: { color: color.textPrimary, fontSize: font.md, ...weight('700') },
  body: { color: color.textSecondary, fontSize: font.md, lineHeight: 20 },
  step: { color: color.textPrimary, fontSize: font.md, lineHeight: 20 },
  note: { color: color.textSecondary, fontSize: font.sm },
}))
