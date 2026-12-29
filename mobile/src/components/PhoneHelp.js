import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { openAppSettings, openPhoneSettings } from '../lib/focusGuard'
import { phoneSettings } from '../lib/phoneSettings'
import { clockTime } from '../lib/today'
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
 * One setting to change by hand, with a button to its page. If the phone has
 * no such page, the path in words is what is left.
 *
 * @param {{setting: object, number?: number}} props setting is one of
 *   phoneSettings'; number is its place in a list of steps
 */
function SettingStep({ setting, number }) {
  const styles = useStyles()
  const [failed, setFailed] = useState(false)
  const { page, title, calledHere, why, path, action } = setting
  return (
    <View style={styles.setting}>
      <Text style={styles.step}>{number ? `${number}. ${title}` : title}</Text>
      {calledHere && <Text style={styles.note}>{`On your phone this is called “${calledHere}”.`}</Text>}
      <Text style={styles.note}>{why}</Text>
      <Text style={styles.note}>{path}</Text>
      {failed ? (
        <Text style={styles.note}>This phone wouldn’t open that page. Follow the path above.</Text>
      ) : (
        <LinkButton label={action} onPress={async () => setFailed(!(await openPhoneSettings(page)))} />
      )}
    </View>
  )
}

/** The settings that keep reminders and the timer visible, once the phone has shown it holds the app back. */
function AlsoAllow({ settings }) {
  const styles = useStyles()
  return (
    <View style={styles.setting}>
      <Text style={styles.title}>Also worth allowing</Text>
      {settings.map((s) => (
        <SettingStep key={s.page} setting={s} />
      ))}
      <Text style={styles.note}>Hyperfocus can’t tell for sure that these are allowed, so check each one yourself.</Text>
    </View>
  )
}

/**
 * How to bring back a guard the phone has stopped (ADR-0047). Switching it
 * off and on again is not enough: only a force stop clears the dead service.
 */
export function StoppedGuardSteps() {
  const styles = useStyles()
  const settings = phoneSettings.guardStopped()
  return (
    <View style={styles.block}>
      <Text style={styles.body}>
        It is still switched on in Android, but the phone stopped it, so no popup will show. To bring it back:
      </Text>
      {settings.map((s, i) => (
        <SettingStep key={s.page} setting={s} number={i + 1} />
      ))}
      <View style={styles.setting}>
        <Text style={styles.step}>{`${settings.length + 1}. Open App info and tap “Force stop”`}</Text>
        <LinkButton label="Open App info" onPress={openAppSettings} />
      </View>
      <Text style={styles.step}>
        {`${settings.length + 2}. Open Hyperfocus again and switch the guard on in Accessibility`}
      </Text>
      <AlsoAllow settings={phoneSettings.remindersAndTimer()} />
    </View>
  )
}

/** The headline that goes with BlockedPopupSteps. */
export const BLOCKED_POPUP_TITLE = 'Your phone blocked the popup'

/**
 * What to allow after the phone kept the popup from appearing (ADR-0048).
 *
 * @param {{blockedAt: number, children?: React.ReactNode}} props blockedAt is
 *   when it was blocked (epoch ms); children is where the guard can be tested
 */
export function BlockedPopupSteps({ blockedAt, children }) {
  const styles = useStyles()
  return (
    <View style={styles.blocked}>
      <Text style={styles.body}>
        {`Hyperfocus tried to show it at ${clockTime(new Date(blockedAt))}, but it never appeared. Allow it below, then test the guard.`}
      </Text>
      {phoneSettings.popupBlocked().map((s) => (
        <SettingStep key={s.page} setting={s} />
      ))}
      {children}
      <AlsoAllow settings={[...phoneSettings.guardStopped(), ...phoneSettings.remindersAndTimer()]} />
    </View>
  )
}

/** What else can keep Android from switching the guard on; nothing on most phones. */
export function TurningOnHelp() {
  return phoneSettings.turningOn().map((s) => <SettingStep key={s.page} setting={s} />)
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
