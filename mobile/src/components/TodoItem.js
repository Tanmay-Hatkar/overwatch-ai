import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import IconButton from './IconButton'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'
import { formatDuration } from '../lib/duration'
import { kindMeta } from '../lib/kinds'
import { dayStart, localDay, repeatLabel } from '../lib/dayTasks'
import { clockTime } from '../lib/today'

/**
 * Single commitment row: checkbox, text, and a quiet meta line (time and
 * length as text, and the gap of an every-N-days one; guard, reminder lead and repeat as labelled icons, so no
 * word repeats on every row — ADR-0033). Tap the row to edit; delete lives
 * in the edit sheet rather than as an always-visible × on every row, so a
 * stray tap can't open a destructive dialog.
 *
 * A commitment whose time has passed reads "from earlier" in a warm grey,
 * not "overdue" in alarm red (PRD §5 principle 3: recall, never judgment).
 *
 * `phase` is set only for rows on the Today timeline ('past' | 'now' |
 * 'later', from lib/today.js), whose time column already shows the start
 * and end: the row then drops the clock time and the length from its meta
 * line and says "from earlier" only once the block has fully slipped by.
 * On the timeline the row also takes a `timeChip` (the block's times, from
 * TimelineBlock) above the title, with the guard/reminder/repeat icons on
 * its right (or under it when they don't fit), and the block in progress
 * gets a soft tint with an orange edge (ADR-0033, Stitch "bold hero").
 *
 * Every row shows its kind (todo, meeting, event, reminder, focus, routine —
 * ADR-0041) as a small muted icon and word with the other meta icons (in
 * the chip row on the timeline). The starred must-do (ADR-0044) adds an
 * orange star.
 *
 * With `onMove`, an open row ends in a clock button that offers times to move
 * it to in one tap (ADR-0053).
 */
