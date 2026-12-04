import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { goalCheckInPrompt, goalFraction, goalStatusLine, weekLabel, weekTotals } from '../lib/goals'
import { hapticSuccess } from '../lib/haptics'
import Button from './Button'
import EmptyState from './EmptyState'
import ProgressRing from './ProgressRing'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * "This week" — weekly rate goals on the Goals screen (ADR-0026, ADR-0028).
 *
 * Each goal is a count toward a weekly target with a one-tap +1, because
 * logging has to be cheaper than forgetting to. Late in the week, a goal
 * that isn't met shows the once-per-week check-in inline: keep going,
 * adjust the target, or call the week good (PRD §4.5). No streaks, no red.
 *
 * Laid out after the Stitch "ring list" design (ADR-0033): a card with the
 * whole week's count and an orange ring, then one card per goal with its
 * own ring and a big orange +1. A goal that reached its target gets a full
 * ring with a check and its +1 goes quiet.
 *
 * Props:
 *   goals     — GoalResponse[] from the API
 *   onLog     — (goal) => void, +1
 *   onOpen    — (goal) => void, open the edit sheet
 *   onDecide  — (goal, 'keep_going' | 'call_it_good') => void
 *   onAdd     — () => void, open the create sheet
 */
export default function WeeklyGoals({ goals, onLog, onOpen, onDecide, onAdd }) {
  const styles = useStyles()
  if (!goals.length) {
    return (
      <EmptyState icon="flag-outline" title="No weekly goals yet" body="Add a weekly goal, like 10 applications or gym 4×">
        <Button label="Add a goal" icon="add" onPress={onAdd} accessibilityLabel="Add a weekly goal" />
      </EmptyState>
    )
  }

  return (
    <View style={styles.wrap}>
      <WeekHero goals={goals} />
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.header} accessibilityRole="header">
            This week
          </Text>
          <Text style={styles.week}>{weekLabel(goals)}</Text>
        </View>
        <Button label="New" icon="add" variant="secondary" onPress={onAdd} accessibilityLabel="Add a weekly goal" />
      </View>
      {goals.map((goal) => (
        <GoalCard key={goal.id} goal={goal} onLog={onLog} onOpen={onOpen} onDecide={onDecide} />
      ))}
    </View>
  )
}

/**
 * The week at a glance: "12 of 19 this week", how many goals are reached,
 * and a ring for the whole week.
 */
function WeekHero({ goals }) {
  const styles = useStyles()
  const { color } = useTheme()
  const totals = weekTotals(goals)
  const percent = Math.round(totals.fraction * 100)
  return (
    <View style={styles.hero} accessible accessibilityLabel={`${totals.done} of ${totals.target} this week, ${percent}%`}>
      <View style={styles.heroText}>
        <Text style={styles.heroEyebrow}>Weekly progress</Text>
        <Text style={styles.heroTitle}>
          {totals.done} of {totals.target} this week
        </Text>
        <Text style={styles.heroBody}>
          {totals.met} of {goals.length} {goals.length === 1 ? 'goal' : 'goals'} reached
        </Text>
      </View>
      <ProgressRing progress={totals.fraction} size={96} stroke={8} color={color.accent} trackColor={color.surfaceMuted}>
        <Text style={styles.heroPercent}>{percent}%</Text>
      </ProgressRing>
    </View>
  )
}

