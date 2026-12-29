import { Pressable, Text, View } from 'react-native'
import Sheet from './Sheet'
import { dayTitle, weekDays, WEEKS } from '../lib/upcoming'
import { localDay } from '../lib/dayTasks'
import { font, makeStyles, radius, spacing, type, weight } from '../theme'

/**
 * Pick one of the days left this week or next (ADR-0051). A later day is set
 * in the edit sheet.
 *
 * Args (props):
 *   commitment: the task to move, or null while the sheet is closed.
 *   now: the current time.
 *   onPick(commitment, day): called with the Date picked.
 *   onCancel: called when it is closed without picking.
 */
export default function PickDaySheet({ commitment, now, onPick, onCancel }) {
  const styles = useStyles()
  const today = localDay(now)
  const weeks = WEEKS.filter(({ value }) => value >= 0)
  return (
    <Sheet visible={!!commitment} title="Pick a day" onCancel={onCancel}>
      {!!commitment && (
        <Text style={styles.task} numberOfLines={2}>
          {commitment.text}
        </Text>
      )}
      {weeks.map(({ value, label }) => (
        <View key={value}>
          <Text style={styles.week}>{label}</Text>
          <View style={styles.days}>
            {weekDays(value, now)
              .filter((day) => localDay(day) >= today)
              .map((day) => (
                <Pressable
                  key={localDay(day)}
                  onPress={() => onPick(commitment, day)}
                  accessibilityRole="button"
                  accessibilityLabel={day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
                  style={({ pressed }) => [styles.day, pressed && styles.pressed]}
                >
                  <Text style={styles.name}>{shortTitle(day, now)}</Text>
                  <Text style={styles.date}>{day.toLocaleDateString([], { month: 'short', day: 'numeric' })}</Text>
                </Pressable>
              ))}
          </View>
        </View>
      ))}
    </Sheet>
  )
}

function shortTitle(day, now) {
  const title = dayTitle(day, now)
  return title === 'Today' || title === 'Tomorrow' ? title : day.toLocaleDateString([], { weekday: 'short' })
}

const useStyles = makeStyles(({ color }) => ({
  task: { ...type.callout, color: color.textSecondary },
  week: { ...type.label, color: color.textSecondary, marginTop: spacing.xl, marginBottom: spacing.sm },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  day: {
    minWidth: 88,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceMuted,
  },
  pressed: { backgroundColor: color.surfacePressed },
  name: { color: color.textPrimary, fontSize: font.md, ...weight('700') },
  date: { ...type.caption, color: color.textSecondary },
}))
