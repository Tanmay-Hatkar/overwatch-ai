import { Pressable, StyleSheet } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { color, radius, touchTarget } from '../theme'

/**
 * A round, icon-only button with a full 44dp touch target and a required
 * accessibility label (ADR-0025: every icon-only control is labelled).
 *
 * Args (props):
 *   icon: Ionicons name.
 *   label: accessibility label (required; the icon has no text).
 *   onPress: press handler.
 *   tone: 'plain' (no fill), 'muted' (paper fill) or 'accent' (filled).
 *   size: icon size in dp. Defaults to 20.
 *   style: extra container style.
 *
 * Returns:
 *   A Pressable with role "button".
 */
export default function IconButton({ icon, label, onPress, tone = 'muted', size = 20, style }) {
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

const styles = StyleSheet.create({
  base: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plain: {},
  plainPressed: { backgroundColor: color.surfaceMuted },
  muted: { backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  mutedPressed: { backgroundColor: color.surfaceMuted },
  accent: { backgroundColor: color.accent },
  accentPressed: { backgroundColor: color.accentPressed },
})
