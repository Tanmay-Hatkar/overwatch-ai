import { Pressable, Text, View } from 'react-native'
import { addDays } from '../lib/upcoming'
import { font, makeStyles, radius, spacing, touchTarget, weight } from '../theme'

/**
 * The three choices under a task that slipped or has no day (ADR-0051):
 * Today, Tomorrow, or Pick a day. One tap moves it.
 *
 * Args (props):
 *   commitment: the task they move.
 *   now: the current time.
 *   disabled: ignore presses while a move is being saved.
 *   onMove(commitment, day): called with the Date picked.
 *   onPickDay(commitment): called to open the day picker.
 */
export default function MoveChoices({ commitment, now, disabled = false, onMove, onPickDay }) {
  const styles = useStyles()
  const choices = [
    { label: 'Today', spoken: `Move ${commitment.text} to today`, onPress: () => onMove(commitment, addDays(now, 0)) },
    { label: 'Tomorrow', spoken: `Move ${commitment.text} to tomorrow`, onPress: () => onMove(commitment, addDays(now, 1)) },
    { label: 'Pick a day', spoken: `Pick a day for ${commitment.text}`, onPress: () => onPickDay(commitment) },
  ]
  return (
    <View style={styles.row}>
      {choices.map(({ label, spoken, onPress }) => (
        <Pressable
          key={label}
          onPress={onPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityState={{ disabled }}
          style={({ pressed }) => [styles.choice, pressed && styles.pressed, disabled && styles.disabled]}
        >
          <Text style={styles.label}>{label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  // Starts under the checkbox, so all three fit on one line at 360dp.
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs + 2, paddingLeft: spacing.sm, paddingBottom: spacing.md },
  choice: {
    minHeight: touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
  },
  pressed: { backgroundColor: color.surfacePressed },
  disabled: { opacity: 0.5 },
  label: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
}))
