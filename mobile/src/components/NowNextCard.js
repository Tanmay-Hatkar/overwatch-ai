import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { relativeTime } from '../lib/focus'
import { clockTime } from '../lib/today'
import { formatDuration } from '../lib/duration'
import { color, font, radius, spacing } from '../theme'

const EYEBROW = {
  now: { label: 'NOW', icon: 'radio-button-on' },
  next: { label: 'UP NEXT', icon: 'flash-outline' },
  earlier: { label: 'STILL ON?', icon: 'time-outline' },
}

/**
 * The Today screen's Now/Next card (ADR-0028) — "what should I be doing
 * right now?"
 *
 * `kind: 'now'` is a block in progress: it shows the time remaining, when
 * it ends, and what follows. `kind: 'next'` is the next block with a
 * countdown and the reminder line the parser wrote for it (ADR-0021).
 * `kind: 'earlier'` is the gentle restart path: something slipped, so the
 * card asks "still on?" and offers to move it — never a red "overdue"
 * (PRD §5 principle 3). A guarded block (focus, ADR-0027) carries a shield.
 *
 * Props:
 *   focus     — result of pickNowNext(): { kind, commitment, start, end, minutesLeft, then }
 *   now       — Date used for the relative time (injected for tests)
 *   onDone    — mark the commitment done
 *   onMove    — open the edit sheet to change its time
 *   onTalk    — open chat to talk it through
 */
export default function NowNextCard({ focus, now = new Date(), onDone, onMove, onTalk }) {
  const { commitment, kind } = focus
  const isEarlier = kind === 'earlier'
  const eyebrow = EYEBROW[kind]

  return (
    <View style={[styles.card, isEarlier && styles.cardEarlier]}>
      <View style={styles.eyebrowRow}>
        <Ionicons name={eyebrow.icon} size={13} color={isEarlier ? color.earlier : color.accent} />
        <Text style={[styles.eyebrow, isEarlier && styles.eyebrowEarlier]}>{eyebrow.label}</Text>
        {!!commitment.focus && <GuardBadge />}
        <Text style={styles.when}>{whenLine(focus, now)}</Text>
      </View>

      <Text style={styles.title} numberOfLines={3}>
        {commitment.text}
      </Text>
      <Subline focus={focus} />

      <View style={styles.actions}>
        <Pressable
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          onPress={() => onDone(commitment)}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${commitment.text} done`}
        >
          <Ionicons name="checkmark" size={16} color={color.onAccent} />
          <Text style={styles.primaryText}>Done</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
          onPress={() => onMove(commitment)}
          accessibilityRole="button"
          accessibilityLabel={`Move ${commitment.text}`}
        >
          <Text style={styles.secondaryText}>Move it</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
          onPress={onTalk}
          accessibilityRole="button"
          accessibilityLabel="Talk it through in chat"
          hitSlop={6}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={18} color={color.textSecondary} />
        </Pressable>
      </View>
    </View>
  )
}

/**
 * Right-aligned time line: "35 min left · ends 3:30 PM" for a running
 * block, otherwise "2:30 PM · in 45 min" / "11:00 AM · 3 hr ago".
 */
function whenLine({ kind, start, end, minutesLeft }, now) {
  if (kind === 'now') return `${formatDuration(minutesLeft)} left · ends ${clockTime(end)}`
  return `${clockTime(start)} · ${relativeTime(start, now)}`
}

function Subline({ focus }) {
  const { kind, commitment, then } = focus
  if (kind === 'earlier') {
    return <Text style={styles.phrase}>This slipped by. Still the plan, or has the day changed?</Text>
  }
  if (kind === 'now') {
    if (!then) return null
    return (
      <Text style={styles.phrase} numberOfLines={1}>
        Then: {then.text} at {clockTime(new Date(then.due_at))}
      </Text>
    )
  }
  const length = commitment.duration_minutes ? `${formatDuration(commitment.duration_minutes)} block` : null
  return (
    <>
      {!!commitment.reminder_phrase && (
        <Text style={styles.phrase} numberOfLines={2}>
          {commitment.reminder_phrase}
        </Text>
      )}
      {!!length && <Text style={styles.length}>{length}</Text>}
    </>
  )
}

function GuardBadge() {
  return (
    <View style={styles.guard} accessibilityLabel="Guarded block">
      <Ionicons name="shield-checkmark" size={11} color={color.accent} />
      <Text style={styles.guardText}>Guarded</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: color.focusTint,
    borderWidth: 1,
    borderColor: color.focusBorder,
  },
  cardEarlier: { backgroundColor: color.earlierTint, borderColor: color.earlierBorder },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  eyebrow: { color: color.accent, fontSize: font.xs, fontWeight: '800', letterSpacing: 1.2 },
  eyebrowEarlier: { color: color.earlier },
  guard: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: spacing.xs },
  guardText: { color: color.accent, fontSize: font.xs, fontWeight: '600' },
  when: { color: color.textSecondary, fontSize: font.sm, marginLeft: 'auto' },
  title: {
    color: color.textPrimary,
    fontSize: font.xxl - 2,
    fontWeight: '700',
    lineHeight: 26,
    marginTop: spacing.md,
    letterSpacing: -0.2,
  },
  phrase: { color: color.textSecondary, fontSize: font.md, lineHeight: 20, marginTop: spacing.xs + 2 },
  length: { color: color.textMuted, fontSize: font.sm, marginTop: spacing.xs + 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: color.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
  },
  primaryText: { color: color.onAccent, fontWeight: '700', fontSize: font.md },
  secondary: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.borderStrong,
  },
  secondaryText: { color: color.textPrimary, fontWeight: '600', fontSize: font.md },
  ghost: {
    marginLeft: 'auto',
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surfaceRaised,
  },
  pressed: { opacity: 0.75 },
})
