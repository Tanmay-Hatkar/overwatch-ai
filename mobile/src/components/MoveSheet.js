import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import Sheet from './Sheet'
import { clockTime } from '../lib/today'
import { moveOptions, repeatNote, whenLabel } from '../lib/moveTime'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

const ICONS = { half: 'time-outline', later: 'partly-sunny-outline', tomorrow: 'calendar-outline' }

/**
 * "Move it" on Today (ADR-0053): a short list of when, each showing the time
 * it stands for, so one tap moves the task. Pick a time opens the full sheet.
 *
 * Args (props):
 *   commitment: the task to move, or null when closed.
 *   commitments, events: the rest of the day, to find a free gap.
 *   now: the current time.
 *   onMove(changes): called with the PATCH body of the choice tapped.
 *   onPickTime(commitment): called to pick an exact time instead.
 *   onCancel: called when closed without choosing.
 */
export default function MoveSheet({ commitment, commitments, events, now, onMove, onPickTime, onCancel }) {
  const styles = useStyles()
  const note = commitment && repeatNote(commitment)
  return (
    <Sheet visible={!!commitment} title="Move it" onCancel={onCancel}>
      {commitment && (
        <>
          <Text style={styles.task} numberOfLines={2}>
            {commitment.text}
          </Text>
          {!!note && <Text style={styles.note}>{note}</Text>}
          <View style={styles.choices}>
            {moveOptions(commitment, { commitments, events, now }).map(({ key, label, changes }) => (
              <Choice
                key={key}
                icon={ICONS[key]}
                label={label}
                when={timeShown(key, changes, now)}
                onPress={() => onMove(changes)}
              />
            ))}
            <Choice icon="options-outline" label="Pick a time" onPress={() => onPickTime(commitment)} />
          </View>
        </>
      )}
    </Sheet>
  )
}

/** The time beside a choice; "Tomorrow" already names the day. A day task has none. */
function timeShown(key, changes, now) {
  if (!changes.due_at) return null
  return key === 'tomorrow' ? clockTime(new Date(changes.due_at)) : whenLabel(changes, now)
}

function Choice({ icon, label, when = null, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={when ? `${label}, ${when}` : label}
      style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={color.textSecondary} />
      <Text style={styles.label}>{label}</Text>
      {!!when && <Text style={styles.when}>{when}</Text>}
    </Pressable>
  )
}

const useStyles = makeStyles(({ color }) => ({
  task: { ...type.body, color: color.textSecondary },
  note: { ...type.footnote, color: color.textMuted, marginTop: spacing.xs },
  choices: { gap: spacing.sm, marginTop: spacing.lg },
  choice: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceMuted,
  },
  pressed: { backgroundColor: color.surfacePressed },
  label: { ...type.rowTitle, flex: 1, color: color.textPrimary },
  when: { color: color.textSecondary, fontSize: font.md, ...weight('600') },
}))