export default function TodoItem({ commitment, onToggle, onPress, onMove, phase = null, timeChip = null }) {
  const styles = useStyles()
  const { color } = useTheme()
  const isDone = commitment.status === 'done'
  const onTimeline = phase !== null
  const isNow = onTimeline && phase === 'now' && !isDone
  const dueInfo = commitment.due_on ? formatDueOn(commitment.due_on, isDone) : formatDueAt(commitment.due_at, isDone)
  const isEarlier = !isDone && (onTimeline ? phase === 'past' : !!dueInfo?.earlier)
  const dueLabel = onTimeline ? (isEarlier ? 'from earlier' : null) : dueInfo?.label
  const hasLength = !onTimeline && commitment.duration_minutes > 0 && !!commitment.due_at
  const isGuarded = !!commitment.focus && !!commitment.due_at
  const repeats = repeatLabel(commitment)
  const hasLead = commitment.reminder_lead_minutes > 0
  const hasIcons = true // the kind tag is always shown
  const hasMeta = !!dueLabel || hasLength || (!timeChip && hasIcons)
  const iconColor = isNow ? color.accentText : color.textMuted
  const kind = kindMeta(commitment.kind)

  const icons = (
    <>
      <View style={styles.kindTag} accessible accessibilityLabel={kind.label} testID={`kind-${kind.value}`}>
        <Ionicons name={kind.icon} size={13} color={iconColor} />
        <Text style={[styles.kindText, isNow && { color: iconColor }]}>{kind.label}</Text>
      </View>
      {!!commitment.must_do && !isDone && (
        <Ionicons name="star" size={14} color={color.accent} accessibilityLabel="Today's must-do" />
      )}
      {isGuarded && (
        <Ionicons name="shield-checkmark-outline" size={14} color={iconColor} accessibilityLabel="Guarded block" />
      )}
      {hasLead && (
        <Ionicons
          name="notifications-outline"
          size={14}
          color={iconColor}
          accessibilityLabel={`Reminder ${formatLead(commitment.reminder_lead_minutes)}`}
        />
      )}
      {!!repeats && <Ionicons name="repeat" size={14} color={iconColor} accessibilityLabel={`Repeats ${repeats}`} />}
      {!!commitment.repeat_every_days && <Text style={[styles.kindText, isNow && { color: iconColor }]}>{repeats}</Text>}
    </>
  )

  return (
    <Pressable
      onPress={() => onPress(commitment)}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${commitment.text}`}
      style={({ pressed }) => [styles.row, isNow && styles.rowNow, pressed && styles.rowPressed]}
    >
      {!!timeChip && (
        <View style={[styles.chipRow, isDone && styles.faded]}>
          {timeChip}
          {hasIcons && <View style={styles.icons}>{icons}</View>}
        </View>
      )}
      <View style={styles.main}>
        <Pressable
          onPress={() => onToggle(commitment)}
          hitSlop={10}
          style={styles.checkbox}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isDone }}
          accessibilityLabel={isDone ? `Mark ${commitment.text} not done` : `Mark ${commitment.text} done`}
        >
          <View style={[styles.checkboxInner, isDone && styles.checkboxChecked]}>
            {isDone && <Ionicons name="checkmark" size={15} color={color.background} />}
          </View>
        </Pressable>

        <View style={[styles.textCol, isDone && styles.faded]}>
          <View style={styles.titleRow}>
            <Text style={[styles.text, isDone && styles.textDone]} numberOfLines={2}>
              {commitment.text}
            </Text>
            {!!onMove && !isDone && (
              <IconButton
                icon="time-outline"
                label={`Move ${commitment.text} to another time`}
                tone="plain"
                onPress={() => onMove(commitment)}
                style={styles.move}
              />
            )}
          </View>

          {hasMeta && (
            <View style={styles.metaRow}>
              {!!dueLabel && (
                <Text style={[styles.dueLabel, isEarlier && styles.dueLabelEarlier]}>{dueLabel}</Text>
              )}
              {hasLength && <Text style={styles.metaText}>{formatDuration(commitment.duration_minutes)}</Text>}
              {!timeChip && icons}
            </View>
          )}
        </View>
      </View>
    </Pressable>
  )
}

function formatLead(minutes) {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} hr before`
  return `${minutes} min before`
}

function formatDueAt(dueAt, isDone) {
  if (!dueAt) return null
  const due = new Date(dueAt)
  const now = new Date()
  const earlier = !isDone && due < now
  const sameDay =
    due.getFullYear() === now.getFullYear() &&
    due.getMonth() === now.getMonth() &&
    due.getDate() === now.getDate()

  const time = clockTime(due)
  if (earlier) return { label: sameDay ? `from earlier · ${time}` : `from ${shortDay(due)}`, earlier }
  if (sameDay) return { label: `today · ${time}`, earlier }
  return { label: `${shortDay(due)} · ${time}`, earlier }
}

/** A day task's label (ADR-0049): its day, or nothing on the day itself. */
function formatDueOn(dueOn, isDone) {
  const today = localDay(new Date())
  if (dueOn === today) return null
  const earlier = !isDone && dueOn < today
  const day = shortDay(dayStart(dueOn))
  return { label: earlier ? `from ${day}` : day, earlier }
}

function shortDay(date) {
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

const CHECKBOX = 22

const useStyles = makeStyles(({ color }) => ({
  row: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  main: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  rowNow: {
    backgroundColor: color.background,
    borderLeftWidth: 4,
    borderLeftColor: color.accent,
    paddingLeft: spacing.md,
  },
  rowPressed: { backgroundColor: color.surfaceMuted },
  faded: { opacity: 0.6 },
  checkbox: { paddingTop: 1 },
  checkboxInner: {
    width: CHECKBOX,
    height: CHECKBOX,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: color.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: color.textPrimary, borderColor: color.textPrimary },
  textCol: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start' },
  // The full touch target, on the title's first line, without making the row taller.
  move: { marginVertical: -spacing.md, marginRight: -spacing.md },
  // Starts where the title does. On a narrow phone the icons wrap under the times.
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
    marginLeft: CHECKBOX + spacing.md,
    marginBottom: spacing.xs + 2,
  },
  icons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    alignItems: 'center',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  text: { ...type.rowTitle, flex: 1, color: color.textPrimary },
  textDone: { textDecorationLine: 'line-through', color: color.textMuted },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: spacing.sm + 2,
    rowGap: spacing.xs,
    marginTop: spacing.xxs,
  },
  dueLabel: { fontSize: font.sm, color: color.textMuted, ...weight('500') },
  dueLabelEarlier: { color: color.earlier, ...weight('600') },
  metaText: { fontSize: font.sm, color: color.textMuted, ...weight('500') },
  kindTag: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  kindText: { fontSize: font.xs, color: color.textMuted, ...weight('500') },
}))