function GoalCard({ goal, onLog, onOpen, onDecide }) {
  const styles = useStyles()
  const { color } = useTheme()
  const met = goal.state === 'met'
  const settled = goal.state === 'settled'
  const checkIn = goalCheckInPrompt(goal)

  function log() {
    hapticSuccess()
    onLog(goal)
  }

  // The card is a plain container with sibling controls: nesting the +1
  // and check-in buttons inside a pressable card renders <button> inside
  // <button> on web and blurs them together for screen readers.
  return (
    <View style={[styles.card, met && styles.cardMet]}>
      <View style={styles.topRow}>
        <Pressable
          style={({ pressed }) => [styles.opener, pressed && styles.pressed]}
          onPress={() => onOpen(goal)}
          accessibilityRole="button"
          accessibilityLabel={`${goal.text}, ${goal.done_this_week} of ${goal.target_count} this week. Edit`}
        >
          <ProgressRing
            progress={goalFraction(goal)}
            size={56}
            stroke={5}
            color={settled ? color.borderStrong : color.accent}
            trackColor={color.surfaceMuted}
          >
            {met ? (
              <Ionicons name="checkmark" size={22} color={color.textPrimary} />
            ) : (
              <Text style={styles.ringCount}>
                {goal.done_this_week}/{goal.target_count}
              </Text>
            )}
          </ProgressRing>
          <View style={styles.titleCol}>
            <Text style={styles.title} numberOfLines={2}>
              {goal.text}
            </Text>
            <Text style={[styles.status, met && styles.statusMet]} numberOfLines={2}>
              {goalStatusLine(goal)}
            </Text>
          </View>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.plus,
            met || settled ? styles.plusQuiet : styles.plusRaised,
            pressed && styles.pressed,
          ]}
          onPress={log}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Log one for ${goal.text}`}
        >
          {met ? (
            <Ionicons name="checkmark" size={20} color={color.textPrimary} />
          ) : (
            <Ionicons name="add" size={26} color={settled ? color.textPrimary : color.onAccent} />
          )}
        </Pressable>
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
  return <Button label={label} onPress={onPress} variant={primary ? 'primary' : 'secondary'} accessibilityLabel={label} />
}

const useStyles = makeStyles(({ color, elevation, scheme }) => {
  const cardEdge = scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}
  return {
    wrap: { marginTop: spacing.lg },
    hero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      padding: spacing.xxl,
      borderRadius: radius.xxl,
      backgroundColor: color.surface,
      marginBottom: spacing.xxl,
      ...cardEdge,
      ...elevation.section,
    },
    heroText: { flex: 1 },
    heroEyebrow: { ...type.eyebrow, color: color.accentText, marginBottom: spacing.xs },
    heroTitle: { ...type.title, fontSize: font.xxl + 2, lineHeight: 30, ...weight('800'), color: color.textPrimary },
    heroBody: { ...type.callout, color: color.textSecondary, marginTop: spacing.xs },
    heroPercent: { color: color.textPrimary, fontSize: font.lg, ...weight('800') },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
    headerText: { flex: 1 },
    header: { ...type.headline, color: color.textPrimary },
    week: { ...type.footnote, color: color.textMuted },
    card: {
      backgroundColor: color.surface,
      borderRadius: radius.xl,
      padding: spacing.lg,
      marginBottom: spacing.md,
      ...cardEdge,
      ...elevation.section,
    },
    cardMet: { borderWidth: 2, borderColor: color.accentBorder },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    opener: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.lg, minHeight: 56, borderRadius: radius.md },
    ringCount: { color: color.textPrimary, fontSize: font.xs, ...weight('700') },
    titleCol: { flex: 1 },
    title: { ...type.rowTitle, color: color.textPrimary, ...weight('700') },
    status: { ...type.footnote, color: color.textSecondary, marginTop: spacing.xxs },
    statusMet: { color: color.textPrimary, ...weight('600') },
    plus: {
      width: 52,
      height: 52,
      borderRadius: radius.lg,
      backgroundColor: color.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    plusRaised: elevation.card,
    // Met or called good: logging still works, it just stops asking for attention.
    plusQuiet: { backgroundColor: color.surfaceMuted },
    checkIn: { marginTop: spacing.lg, paddingTop: spacing.lg, borderTopWidth: 1, borderTopColor: color.border },
    checkInText: { ...type.callout, color: color.textPrimary },
    checkInActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
    pressed: { opacity: 0.75 },
  }
})
