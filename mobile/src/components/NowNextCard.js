import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { relativeTime } from '../lib/focus'
import { clockTime } from '../lib/today'
import { formatDuration } from '../lib/duration'
import { hapticSuccess } from '../lib/haptics'
import Button from './Button'
import ProgressRing from './ProgressRing'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

const BADGE = { now: 'NOW', next: 'UP NEXT', earlier: 'STILL ON?' }
const RING_SIZE = 80

/**
 * The Today screen's Now/Next card (ADR-0028) — "what should I be doing
 * right now?"
 *
 * `kind: 'now'` is a block in progress: it shows the time remaining, when
 * it ends, and what follows. `kind: 'next'` is the next block with a
 * countdown and the reminder line the parser wrote for it (ADR-0021).
 * `kind: 'earlier'` is the gentle restart path: something slipped, so the
 * card asks "still on?" and offers to move it — never a red "overdue"
 * (PRD §5 principle 3). A guarded block (focus, ADR-0027) carries a
 * "Guarded focus block" chip.
 *
 * It is the one strong block on Today (ADR-0033, Stitch "bold hero"): a
 * dark panel with a big orange countdown ring for a running block, one
 * full-width orange Done, and quiet text actions to move the block or talk
 * it through.
 *
 * Props:
 *   focus     — result of pickNowNext(): { kind, commitment, start, end, minutesLeft, then }
 *   now       — Date used for the relative time (injected for tests)
 *   onDone    — mark the commitment done
 *   onMove    — open the edit sheet to change its time
 *   onTalk    — open chat to talk it through
 */
export default function NowNextCard({ focus, now = new Date(), onDone, onMove, onTalk }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { commitment, kind } = focus

  function done() {
    hapticSuccess()
    onDone(commitment)
  }

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        {commitment.focus ? (
          <View style={styles.guard} accessible accessibilityLabel="Guarded block">
            <Ionicons name="shield" size={14} color={color.nowAccent} />
            <Text style={styles.guardText}>Guarded focus block</Text>
          </View>
        ) : (
          <View />
        )}
        <View style={[styles.badge, kind === 'now' && styles.badgeNow]}>
          <Text style={[styles.badgeText, kind === 'now' && styles.badgeTextNow]}>{BADGE[kind]}</Text>
        </View>
      </View>

      <View style={styles.mainRow}>
        <View style={styles.textCol}>
          <Text style={styles.title} numberOfLines={3}>
            {commitment.text}
          </Text>
          <Text style={styles.when}>{whenLine(focus, now)}</Text>
          <Subline focus={focus} />
        </View>
        {kind === 'now' && <Countdown focus={focus} now={now} />}
      </View>

      <Button
        label="Done"
        icon="checkmark"
        size="lg"
        onPress={done}
        accessibilityLabel={`Mark ${commitment.text} done`}
        style={styles.done}
      />
      <View style={styles.quietRow}>
        <QuietAction icon="time-outline" label="Move it" a11y={`Move ${commitment.text}`} onPress={() => onMove(commitment)} />
        <QuietAction icon="chatbubble-outline" label="Talk it through" a11y="Talk it through in chat" onPress={onTalk} />
      </View>
    </View>
  )
}

function QuietAction({ icon, label, a11y, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => [styles.quiet, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={16} color={color.nowTextSecondary} />
      <Text style={styles.quietText}>{label}</Text>
    </Pressable>
  )
}

/**
 * The orange ring counting down the running block: full when it starts,
 * empty when it ends, with the time left in the middle.
 */
function Countdown({ focus, now }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { start, end, minutesLeft } = focus
  const total = end - start
  const remaining = total > 0 ? Math.min(1, Math.max(0, (end - now) / total)) : 0
  return (
    <ProgressRing
      progress={remaining}
      size={RING_SIZE}
      stroke={5}
      color={color.accent}
      trackColor={color.nowRaised}
      accessibilityLabel={`${formatDuration(minutesLeft)} left`}
    >
      <Text style={styles.ringValue}>{shortDuration(minutesLeft)}</Text>
      <Text style={styles.ringLabel}>left</Text>
    </ProgressRing>
  )
}

/** "52m", "1h", "1h 20m" — short enough for the ring. */
function shortDuration(minutes) {
  if (minutes < 60) return `${minutes}m`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h}h ${m}m` : `${h}h`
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
  const styles = useStyles()
  const { kind, commitment, then } = focus
  if (kind === 'earlier') {
    return <Text style={styles.phrase}>Still the plan, or has the day changed?</Text>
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
        <Text style={styles.phrase} numberOfLines={1}>
          {commitment.reminder_phrase}
        </Text>
      )}
      {!!length && <Text style={styles.phrase}>{length}</Text>}
    </>
  )
}

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  card: {
    padding: spacing.xxl,
    borderRadius: radius.xxl,
    backgroundColor: color.nowSurface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.nowTrack } : {}),
    ...elevation.hero,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  guard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
    borderRadius: radius.pill,
    backgroundColor: color.nowRaised,
    flexShrink: 1,
  },
  guardText: { ...type.label, color: color.nowText },
  badge: {
    paddingHorizontal: spacing.md - 2,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: color.nowRaised,
  },
  badgeNow: { backgroundColor: color.accent },
  badgeText: { ...type.label, letterSpacing: 0.6, color: color.nowTextSecondary },
  badgeTextNow: { color: color.onAccent },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.lg },
  textCol: { flex: 1 },
  title: { ...type.title, color: color.nowText },
  when: { ...type.callout, color: color.nowText, ...weight('600'), marginTop: spacing.xs + 2 },
  phrase: { ...type.callout, color: color.nowTextSecondary, marginTop: spacing.xxs },
  ringValue: { color: color.nowText, fontSize: font.md, lineHeight: 18, ...weight('800') },
  ringLabel: { color: color.nowTextSecondary, fontSize: font.xs, lineHeight: 14, ...weight('500') },
  done: { marginTop: spacing.xxl, borderRadius: radius.button },
  quietRow: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.sm },
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
  },
  quietText: { color: color.nowTextSecondary, fontSize: font.md, ...weight('600') },
  pressed: { backgroundColor: color.nowRaised },
}))
