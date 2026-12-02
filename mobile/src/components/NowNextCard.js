import { StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { relativeTime } from '../lib/focus'
import { clockTime } from '../lib/today'
import { formatDuration } from '../lib/duration'
import Button from './Button'
import IconButton from './IconButton'
import { color, elevation, font, radius, spacing, type } from '../theme'

const EYEBROW = {
  now: { label: 'NOW', icon: 'radio-button-on' },
  next: { label: 'UP NEXT', icon: 'arrow-forward-circle-outline' },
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
        <View style={[styles.badge, isEarlier && styles.badgeEarlier]}>
          <Ionicons name={eyebrow.icon} size={13} color={isEarlier ? color.earlier : color.accentText} />
          <Text style={[styles.eyebrow, isEarlier && styles.eyebrowEarlier]}>{eyebrow.label}</Text>
        </View>
        {!!commitment.focus && <GuardBadge />}
      </View>

      <Text style={styles.title} numberOfLines={3}>
        {commitment.text}
      </Text>
      <Text style={[styles.when, isEarlier && styles.whenEarlier]}>{whenLine(focus, now)}</Text>
      <Subline focus={focus} />
      {kind === 'now' && <Progress focus={focus} now={now} />}

      <View style={styles.actions}>
        <Button
          label="Done"
          icon="checkmark"
          onPress={() => onDone(commitment)}
          accessibilityLabel={`Mark ${commitment.text} done`}
        />
        <Button
          label="Move it"
          variant="outline"
          onPress={() => onMove(commitment)}
          accessibilityLabel={`Move ${commitment.text}`}
        />
        <IconButton
          icon="chatbubble-ellipses-outline"
          label="Talk it through in chat"
          onPress={onTalk}
          style={styles.talk}
        />
      </View>
    </View>
  )
}

/**
 * How far through the running block we are, as a thin bar.
 */
function Progress({ focus, now }) {
  const { start, end } = focus
  const total = end - start
  const done = total > 0 ? Math.min(1, Math.max(0, (now - start) / total)) : 0
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${Math.round(done * 100)}%` }]} />
    </View>
  )
}

/**
 * The time line under the title: "35 min left · ends 3:30 PM" for a running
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
      <Ionicons name="shield-checkmark" size={13} color={color.accentText} />
      <Text style={styles.guardText}>Guarded</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.accentBorder,
    ...elevation.raised,
  },
  cardEarlier: { backgroundColor: color.earlierSoft, borderColor: color.earlierBorder },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
  },
  badgeEarlier: { backgroundColor: color.surface },
  eyebrow: { ...type.eyebrow, color: color.accentText },
  eyebrowEarlier: { color: color.earlier },
  guard: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + 1 },
  guardText: { color: color.accentText, fontSize: font.xs, fontWeight: '600' },
  when: { ...type.callout, color: color.accentText, fontWeight: '600', marginTop: spacing.xs },
  whenEarlier: { color: color.earlier },
  title: { ...type.title, color: color.textPrimary, marginTop: spacing.md },
  phrase: { ...type.callout, color: color.textSecondary, marginTop: spacing.xs + 2 },
  length: { ...type.footnote, color: color.textMuted, marginTop: spacing.xs + 2 },
  track: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    marginTop: spacing.lg,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xl },
  talk: { marginLeft: 'auto' },
})
