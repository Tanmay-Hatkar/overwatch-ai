import { Text } from 'react-native'
import MoveChoices from './MoveChoices'
import Sheet from './Sheet'
import { whenLabel } from '../lib/moveDay'
import { moveOptions, repeatNote } from '../lib/moveTime'
import { clockTime, isSameDay } from '../lib/today'
import { makeStyles, spacing, type } from '../theme'

const ICONS = { half: 'time-outline', later: 'partly-sunny-outline', tomorrow: 'calendar-outline' }

/**
 * "Move it" on Today (ADR-0053): a short list of when, each showing the time
 * it stands for, so one tap moves the task. Pick a time opens the full sheet.
 *
 * Args (props):
 *   commitment: the task to move, or null when closed.
 *   commitments, events: the rest of the day, to find a free gap.
 *   now: the current time.
 *   onMove(changes): called with the PATCH body of the choice tapped.
 *   onPickTime(commitment): called to pick an exact time instead.
 *   onCancel: called when closed without choosing.
 */
export default function MoveSheet({ commitment, commitments, events, now, onMove, onPickTime, onCancel }) {
  const styles = useStyles()
  const note = commitment && repeatNote(commitment)

  function choices() {
    const moves = moveOptions(commitment, { commitments, events, now }).map(({ key, label, changes }) => {
      const when = timeShown(key, changes, now)
      return { label, when, icon: ICONS[key], spoken: when ? `${label}, ${when}` : label, onPress: () => onMove(changes) }
    })
    return [...moves, { label: 'Pick a time', icon: 'options-outline', spoken: 'Pick a time', onPress: () => onPickTime(commitment) }]
  }

  return (
    <Sheet visible={!!commitment} title="Move it" onCancel={onCancel}>
      {commitment && (
        <>
          <Text style={styles.task} numberOfLines={2}>
            {commitment.text}
          </Text>
          {!!note && <Text style={styles.note}>{note}</Text>}
          <MoveChoices choices={choices()} list />
        </>
      )}
    </Sheet>
  )
}

/** The time beside a choice, with its day unless that is today or in the label. A day task has none. */
function timeShown(key, changes, now) {
  if (!changes.due_at) return null
  const at = new Date(changes.due_at)
  return key === 'tomorrow' || isSameDay(at, now) ? clockTime(at) : whenLabel(changes, now)
}

const useStyles = makeStyles(({ color }) => ({
  task: { ...type.body, color: color.textSecondary },
  note: { ...type.footnote, color: color.textMuted, marginTop: spacing.xs },
}))
