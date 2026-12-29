import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { getCalendarConnection } from '../api'
import AddEditTodoModal from '../components/AddEditTodoModal'
import ConfirmModal from '../components/ConfirmModal'
import DayCard, { NeedsDayCard } from '../components/DayCard'
import FollowUpQuestion from '../components/FollowUpQuestion'
import PickDaySheet from '../components/PickDaySheet'
import ScreenHeader from '../components/ScreenHeader'
import SegmentedControl from '../components/SegmentedControl'
import UndoBar from '../components/UndoBar'
import { isAlarm } from '../lib/alarms'
import { repeatLabel } from '../lib/dayTasks'
import { movedMessage, moveChanges, undoMove } from '../lib/moveDay'
import { dailyLine, dailyRoutines, needsDay, planWeek, weekDays, WEEKS } from '../lib/upcoming'
import { useCommitments } from '../lib/useCommitments'
import { useNow } from '../lib/useNow'
import { contentMaxWidth, makeStyles, radius, spacing, type, useTheme } from '../theme'

const EMPTY = { [-1]: 'Nothing to show from last week.', 0: 'Nothing planned this week.', 1: 'Nothing planned next week.' }
const EMPTY_BESIDES_DAILY = { 0: 'Nothing else planned this week.', 1: 'Nothing else planned next week.' }

/**
 * UpcomingScreen — looking around beyond today (ADR-0051): last week, this
 * week or next week, showing only the days with something on them. Today is for
 * doing; this is for seeing what was done, what slipped and what is coming.
 *
 * A task still open on a past day, or with no day at all ("Needs a day", at
 * the end of this week), moves in one tap to today, tomorrow or a picked day,
 * and Undo puts it back. Tasks are ticked and edited as on Today; ticking a
 * repeating one moves it to its next day, so that gets an Undo too. There are
 * no counts of how the week went (PRD §5: recall, never judgment).
 *
 * The server only offers today's calendar events, so that is where they
 * show; with a calendar connected, a line says so.
 */
