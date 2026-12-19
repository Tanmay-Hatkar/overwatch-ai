import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'
import { planDayLabel, planRows } from '../lib/dayPlan'

const KIND_ICON = { task: 'ellipse', break: 'cafe-outline', fixed: 'calendar-outline' }

/**
 * PlanCard — a proposed day plan under a chat reply (ADR-0040): a heading
 * naming the day it plans, one row per time block (a task shows its kind's
 * icon — meeting, focus, routine ... — ADR-0041), and a single "Lock it in"
 * button while it's the plan waiting for confirmation. Locking in saves the
 * tasks and the fixed times the user stated (a shift), never calendar events
 * or existing commitments. Tasks read strongest; breaks and fixed rows are
 * muted, and a stated fixed row shows its kind's icon instead of the
 * calendar's, since it will be added. Changes are asked for in chat ("move
 * gym to the evening"), which re-proposes.
 *
 * Props:
 *   plan: the blocks from the plan_day reply.
 *   state: undefined | 'busy' | 'locked' | 'failed' (the lock-in so far).
 *   canLock: whether this card is the pending plan (and chat is idle).
 *   pending: whether this is the latest proposal (older ones say superseded).
 *   onLock: called when "Lock it in" is tapped.
 */
export default function PlanCard({ plan, state, canLock, pending, onLock }) {
  const styles = useStyles()
  const { color } = useTheme()
  const rows = planRows(plan)
  const locked = state === 'locked'
  const dayLabel = planDayLabel(plan)

  return (
    <View style={styles.card} accessibilityLabel={`Proposed ${dayLabel.toLowerCase()}`}>
      <Text style={styles.eyebrow}>{locked ? `Locked in · ${dayLabel}` : dayLabel}</Text>
      {rows.map((row) => (
        <View key={row.key} style={styles.row} testID={`plan-row-${row.kind}`}>
          <Ionicons
            name={rowIcon(row)}
            size={row.kind === 'task' && !row.focus && !row.itemKind ? 8 : 14}
            color={row.kind === 'task' ? color.accent : color.textMuted}
            style={styles.icon}
            accessibilityLabel={row.itemKind?.label}
            testID={row.itemKind ? `plan-kind-${row.itemKind.value}` : undefined}
          />
          <Text style={[styles.time, row.kind !== 'task' && styles.muted]}>{row.time}</Text>
          <Text style={[styles.text, row.kind !== 'task' && styles.mutedText]} numberOfLines={2}>
            {row.text}
          </Text>
        </View>
      ))}
      {locked ? (
        <View style={styles.lockedRow}>
          <Ionicons name="checkmark-circle" size={18} color={color.accentText} />
          <Text style={styles.lockedText}>On your schedule</Text>
        </View>
      ) : pending ? (
        <>
          {state === 'failed' && <Text style={styles.error}>Couldn't lock it in. Try again.</Text>}
          <Pressable
            testID="plan-lock-button"
            onPress={onLock}
            disabled={!canLock || state === 'busy'}
            accessibilityRole="button"
            accessibilityLabel="Lock it in"
            style={({ pressed }) => [
              styles.lock,
              (!canLock || state === 'busy') && styles.lockDisabled,
              pressed && styles.lockPressed,
            ]}
          >
            {state === 'busy' ? (
              <ActivityIndicator size="small" color={color.onAccent} />
            ) : (
              <Text style={styles.lockText}>Lock it in</Text>
            )}
          </Pressable>
          <Text style={styles.hint}>Or tell me what to change.</Text>
        </>
      ) : (
        <Text style={styles.hint}>Replaced by a newer plan.</Text>
      )}
    </View>
  )
}

/**
 * A row's icon: the guard for a focus-guarded task, else the task's kind
 * (meeting, routine ...), else the block kind's (dot, cup, calendar).
 */
function rowIcon(row) {
  if (row.focus) return 'shield'
  if ((row.kind === 'task' || row.stated) && row.itemKind) return row.itemKind.icon
  return KIND_ICON[row.kind] ?? 'ellipse'
}

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  card: {
    marginTop: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.card,
  },
  eyebrow: { ...type.eyebrow, color: color.textSecondary, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs + 1 },
  icon: { width: 16, textAlign: 'center' },
  time: { ...type.footnote, color: color.textPrimary, minWidth: 128, ...weight('600') },
  muted: { color: color.textMuted },
  text: { ...type.callout, color: color.textPrimary, flex: 1 },
  mutedText: { color: color.textSecondary },
  lock: {
    marginTop: spacing.md,
    minHeight: 44,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockPressed: { backgroundColor: color.accentPressed },
  lockDisabled: { opacity: 0.5 },
  lockText: { color: color.onAccent, fontSize: font.md, ...weight('700') },
  hint: { ...type.footnote, color: color.textMuted, marginTop: spacing.sm, textAlign: 'center' },
  error: { ...type.footnote, color: color.danger, marginTop: spacing.sm },
  lockedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.md },
  lockedText: { ...type.footnote, color: color.accentText, ...weight('700') },
}))
