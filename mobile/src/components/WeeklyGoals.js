import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { goalCheckInPrompt, goalFraction, goalStatusLine, weekLabel } from '../lib/goals'
import Button from './Button'
import EmptyState from './EmptyState'
import { color, elevation, font, radius, spacing, type } from '../theme'

/**
 * "This week" — weekly rate goals on the Goals screen (ADR-0026, ADR-0028).
 *
 * Each goal is a count toward a weekly target with a one-tap +1, because
 * logging has to be cheaper than forgetting to. Late in the week, a goal
 * that isn't met shows the once-per-week check-in inline: keep going,
 * adjust the target, or call the week good (PRD §4.5). No streaks, no red.
 *
 * Props:
 *   goals     — GoalResponse[] from the API
 *   onLog     — (goal) => void, +1
 *   onOpen    — (goal) => void, open the edit sheet
 *   onDecide  — (goal, 'keep_going' | 'call_it_good') => void
 *   onAdd     — () => void, open the create sheet
 */
export default function WeeklyGoals({ goals, onLog, onOpen, onDecide, onAdd }) {
  if (!goals.length) {
    return (
      <EmptyState icon="flag-outline" title="No weekly goals yet" body="Add a weekly goal, like 10 applications or gym 4×">
        <Button label="Add a goal" icon="add" onPress={onAdd} accessibilityLabel="Add a weekly goal" />
      </EmptyState>
    )
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.header} accessibilityRole="header">
            This week
          </Text>
          <Text style={styles.week}>{weekLabel(goals)}</Text>
        </View>
        <Button label="New" icon="add" variant="soft" onPress={onAdd} accessibilityLabel="Add a weekly goal" />
      </View>
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} onLog={onLog} onOpen={onOpen} onDecide={onDecide} />
      ))}
    </View>
  )
}

function GoalCard({ goal, onLog, onOpen, onDecide }) {
  const met = goal.state === 'met'
  const settled = goal.state === 'settled'
  const checkIn = goalCheckInPrompt(goal)

  // The card is a plain container with sibling controls: nesting the +1
  // and check-in buttons inside a pressable card renders <button> inside
  // <button> on web and blurs them together for screen readers.
  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Pressable
          style={({ pressed }) => [styles.opener, pressed && styles.pressed]}
          onPress={() => onOpen(goal)}
          accessibilityRole="button"
          accessibilityLabel={`${goal.text}, ${goal.done_this_week} of ${goal.target_count} this week. Edit`}
        >
          <View style={styles.titleCol}>
            <Text style={styles.title} numberOfLines={1}>
              {goal.text}
            </Text>
            <Text style={[styles.status, met && styles.statusMet]} numberOfLines={2}>
              {goalStatusLine(goal)}
            </Text>
          </View>
          <Text style={styles.count}>
            {goal.done_this_week}
            <Text style={styles.countTarget}>/{goal.target_count}</Text>
          </Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.plus, (met || settled) && styles.plusQuiet, pressed && styles.pressed]}
          onPress={() => onLog(goal)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Log one for ${goal.text}`}
        >
          {met ? (
            <Ionicons name="checkmark" size={20} color={color.accentText} />
          ) : (
            <Text style={[styles.plusText, settled && styles.plusTextQuiet]}>+1</Text>
          )}
        </Pressable>
      </View>

      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            settled && styles.fillSettled,
            { width: `${Math.round(goalFraction(goal) * 100)}%` },
          ]}
        />
      </View>

      {checkIn && (
        <View style={styles.checkIn}>
          <Text style={styles.checkInText}>{checkIn}</Text>
          <View style={styles.checkInActions}>
            <CheckInButton label="Keep going" onPress={() => onDecide(goal, 'keep_going')} />
            <CheckInButton label="Adjust" onPress={() => onOpen(goal)} />
            <CheckInButton label="Call it good" primary onPress={() => onDecide(goal, 'call_it_good')} />
          </View>
        </View>
      )}
    </View>
  )
}

function CheckInButton({ label, onPress, primary = false }) {
  return <Button label={label} onPress={onPress} variant={primary ? 'primary' : 'outline'} accessibilityLabel={label} />
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  headerText: { flex: 1 },
  header: { ...type.headline, color: color.textPrimary },
  week: { ...type.footnote, color: color.textMuted },
  card: {
    backgroundColor: color.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: color.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...elevation.card,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  opener: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  titleCol: { flex: 1 },
  title: { ...type.body, color: color.textPrimary, fontWeight: '600' },
  status: { ...type.footnote, color: color.textMuted, marginTop: spacing.xxs },
  statusMet: { color: color.accentText, fontWeight: '600' },
  count: { color: color.textPrimary, fontSize: font.xxl + 2, fontWeight: '700', letterSpacing: -0.5 },
  countTarget: { color: color.textMuted, fontSize: font.lg, fontWeight: '600' },
  plus: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Met or called good: logging still works, it just stops asking for attention.
  plusQuiet: { backgroundColor: color.accentSoft },
  plusText: { color: color.onAccent, fontSize: font.lg, fontWeight: '700' },
  plusTextQuiet: { color: color.accentText },
  track: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    marginTop: spacing.md,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  fillSettled: { backgroundColor: color.borderStrong },
  checkIn: {
    marginTop: spacing.lg,
    padding: spacing.md + 2,
    borderRadius: radius.lg,
    backgroundColor: color.earlierSoft,
    borderWidth: 1,
    borderColor: color.earlierBorder,
  },
  checkInText: { ...type.callout, color: color.textPrimary },
  checkInActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  pressed: { opacity: 0.75 },
})
