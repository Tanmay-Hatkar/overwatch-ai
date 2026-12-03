import { ActivityIndicator, Pressable, Text } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { font, makeStyles, radius, spacing, themes, touchTarget, useTheme } from '../theme'

// Built per scheme from the theme; labels on orange are near-black (ADR-0033).
function variantsFor(color) {
  return {
    primary: { box: { backgroundColor: color.accent }, pressed: { backgroundColor: color.accentPressed }, text: color.onAccent },
    secondary: { box: { backgroundColor: color.surfaceMuted }, pressed: { backgroundColor: color.surfacePressed }, text: color.textPrimary },
    soft: { box: { backgroundColor: color.accentSoft }, pressed: { backgroundColor: color.accentBorder }, text: color.accentText },
    outline: {
      box: { borderWidth: 1, borderColor: color.borderStrong },
      pressed: { backgroundColor: color.surfaceMuted },
      text: color.textPrimary,
    },
    ghost: { box: {}, pressed: { backgroundColor: color.surfaceMuted }, text: color.textSecondary },
    danger: { box: { backgroundColor: color.danger }, pressed: { opacity: 0.85 }, text: color.onDanger },
    dangerGhost: { box: {}, pressed: { backgroundColor: color.dangerSoft }, text: color.danger },
  }
}
const VARIANTS = { light: variantsFor(themes.light.color), dark: variantsFor(themes.dark.color) }

/**
 * The one button used across the app, so every action has the same shape,
 * height and pressed feedback (ADR-0033).
 *
 * Args (props):
 *   label: button text.
 *   onPress: press handler.
 *   variant: 'primary' | 'secondary' | 'soft' | 'outline' | 'ghost' |
 *     'danger' | 'dangerGhost'. Defaults to 'primary'.
 *   size: 'md' (44dp) or 'lg' (52dp). Defaults to 'md'.
 *   icon: optional Ionicons name shown before the label.
 *   block: stretch to fill the row (flex: 1).
 *   disabled, loading: disable the press; loading shows a spinner.
 *   accessibilityLabel, testID, style: passed through.
 *
 * Returns:
 *   A Pressable with role "button".
 */
export default function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  block = false,
  disabled = false,
  loading = false,
  accessibilityLabel,
  testID,
  style,
}) {
  const { scheme } = useTheme()
  const styles = useStyles()
  const v = VARIANTS[scheme][variant]
  const inactive = disabled || loading
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: inactive }}
      style={({ pressed }) => [
        styles.base,
        size === 'lg' && styles.lg,
        block && styles.block,
        v.box,
        pressed && !inactive && v.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={v.text} />
      ) : (
        <>
          {!!icon && <Ionicons name={icon} size={size === 'lg' ? 19 : 17} color={v.text} />}
          <Text style={[styles.text, size === 'lg' && styles.textLg, { color: v.text }]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  )
}

const useStyles = makeStyles(() => ({
  base: {
    minHeight: touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm - 2,
    paddingHorizontal: spacing.lg + 2,
    borderRadius: radius.pill,
  },
  lg: { minHeight: 52, paddingHorizontal: spacing.xxl },
  block: { flex: 1 },
  disabled: { opacity: 0.45 },
  text: { fontSize: font.md, fontWeight: '600' },
  textLg: { fontSize: font.lg },
}))
