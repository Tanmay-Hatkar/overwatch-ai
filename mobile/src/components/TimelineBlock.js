import { Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { clockTime } from '../lib/today'
import TodoItem from './TodoItem'
import SwipeRow from './SwipeRow'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

/**
 * One row of the Today timeline (ADR-0028, restyled in ADR-0033 after the
 * Stitch "bold hero" design): a rail with a round marker, then the
 * commitment row with its times in a small chip above the title.
 *
 * The marker reads the block's state at a glance: an orange dot with a
 * soft halo for the block in progress (the only orange on the rail, whose
 * chip also turns orange and says "Now"), a filled grey dot once done, a
 * warm grey dot for one that slipped by (never red), and a hollow dot for
 * what's later. The checkbox stays the one control for done / not done;
 * swiping the row to the right does the same.
 *
 * Props:
 *   block     — a planToday() timeline entry: { commitment, start, end, phase }
 *   onToggle  — mark done / not done
 *   onPress   — open the edit sheet
 *   onMove    — offer times to move it to
 *   isFirst   — first row of the timeline (no rail above the marker)
 *   isLast    — last row of the timeline (no rail below the marker)
 */
export default function TimelineBlock({ block, onToggle, onPress, onMove, isFirst = false, isLast = false }) {
  const styles = useStyles()
  const { commitment, start, end, phase } = block
  const isDone = commitment.status === 'done'
  const active = phase === 'now' && !isDone

  const chip = (
    <View style={[styles.chip, active && styles.chipNow]}>
      <Text style={[styles.chipText, active && styles.chipTextNow]}>{clockTime(start)}</Text>
      {!!end && (
        <>
          <Text style={[styles.chipText, active && styles.chipTextNow]}>–</Text>
          <Text style={[styles.chipText, active && styles.chipTextNow]}>{clockTime(end)}</Text>
        </>
      )}
      {active && <Text style={[styles.chipText, styles.chipTextNow]}>· Now</Text>}
    </View>
  )

  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View style={[styles.lineTop, isFirst && styles.lineHidden]} />
        <Marker phase={phase} isDone={isDone} />
        <View style={[styles.line, isLast && styles.lineHidden]} />
      </View>
      <View style={styles.item}>
        <SwipeRow done={isDone} onComplete={() => onToggle(commitment)}>
          <TodoItem commitment={commitment} onToggle={onToggle} onPress={onPress} onMove={onMove} phase={phase} timeChip={chip} />
        </SwipeRow>
      </View>
    </View>
  )
}

function Marker({ phase, isDone }) {
  const styles = useStyles()
  if (isDone) return <View style={[styles.marker, styles.markerDone]} />
  if (phase === 'now') return <View style={[styles.marker, styles.markerNow]} />
  if (phase === 'past') return <View style={[styles.marker, styles.markerPast]} />
  return <View style={[styles.marker, styles.markerLater]} />
}

/**
/**
 * A read-only Google Calendar event on the timeline (ADR-0031). Same rail as
 * a block so the day reads as one line, but visibly not the user's own plan:
 * a square blue marker instead of a round dot, a dashed blue card with a
 * calendar glyph instead of a checkbox, and no tap or swipe action — it's
 * edited in Google Calendar, not here.
 *
 * Props:
 *   entry   — a planToday() timeline entry: { event, start, end, phase }
 *   isFirst — first row of the timeline (no rail above the marker)
 *   isLast  — last row of the timeline (no rail below the marker)
 */
export function TimelineEvent({ entry, isFirst = false, isLast = false }) {
  const { event, start, end, phase } = entry
  const times = end ? `${clockTime(start)} – ${clockTime(end)}` : clockTime(start)
  const label = `Calendar event: ${event.title}, ${clockTime(start)}${end ? ` to ${clockTime(end)}` : ''}`
  return (
    <EventRow event={event} when={times} label={label} phase={phase} isFirst={isFirst} isLast={isLast} />
  )
}

/**
 * An all-day calendar event, listed at the top of the timeline.
 *
 * Props:
 *   event   — a calendar event with all_day: true
 *   isFirst — first row of the timeline (no rail above the marker)
 *   isLast  — last row of the timeline (no rail below the marker)
 */
export function AllDayEvent({ event, isFirst = false, isLast = false }) {
  return (
    <EventRow
      event={event}
      when="All day"
      label={`All-day calendar event: ${event.title}`}
      phase="all-day"
      isFirst={isFirst}
      isLast={isLast}
    />
  )
}

