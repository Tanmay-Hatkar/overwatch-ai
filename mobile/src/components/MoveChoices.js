import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { font, makeStyles, radius, spacing, touchTarget, type, useTheme, weight } from '../theme'

/**
 * Where to move a task, one tap each: a row of small buttons under a task on
 * Upcoming (ADR-0051), or a list in Today's "Move it" sheet (ADR-0053).
 *
 * Args (props):
 *   choices: [{ label, spoken, onPress, icon?, when? }]. `spoken` is the
 *     accessibility label; a list also shows the `icon` and, at the end, `when`.
 *   list: one full-width line each, instead of a row.
 *   disabled: ignore presses while a move is being saved.
 */
export default function MoveChoices({ choices, list = false, disabled = false }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <View style={list ? styles.list : styles.row}>
      {choices.map(({ label, spoken, onPress, icon, when }) => (
        <Pressable
          key={label}
          onPress={onPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityState={{ disabled }}
          style={({ pressed }) => [styles.choice, list && styles.line, pressed && styles.pressed, disabled && styles.disabled]}
        >
          {list && !!icon && <Ionicons name={icon} size={20} color={color.textSecondary} />}
          <Text style={list ? styles.lineLabel : styles.label}>{label}</Text>
          {list && !!when && <Text style={styles.when}>{when}</Text>}
        </Pressable>
      ))}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  // Starts under the checkbox, so all three fit on one line at 360dp.
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs + 2, paddingLeft: spacing.sm, paddingBottom: spacing.md },
  list: { gap: spacing.sm, marginTop: spacing.lg },
  choice: {
    minHeight: touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
  },
  line: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
  },
  pressed: { backgroundColor: color.surfacePressed },
  disabled: { opacity: 0.5 },
  label: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  lineLabel: { ...type.rowTitle, flex: 1, color: color.textPrimary },
  when: { color: color.textSecondary, fontSize: font.md, ...weight('600') },
}))
