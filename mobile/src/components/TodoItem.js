import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { color, font, radius, spacing } from '../theme'
import { formatDuration } from '../lib/duration'

/**
 * Single commitment row: checkbox, text, and a quiet meta line (time,
 * length, guard, reminder lead, repeat). Tap the row to edit; delete lives
 * in the edit sheet rather than as an always-visible × on every row, so a
 * stray tap can't open a destructive dialog.
 *
 * A commitment whose time has passed reads "from earlier" in warm amber,
 * not "overdue" in alarm red (PRD §5 principle 3: recall, never judgment).
 *
 * `phase` is set only for rows on the Today timeline ('past' | 'now' |
 * 'later', from lib/today.js), whose time column already shows the start
 * and end: the row then drops the clock time and the length from its meta
 * line, says "from earlier" only once the block has fully slipped by, and
 * highlights the block in progress.
 */
export default function TodoItem({ commitment, onToggle, onPress, phase = null }) {
  const isDone = commitment.status === 'done'
  const onTimeline = phase !== null
  const active = phase === 'now' && !isDone
  const dueInfo = formatDueAt(commitment.due_at, isDone)
  const isEarlier = !isDone && (onTimeline ? phase === 'past' : !!dueInfo?.earlier)
  const dueLabel = onTimeline ? (isEarlier ? 'from earlier' : null) : dueInfo?.label
  const hasLength = !onTimeline && commitment.duration_minutes > 0 && !!commitment.due_at
  const isGuarded = !!commitment.focus && !!commitment.due_at
  const hasRecurrence = !!commitment.recurrence && commitment.recurrence !== 'none'
  const hasLead = commitment.reminder_lead_minutes > 0
  const hasMeta = !!dueLabel || hasLength || isGuarded || hasLead || hasRecurrence

  return (
    <Pressable
      onPress={() => onPress(commitment)}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${commitment.text}`}
      style={({ pressed }) => [
        styles.row,
        isDone && styles.rowDone,
        isEarlier && styles.rowEarlier,
        active && styles.rowActive,
        pressed && styles.rowPressed,
      ]}
    >
      <Pressable
        onPress={() => onToggle(commitment)}
        hitSlop={10}
        style={styles.checkbox}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: isDone }}
        accessibilityLabel={isDone ? `Mark ${commitment.text} not done` : `Mark ${commitment.text} done`}
      >
        <View style={[styles.checkboxInner, isDone && styles.checkboxChecked]}>
          {isDone && <Ionicons name="checkmark" size={14} color={color.onAccent} />}
        </View>
      </Pressable>

      <View style={styles.textCol}>
        <Text style={[styles.text, isDone && styles.textDone]} numberOfLines={2}>
          {commitment.text}
        </Text>

        {hasMeta && (
          <View style={styles.metaRow}>
            {!!dueLabel && (
              <Text style={[styles.dueLabel, isEarlier && styles.dueLabelEarlier]}>{dueLabel}</Text>
            )}
            {hasLength && <Text style={styles.metaText}>{formatDuration(commitment.duration_minutes)}</Text>}
            {isGuarded && (
              <View style={styles.metaItem} accessibilityLabel="Guarded block">
                <Ionicons name="shield-checkmark" size={11} color={color.accent} />
                <Text style={styles.guardText}>Guarded</Text>
              </View>
            )}
            {hasLead && (
              <View style={styles.metaItem}>
                <Ionicons name="notifications-outline" size={11} color={color.textMuted} />
                <Text style={styles.metaText}>{formatLead(commitment.reminder_lead_minutes)}</Text>
              </View>
            )}
            {hasRecurrence && (
              <View style={styles.metaItem}>
                <Ionicons name="repeat" size={12} color={color.textMuted} />
                <Text style={styles.metaText}>{commitment.recurrence}</Text>
              </View>
            )}
          </View>
        )}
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

  const time = due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (earlier) return { label: sameDay ? `from earlier · ${time}` : `from ${shortDay(due)}`, earlier }
  if (sameDay) return { label: `today · ${time}`, earlier }
  return { label: `${shortDay(due)} · ${time}`, earlier }
}

function shortDay(date) {
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: radius.lg,
    marginBottom: spacing.sm,
  },
  rowPressed: { backgroundColor: color.surfaceRaised },
  rowDone: { opacity: 0.5 },
  rowEarlier: { borderColor: color.earlierBorder, backgroundColor: color.earlierTint },
  rowActive: { borderColor: color.focusBorder, backgroundColor: color.focusTint },
  checkbox: { paddingTop: 1 },
  checkboxInner: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: color.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: color.accent, borderColor: color.accent },
  textCol: { flex: 1 },
  text: { color: color.textPrimary, fontSize: font.lg, lineHeight: 21 },
  textDone: { textDecorationLine: 'line-through', color: color.textSecondary },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: spacing.md,
    rowGap: spacing.xs,
    marginTop: spacing.xs + 2,
  },
  dueLabel: { fontSize: font.sm, color: color.textMuted },
  dueLabelEarlier: { color: color.earlier, fontWeight: '600' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontSize: font.sm, color: color.textMuted },
  guardText: { fontSize: font.sm, color: color.accent, fontWeight: '600' },
})