function EventRow({ event, when, label, phase, isFirst, isLast }) {
  const styles = useStyles()
  const { color } = useTheme()
  const active = phase === 'now'
  const past = phase === 'past'
  return (
    <View style={styles.row} accessible accessibilityLabel={label}>
      <View style={styles.rail}>
        <View style={[styles.lineTop, isFirst && styles.lineHidden]} />
        <View style={[styles.eventMarker, active && styles.eventMarkerActive]} />
        <View style={[styles.line, isLast && styles.lineHidden]} />
      </View>
      <View style={styles.item}>
        <View style={[styles.eventCard, active && styles.eventCardActive, past && styles.eventCardPast]}>
          <Ionicons name="calendar-outline" size={16} color={color.calendar} style={styles.eventIcon} />
          <View style={styles.eventText}>
            <Text style={styles.eventWhen}>{when}</Text>
            <Text style={styles.eventTitle} numberOfLines={2}>
              {event.title}
            </Text>
            {!!event.location && (
              <Text style={styles.eventMeta} numberOfLines={1}>
                {event.location}
              </Text>
            )}
          </View>
        </View>
      </View>
    </View>
  )
}

/**
 * The "now" line drawn between blocks when nothing is in progress. *
 * Props:
 *   now — Date shown on the line
 */
export function NowLine({ now }) {
  const styles = useStyles()
  return (
    <View style={styles.nowRow} accessibilityLabel={`Now, ${clockTime(now)}`}>
      <View style={styles.nowRail}>
        <View style={styles.nowRailLine} />
        <View style={styles.nowDot} />
      </View>
      <View style={styles.nowLine} />
      <Text style={styles.nowText}>{clockTime(now)}</Text>
    </View>
  )
}

const RAIL_WIDTH = 20
const MARKER = 12
// Lines the marker up with the row's time chip.
const MARKER_TOP = spacing.md + 5

const useStyles = makeStyles(({ color }) => ({
  row: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.xs },
  rail: { width: RAIL_WIDTH, alignItems: 'center' },
  lineTop: { width: 2, height: MARKER_TOP, backgroundColor: color.surfaceMuted },
  line: { flex: 1, width: 2, backgroundColor: color.surfaceMuted },
  lineHidden: { backgroundColor: 'transparent' },
  marker: { width: MARKER, height: MARKER, borderRadius: radius.pill },
  markerLater: { backgroundColor: color.surface, borderWidth: 2, borderColor: color.borderStrong },
  markerPast: { backgroundColor: color.earlier },
  markerDone: { backgroundColor: color.borderStrong },
  markerNow: { backgroundColor: color.accent, boxShadow: `0px 0px 0px 4px ${color.accentSoft}` },
  item: { flex: 1 },
  chip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    alignItems: 'center',
    columnGap: 3,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm + 1,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,  },
  chipNow: { backgroundColor: color.accent },
  chipText: { ...type.label, color: color.textSecondary },
  chipTextNow: { color: color.onAccent, ...weight('700') },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 28 },
  nowRail: { width: RAIL_WIDTH, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  nowRailLine: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: color.surfaceMuted },
  nowDot: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: color.accent },
  nowLine: { flex: 1, height: 2, borderRadius: radius.pill, backgroundColor: color.accent, opacity: 0.5 },
  nowText: { color: color.textPrimary, fontSize: font.xs, ...weight('700') },
  eventMarker: {
    width: MARKER - 2,
    height: MARKER - 2,
    marginTop: 1,
    borderRadius: 2,
    backgroundColor: color.calendar,
  },
  eventMarkerActive: { transform: [{ scale: 1.25 }] },
  eventCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: color.calendarTint,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: color.calendarBorder,
    borderRadius: radius.lg,
    marginBottom: spacing.sm,
  },
  eventCardActive: { borderStyle: 'solid', borderColor: color.calendar },
  eventCardPast: { opacity: 0.6 },
  eventIcon: { marginTop: 2 },
  eventText: { flex: 1 },
  eventWhen: { ...type.label, color: color.calendar },
  eventTitle: { color: color.textPrimary, fontSize: font.lg, lineHeight: 21, ...weight('600'), marginTop: 2 },
  eventMeta: { color: color.textSecondary, fontSize: font.sm, marginTop: 2 },
}))
