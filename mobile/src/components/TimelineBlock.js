import { StyleSheet, Text, View } from 'react-native'
import { clockTime } from '../lib/today'
import TodoItem from './TodoItem'
import { color, font, radius, spacing } from '../theme'

/**
 * One row of the Today timeline (ADR-0028): a time column (start, and the
 * end when the block has a length), a rail dot, and the commitment row.
 *
 * The block in progress gets an accent dot and a tinted row. A block that
 * slipped by keeps TodoItem's amber "from earlier" — never red.
 *
 * Props:
 *   block     — a planToday() timeline entry: { commitment, start, end, phase }
 *   onToggle  — mark done / not done
 *   onPress   — open the edit sheet
 */
export default function TimelineBlock({ block, onToggle, onPress }) {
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
        <View style={[styles.dot, phase === 'later' && styles.dotLater, active && styles.dotActive]} />
        <View style={styles.line} />
      </View>
      <View style={styles.item}>
        <TodoItem commitment={commitment} onToggle={onToggle} onPress={onPress} phase={phase} />
      </View>
    </View>
  )
}

/**
 * The thin "now" line drawn between blocks when nothing is in progress.
 *
 * Props:
 *   now — Date shown on the line
 */
export function NowLine({ now }) {
  return (
    <View style={styles.nowRow} accessibilityLabel={`Now, ${clockTime(now)}`}>
      <Text style={styles.nowText}>{clockTime(now)}</Text>
      <View style={styles.nowDot} />
      <View style={styles.nowLine} />
    </View>
  )
}

const TIME_COL_WIDTH = 64
const RAIL_WIDTH = 18

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch' },
  timeCol: { width: TIME_COL_WIDTH, paddingTop: spacing.md + 2, alignItems: 'flex-end' },
  start: { color: color.textSecondary, fontSize: font.sm, fontWeight: '700' },
  startActive: { color: color.accent },
  muted: { color: color.textMuted },
  end: { color: color.textMuted, fontSize: font.xs, marginTop: 2 },
  rail: { width: RAIL_WIDTH, alignItems: 'center' },
  dot: {
    width: 9,
    height: 9,
    borderRadius: radius.pill,
    backgroundColor: color.borderStrong,
    marginTop: spacing.md + 6,
  },
  dotLater: { backgroundColor: color.background, borderWidth: 1.5, borderColor: color.textMuted },
  dotActive: { backgroundColor: color.accent },
  line: { flex: 1, width: 1, backgroundColor: color.border, marginTop: 2 },
  item: { flex: 1 },
  nowRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  nowText: {
    width: TIME_COL_WIDTH,
    textAlign: 'right',
    color: color.accent,
    fontSize: font.xs,
    fontWeight: '800',
  },
  nowDot: { width: 7, height: 7, borderRadius: radius.pill, backgroundColor: color.accent, marginHorizontal: (RAIL_WIDTH - 7) / 2 },
  nowLine: { flex: 1, height: 1, backgroundColor: color.focusBorder },
})
