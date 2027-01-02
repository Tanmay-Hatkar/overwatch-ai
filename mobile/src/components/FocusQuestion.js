import { Text, View } from 'react-native'
import { EXTEND_MINUTES } from '../lib/focusSession'
import Button from './Button'
import { makeStyles, radius, spacing, type } from '../theme'

/**
 * "Did you do it?" on the Focus tab (ADR-0054).
 *
 * Args (props):
 *   session: the session being asked about.
 *   timeUp: the time has run out and the clock still runs, so more can be added.
 *   onAnswer(done): Yes (true) or Not yet (false).
 *   onExtend: "+15 min".
 */
export function FocusQuestion({ session, timeUp, onAnswer, onExtend }) {
  const styles = useStyles()
  const note = session.forgotten ? 'The timer was left running, so it was stopped.' : timeUp ? 'Time’s up.' : null
  return (
    <View>
      {!!note && <Text style={styles.note}>{note}</Text>}
      <Text style={styles.title} accessibilityRole="header">
        Did you do it?
      </Text>
      <Text style={styles.task}>{session.text}</Text>
      <View style={styles.row}>
        <Button label="Not yet" variant="secondary" size="lg" block onPress={() => onAnswer(false)} style={styles.answer} />
        <Button label="Yes" size="lg" block onPress={() => onAnswer(true)} style={styles.answer} />
      </View>
      {timeUp && <Button label={`+${EXTEND_MINUTES} min`} variant="ghost" onPress={onExtend} style={styles.more} />}
    </View>
  )
}

/**
 * The one line after the answer: the time it took, and the drifts.
 *
 * Args (props):
 *   session: the answered session.
 *   onDismiss: back to the question "What's the one thing…".
 */
export function FocusSummary({ session, onDismiss }) {
  const styles = useStyles()
  return (
    <View>
      <Text style={styles.note}>{session.done ? 'Done' : 'Still open'}</Text>
      <Text style={styles.task}>{session.text}</Text>
      <Text style={styles.line} accessibilityRole="header">
        {session.line}
      </Text>
      <Button label="Next thing" size="lg" onPress={onDismiss} style={styles.next} />
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  note: { ...type.callout, color: color.textSecondary, marginBottom: spacing.xs },
  // The padding here and on line keeps Android from cutting the tails of letters like g and y.
  title: { ...type.display, color: color.textPrimary, paddingBottom: spacing.xs },
  task: { ...type.headline, color: color.textSecondary, marginTop: spacing.sm },
  line: { ...type.largeTitle, color: color.textPrimary, marginTop: spacing.xl, paddingBottom: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xxl },
  answer: { borderRadius: radius.lg, minHeight: 56 },
  more: { marginTop: spacing.sm },
  next: { marginTop: spacing.xxl, borderRadius: radius.lg, minHeight: 56 },
}))
