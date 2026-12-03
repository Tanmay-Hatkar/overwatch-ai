import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { relativeTime } from '../lib/focus'
import { clockTime } from '../lib/today'
import { formatDuration } from '../lib/duration'
import Button from './Button'
import { font, makeStyles, radius, spacing, type, useTheme } from '../theme'

const EYEBROW = { now: 'NOW', next: 'UP NEXT', earlier: 'STILL ON?' }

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
 * It is the one strong block on Today (ADR-0033): an inverse panel with
 * an orange eyebrow and progress bar, a single primary action (Done), and
 * quiet text actions for moving the block or talking it through.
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
  const isEarlier = kind === 'earlier'

  return (
    <View style={styles.card}>
      <View style={styles.eyebrowRow}>
        <Text style={[styles.eyebrow, isEarlier && styles.eyebrowEarlier]}>{EYEBROW[kind]}</Text>
        {!!commitment.focus && (
          <Ionicons
            name="shield-checkmark"
            size={14}
            color={color.nowTextSecondary}
            accessibilityLabel="Guarded block"
          />
        )}
      </View>

      <Text style={styles.title} numberOfLines={3}>
        {commitment.text}
      </Text>
      <Text style={styles.when}>{whenLine(focus, now)}</Text>
      <Subline focus={focus} />
      {kind === 'now' && <Progress focus={focus} now={now} />}

      <View style={styles.actions}>
        <Button
          label="Done"
          icon="checkmark"
          onPress={() => onDone(commitment)}
          accessibilityLabel={`Mark ${commitment.text} done`}
        />
        <Pressable
          onPress={() => onMove(commitment)}
          accessibilityRole="button"
          accessibilityLabel={`Move ${commitment.text}`}
          style={({ pressed }) => [styles.textAction, pressed && styles.pressed]}
        >
          <Text style={styles.textActionLabel}>Move it</Text>
        </Pressable>
        <Pressable
          onPress={onTalk}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="Talk it through in chat"
          style={({ pressed }) => [styles.talk, pressed && styles.pressed]}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={20} color={color.nowTextSecondary} />
        </Pressable>
      </View>
    </View>
  )
}

/**
 * How far through the running block we are, as a thin bar.
 */
function Progress({ focus, now }) {
  const styles = useStyles()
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

const useStyles = makeStyles(({ color, elevation }) => ({
  card: {
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: color.nowSurface,
    ...elevation.raised,
  },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  eyebrow: { ...type.eyebrow, color: color.nowAccent },
  eyebrowEarlier: { color: color.nowTextSecondary },
  title: { ...type.title, color: color.nowText, marginTop: spacing.sm },
  when: { ...type.callout, color: color.nowText, fontWeight: '600', marginTop: spacing.xs },
  phrase: { ...type.footnote, color: color.nowTextSecondary, marginTop: spacing.xs },
  track: {
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: color.nowTrack,
    marginTop: spacing.lg,
    overflow: 'hidden',
  },
  fill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xl },
  textAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill },
  textActionLabel: { color: color.nowText, fontSize: font.md, fontWeight: '600' },
  talk: {
    marginLeft: 'auto',
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: color.nowTrack },
}))
