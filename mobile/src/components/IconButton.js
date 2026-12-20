import { Pressable } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { makeStyles, radius, touchTarget, useTheme } from '../theme'

/**
 * A round, icon-only button with a full 44dp touch target and a required
 * accessibility label (ADR-0025: every icon-only control is labelled).
 *
 * Args (props):
 *   icon: Ionicons name.
 *   label: accessibility label (required; the icon has no text).
 *   onPress: press handler.
 *   tone: 'plain' (no fill), 'muted' (soft grey fill) or 'accent' (orange).
 *   size: icon size in dp. Defaults to 20.
 *   style: extra container style.
 *
 * Returns:
 *   A Pressable with role "button".
 */
export default function IconButton({ icon, label, onPress, tone = 'muted', size = 20, style }) {
  const styles = useStyles()
  const { color } = useTheme()
  const iconColor = tone === 'accent' ? color.onAccent : color.textSecondary
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.base, styles[tone], pressed && styles[`${tone}Pressed`], style]}
    >
      <Ionicons name={icon} size={size} color={iconColor} />
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  base: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plain: {},
  plainPressed: { backgroundColor: color.surfaceMuted },
  muted: { backgroundColor: color.surfaceMuted },
  mutedPressed: { backgroundColor: color.surfacePressed },
  accent: { backgroundColor: color.accent },
  accentPressed: { backgroundColor: color.accentPressed },
}))
