import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import MoveChoices from './MoveChoices'
import SwipeRow from './SwipeRow'
import TimelineBlock, { AllDayEvent, TimelineEvent } from './TimelineBlock'
import TodoItem from './TodoItem'
import { isAlarm } from '../lib/kinds'
import { addDays, dayTitle } from '../lib/upcoming'
import { clockTime } from '../lib/today'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/** Row kinds drawn on the timeline's rail. */
const ON_RAIL = ['all-day', 'event', 'block']

/**
 * One day on Upcoming (ADR-0051): its name and date, then its rows, drawn
 * with the same components as Today. A task still open on a past day gets the
 * Today / Tomorrow / Pick a day choices under it, unless it is an alarm: that
 * has rung and is over (ADR-0050).
 *
 * Args (props):
 *   day: an entry from planWeek().
 *   now: the current time.
 *   actions: { onToggle, onEdit, onMove, onPickDay, movingId }.
 */
export default function DayCard({ day, now, actions }) {
  const hasRail = day.rows.some((row) => ON_RAIL.includes(row.kind))
  return (
    <Card title={dayTitle(day.date, now)} note={day.date.toLocaleDateString([], { month: 'short', day: 'numeric' })}>
      {day.rows.map((row, i) => (
        <Row
          key={row.key}
          row={row}
          now={now}
          canMove={day.isPast}
          indent={hasRail && !ON_RAIL.includes(row.kind)}
          isFirst={!ON_RAIL.includes(day.rows[i - 1]?.kind)}
          isLast={!ON_RAIL.includes(day.rows[i + 1]?.kind)}
          actions={actions}
        />
      ))}
    </Card>
  )
}

/** Tasks with no day, each with the same choices; `actions` as for DayCard. */
export function NeedsDayCard({ commitments, now, actions }) {
  return (
    <Card title="Needs a day" note={String(commitments.length)}>
      {commitments.map((commitment) => (
        <View key={commitment.id}>
          <Todo commitment={commitment} phase="later" actions={actions} />
          <Choices commitment={commitment} now={now} actions={actions} />
        </View>
      ))}
    </Card>
  )
}

function Card({ title, note, children }) {
  const styles = useStyles()
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.note}>{note}</Text>
      </View>
      {children}
    </View>
  )
}

function Row({ row, now, canMove, indent, isFirst, isLast, actions }) {
  const styles = useStyles()
  const edges = { isFirst, isLast }
  if (row.kind === 'all-day') return <AllDayEvent event={row.event} {...edges} />
  if (row.kind === 'event') return <TimelineEvent entry={row.entry} {...edges} />
  if (row.kind === 'repeat' || row.kind === 'was-done') {
    return (
      <View style={indent && styles.indent}>
        <QuietRow row={row} onEdit={actions.onEdit} />
      </View>
    )
  }
  const commitment = row.block?.commitment ?? row.commitment
  const phase = row.block?.phase ?? row.phase
  const slipped = canMove && phase === 'past' && commitment.status === 'open' && !isAlarm(commitment)
  return (
    <View>
      {row.kind === 'block' ? (
        <TimelineBlock block={row.block} onToggle={actions.onToggle} onPress={actions.onEdit} {...edges} />
      ) : (
        <View style={indent && styles.indent}>
          <Todo commitment={commitment} phase={phase} actions={actions} />
        </View>
      )}
      {slipped && (
        <View style={(indent || row.kind === 'block') && styles.indent}>
          <Choices commitment={commitment} now={now} actions={actions} />
        </View>
      )}
    </View>
  )
}

function Todo({ commitment, phase, actions }) {
  return (
    <SwipeRow done={commitment.status === 'done'} onComplete={() => actions.onToggle(commitment)}>
      <TodoItem commitment={commitment} phase={phase} onToggle={actions.onToggle} onPress={actions.onEdit} />
    </SwipeRow>
  )
}

/** Today, Tomorrow or Pick a day, for a task that slipped or has no day (ADR-0051). */
function Choices({ commitment, now, actions }) {
  const { text } = commitment
  const choices = [
    { label: 'Today', spoken: `Move ${text} to today`, onPress: () => actions.onMove(commitment, addDays(now, 0)) },
    { label: 'Tomorrow', spoken: `Move ${text} to tomorrow`, onPress: () => actions.onMove(commitment, addDays(now, 1)) },
    { label: 'Pick a day', spoken: `Pick a day for ${text}`, onPress: () => actions.onPickDay(commitment) },
  ]
  return <MoveChoices choices={choices} disabled={actions.movingId !== null} />
}

/**
 * A turn of a repeating task that can't be ticked here: a later week's, or one
 * already done, whose task has since moved on. Tapping it edits the task.
 */
function QuietRow({ row, onEdit }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { commitment, start } = row
  const wasDone = row.kind === 'was-done'
  const alarm = isAlarm(commitment)
  return (
    <Pressable
      onPress={() => onEdit(commitment)}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${commitment.text}, ${wasDone ? 'done this day' : 'repeats weekly'}`}
      style={({ pressed }) => [styles.quiet, pressed && styles.pressed]}
    >
      <View style={styles.quietIcon}>
        <Ionicons name={wasDone ? 'checkmark' : alarm ? 'alarm-outline' : 'repeat'} size={18} color={color.textMuted} />
      </View>
      <View style={styles.quietText}>
        <Text style={[styles.quietTitle, wasDone && styles.quietDone]} numberOfLines={2}>
          {commitment.text}
        </Text>
        <Text style={styles.quietMeta}>{wasDone ? 'Done' : [alarm && 'Alarm', start && clockTime(start), 'every week'].filter(Boolean).join(' · ')}</Text>
      </View>
    </Pressable>
  )
}

// TimelineBlock's rail and the gap after it.
const RAIL = 20 + spacing.xs

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  card: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    borderRadius: radius.xxl,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.section,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  title: { ...type.headline, color: color.textPrimary },
  note: { ...type.label, color: color.textMuted },
  indent: { marginLeft: RAIL },
  quiet: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  pressed: { backgroundColor: color.surfaceMuted },
  quietIcon: { width: 22, alignItems: 'center', paddingTop: 2 },
  quietText: { flex: 1 },
  quietTitle: { ...type.rowTitle, color: color.textSecondary },
  quietDone: { textDecorationLine: 'line-through', color: color.textMuted },
  quietMeta: { fontSize: font.sm, color: color.textMuted, marginTop: spacing.xxs, ...weight('500') },
}))
