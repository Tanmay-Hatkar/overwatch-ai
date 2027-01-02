import { Text, View } from 'react-native'
import { EXTEND_MINUTES, clockText, elapsedMs, remainingMs } from '../lib/focusSession'
import Button from './Button'
import ProgressRing from './ProgressRing'
import { font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

const RING_SIZE = 220
// Past this, large system text would push the time out of the ring.
const CLOCK_MAX_SCALE = 1.2

/**
 * The Focus tab while a session runs or is paused (ADR-0054): the task, the
 * time left, and Done, +15 min and Stop. One without a length (started from a
 * reminder) counts up.
 *
 * Args (props):
 *   session, now: the running session and the time to show it at.
 *   onDone, onExtend, onStop, onResume: the buttons.
 */
export default function FocusRunning({ session, now, onDone, onExtend, onStop, onResume }) {
  const styles = useStyles()
  const { color } = useTheme()
  const paused = session.phase === 'paused'
  const left = remainingMs(session, now)
  const run = elapsedMs(session, now)
  const counting = Number.isFinite(left)
  const clock = clockText(counting ? left : run)
  const caption = paused ? 'paused' : counting ? 'left' : 'so far'

  return (
    <View style={styles.box}>
      <Text style={styles.eyebrow}>You said</Text>
      <Text style={styles.task} accessibilityRole="header">
        {session.text}
      </Text>
      <View style={styles.ring}>
        <ProgressRing
          progress={counting ? left / (left + run) : 1}
          size={RING_SIZE}
          stroke={12}
          color={paused ? color.borderStrong : color.accent}
          trackColor={color.surfaceMuted}
          duration={0}
          accessibilityLabel={`${clock} ${caption}`}
        >
          <Text style={styles.clock} maxFontSizeMultiplier={CLOCK_MAX_SCALE}>
            {clock}
          </Text>
          <Text style={styles.caption} maxFontSizeMultiplier={CLOCK_MAX_SCALE}>
            {caption}
          </Text>
        </ProgressRing>
      </View>
      {paused ? (
        <Button label="Resume" size="lg" onPress={onResume} style={styles.main} />
      ) : (
        <Button label="Done" icon="checkmark" size="lg" onPress={onDone} style={styles.main} />
      )}
      <View style={styles.row}>
        {paused ? (
          <Button label="Done" variant="secondary" size="lg" block onPress={onDone} style={styles.side} />
        ) : (
          <Button label={`+${EXTEND_MINUTES} min`} variant="secondary" size="lg" block onPress={onExtend} style={styles.side} />
        )}
        <Button label="Stop" variant="secondary" size="lg" block onPress={onStop} style={styles.side} />
      </View>
    </View>
  )
}

const useStyles = makeStyles(({ color }) => ({
  box: { alignItems: 'stretch' },
  eyebrow: { ...type.eyebrow, color: color.textMuted, textAlign: 'center' },
  task: { ...type.title, color: color.textPrimary, textAlign: 'center', marginTop: spacing.xs },
  ring: { alignItems: 'center', marginVertical: spacing.xxl },
  clock: { fontSize: 44, lineHeight: 52, letterSpacing: -1, ...weight('800'), color: color.textPrimary, fontVariant: ['tabular-nums'] },
  caption: { fontSize: font.md, color: color.textSecondary, ...weight('600') },
  main: { borderRadius: radius.lg, minHeight: 56 },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  side: { borderRadius: radius.lg },
}))
