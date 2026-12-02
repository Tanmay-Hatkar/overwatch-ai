import { StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { clockTime } from '../lib/today'
import TodoItem from './TodoItem'
import { color, font, radius, spacing } from '../theme'

/**
 * One row of the Today timeline (ADR-0028, restyled in ADR-0033): a time
 * column (start, and the end when the block has a length), a rail with a
 * round marker, and the commitment card.
 *
 * The marker reads the block's state at a glance: a filled accent ring for
 * the block in progress, a tick once done, a warm amber dot for one that
 * slipped by (never red), and a quiet hollow dot for what's later.
 *
 * Props:
 *   block     — a planToday() timeline entry: { commitment, start, end, phase }
 *   onToggle  — mark done / not done
 *   onPress   — open the edit sheet
 *   isFirst   — first row of the timeline (no rail above the marker)
 *   isLast    — last row of the timeline (no rail below the marker)
 */
export default function TimelineBlock({ block, onToggle, onPress, isFirst = false, isLast = false }) {
  const { commitment, start, end, phase } = block
  const isDone = commitment.status === 'done'
  const active = phase === 'now' && !isDone

  return (
    <View style={styles.row}>
      <View style={styles.timeCol}>
        <Text style={[styles.start, active && styles.startActive, isDone && styles.muted]}>{clockTime(start)}</Text>
        {!!end && <Text style={styles.end}>{clockTime(end)}</Text>}
      </View>
      <View style={styles.rail}>
        <View style={[styles.lineTop, isFirst && styles.lineHidden]} />
        <Marker phase={phase} isDone={isDone} />
        <View style={[styles.line, isLast && styles.lineHidden]} />
      </View>
      <View style={styles.item}>
        <TodoItem commitment={commitment} onToggle={onToggle} onPress={onPress} phase={phase} />
      </View>
    </View>
  )
}

function Marker({ phase, isDone }) {
  if (isDone) {
    return (
      <View style={[styles.marker, styles.markerDone]}>
        <Ionicons name="checkmark" size={13} color={color.accentText} />
      </View>
    )
  }
  if (phase === 'now') {
    return (
      <View style={[styles.marker, styles.markerNow]}>
        <View style={styles.markerNowCore} />
      </View>
    )
  }
  if (phase === 'past') return <View style={[styles.marker, styles.markerPast]} />
  return <View style={[styles.marker, styles.markerLater]} />
}

/**
 * The "now" line drawn between blocks when nothing is in progress.
 *
 * Props:
 *   now — Date shown on the line
 */
export function NowLine({ now }) {
  return (
    <View style={styles.nowRow} accessibilityLabel={`Now, ${clockTime(now)}`}>
      <View style={styles.nowTimeCol}>
        <Text style={styles.nowText}>{clockTime(now)}</Text>
      </View>
      <View style={styles.nowRail}>
        <View style={styles.nowRailLine} />
        <View style={styles.nowDot} />
      </View>
      <View style={styles.nowLine} />
    </View>
  )
}

const TIME_COL_WIDTH = 70
const RAIL_WIDTH = 30
const MARKER = 20
// Lines the marker up with the first line of the card's title.
const MARKER_TOP = spacing.lg

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch' },
  timeCol: { width: TIME_COL_WIDTH, paddingTop: MARKER_TOP - 1, alignItems: 'flex-end' },
  start: { color: color.textPrimary, fontSize: font.sm, fontWeight: '600' },
  startActive: { color: color.accentText, fontWeight: '700' },
  muted: { color: color.textMuted },
  end: { color: color.textMuted, fontSize: font.xs, marginTop: spacing.xxs },
  rail: { width: RAIL_WIDTH, alignItems: 'center' },
  lineTop: { width: 2, height: MARKER_TOP, backgroundColor: color.border },
  line: { flex: 1, width: 2, backgroundColor: color.border },
  lineHidden: { backgroundColor: 'transparent' },
  marker: {
    width: MARKER,
    height: MARKER,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerLater: { backgroundColor: color.surface, borderWidth: 2, borderColor: color.borderStrong },
  markerPast: { backgroundColor: color.earlierSoft, borderWidth: 2, borderColor: color.earlier },
  markerDone: { backgroundColor: color.accentSoft },
  markerNow: { backgroundColor: color.accentSoft, borderWidth: 2, borderColor: color.accent },
  markerNowCore: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.accent },
  item: { flex: 1, paddingLeft: spacing.xs },
  nowRow: { flexDirection: 'row', alignItems: 'center', minHeight: 28 },
  nowTimeCol: { width: TIME_COL_WIDTH, alignItems: 'flex-end' },
  nowText: { color: color.accentText, fontSize: font.xs, fontWeight: '700' },
  nowRail: { width: RAIL_WIDTH, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  nowRailLine: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: color.border },
  nowDot: { width: 10, height: 10, borderRadius: radius.pill, backgroundColor: color.accent },
  nowLine: { flex: 1, height: 2, borderRadius: radius.pill, backgroundColor: color.accent, opacity: 0.5 },
})