export default function UpcomingScreen() {
  const styles = useStyles()
  const { color } = useTheme()
  const now = useNow()
  const { commitments, events, loading, refreshing, asking, load, refresh, toggle, remove, turnOff, save, stopAsking } =
    useCommitments('upcoming')
  const [week, setWeek] = useState(0)
  const [editing, setEditing] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [picking, setPicking] = useState(null) // the task whose day is being picked
  const [movingId, setMovingId] = useState(null) // the task being moved or put back
  const [undoable, setUndoable] = useState(null) // the last move or repeating tick: { action, message, undo() }
  const latestAction = useRef(0)
  const hasCalendar = useHasCalendar()

  const days = useMemo(() => planWeek(commitments, week, now, events), [commitments, week, now, events])
  const dayless = week === 0 ? needsDay(commitments) : []
  const routines = week >= 0 ? dailyRoutines(commitments) : []
  const emptyLine = routines.length > 0 ? EMPTY_BESIDES_DAILY[week] : EMPTY[week]
  const mayMissFinishes = week < 0 && commitments.some((c) => c.status !== 'abandoned' && repeatLabel(c))
  const forgetUndo = useCallback(() => setUndoable(null), [])

  function startAction() {
    forgetUndo()
    return ++latestAction.current
  }

  function offerUndo(action, message, undo) {
    if (action === latestAction.current) setUndoable({ action, message, undo })
  }

  async function handleMove(commitment, day) {
    if (!commitment) return
    setPicking(null)
    const action = startAction()
    setMovingId(commitment.id)
    const changes = moveChanges(commitment, day, new Date())
    if (await save(commitment, changes, 'upcoming')) {
      offerUndo(action, movedMessage(commitment, changes, new Date()), () => putBack(commitment, changes))
    }
    setMovingId(null)
  }

  async function putBack(before, changes) {
    setMovingId(before.id)
    let current = { ...before, ...changes }
    let restored = true
    for (const step of undoMove(before)) {
      restored = restored && (await save(current, step, 'undo'))
      current = { ...current, ...step }
    }
    setMovingId(null)
    return restored
  }

  async function handleToggle(commitment) {
    const action = startAction()
    if (!(await toggle(commitment))) return
    if (commitment.status === 'open' && repeatLabel(commitment)) {
      offerUndo(action, 'Marked done', () => untick(commitment))
    }
    await load()
  }

  async function untick(before) {
    setMovingId(before.id)
    const restored = await toggle({ ...before, status: 'done' })
    if (restored) await load()
    setMovingId(null)
    return restored
  }

  async function handleUndo() {
    if (await undoable.undo()) setUndoable((current) => (current === undoable ? null : current))
  }

  function handleEdit(commitment) {
    startAction()
    setEditing(commitment)
  }

  async function handleSave(fields) {
    setEditing(null)
    if (editing) await save(editing, fields, 'upcoming')
  }

  function handleDelete(commitment) {
    setEditing(null)
    setPendingDelete(commitment)
  }

  async function handleTurnOff(alarm) {
    setEditing(null)
    await turnOff(alarm)
  }

  async function confirmDelete() {
    setPendingDelete(null)
    if (pendingDelete) await remove(pendingDelete, now)
  }

  const actions = { onToggle: handleToggle, onEdit: handleEdit, onMove: handleMove, onPickDay: setPicking, movingId }

  return (
    <View style={styles.container}>
      <ScreenHeader title="Upcoming" eyebrow={weekRange(week, now)} />
      <View style={styles.switchRow}>
        <SegmentedControl options={WEEKS} value={week} onChange={setWeek} />
      </View>
      {loading ? (
        <ActivityIndicator color={color.accent} style={styles.loading} />
      ) : (
        <ScrollView
          key={week}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={color.accent} />}
        >
          {routines.length > 0 && <Text style={styles.line}>{dailyLine(routines)}</Text>}
          {days.length === 0 && <Text style={styles.line}>{emptyLine}</Text>}
          {days.map((day) => (
            <DayCard key={day.key} day={day} now={now} actions={actions} />
          ))}
          {dayless.length > 0 && <NeedsDayCard commitments={dayless} now={now} actions={actions} />}
          {hasCalendar && week >= 0 && <Text style={styles.line}>Google Calendar events show for today only.</Text>}
          {mayMissFinishes && <Text style={styles.line}>Finished repeating tasks may not be listed here yet.</Text>}
        </ScrollView>
      )}

      <View style={styles.bottom}>
        {asking.length > 0 && (
          <View style={styles.asking}>
            <FollowUpQuestion
              key={asking[0].id}
              commitments={[asking[0]]}
              onAnswered={load}
              onFinished={() => stopAsking(asking[0].id)}
            />
          </View>
        )}
        {undoable && (
          <UndoBar
            key={undoable.action}
            message={undoable.message}
            disabled={movingId !== null}
            onUndo={handleUndo}
            onExpire={forgetUndo}
          />
        )}
      </View>

      <PickDaySheet commitment={picking} now={now} onPick={handleMove} onCancel={() => setPicking(null)} />
      <AddEditTodoModal
        visible={!!editing}
        initial={editing}
        onSave={handleSave}
        onCancel={() => setEditing(null)}
        onDelete={handleDelete}
        onTurnOff={handleTurnOff}
      />
      <ConfirmModal
        visible={!!pendingDelete}
        title={isAlarm(pendingDelete) ? 'Delete alarm?' : 'Delete todo?'}
        message={pendingDelete?.text}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </View>
  )
}

/** Whether a Google Calendar is connected, checked on every focus; false until known. */
function useHasCalendar() {
  const [connected, setConnected] = useState(false)
  useFocusEffect(
    useCallback(() => {
      let live = true
      async function check() {
        try {
          const status = await getCalendarConnection()
          if (live) setConnected(!!status?.connected)
        } catch {
          // Only a footnote depends on it.
        }
      }
      check()
      return () => {
        live = false
      }
    }, []),
  )
  return connected
}

/** "Dec 28 – Jan 3" */
function weekRange(offset, now) {
  const days = weekDays(offset, now)
  const label = (date) => date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return `${label(days[0])} – ${label(days[6])}`
}

const column = { width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', paddingHorizontal: spacing.xl }

const useStyles = makeStyles(({ color, elevation }) => ({
  container: { flex: 1, backgroundColor: color.background },
  switchRow: { ...column, paddingTop: spacing.lg, paddingBottom: spacing.xs },
  loading: { marginTop: spacing.xxxl },
  // Room under the last card for the Undo bar.
  content: { ...column, paddingBottom: spacing.xxxl * 3 },
  line: { ...type.callout, color: color.textSecondary, marginTop: spacing.lg, paddingHorizontal: spacing.xs },
  // box-none: taps beside the cards fall through to the list underneath.
  bottom: { ...column, position: 'absolute', bottom: spacing.md, gap: spacing.sm, pointerEvents: 'box-none' },
  asking: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    borderRadius: radius.xl,
    borderLeftWidth: 4,
    borderLeftColor: color.accent,
    backgroundColor: color.surface,
    ...elevation.card,
  },
}))
