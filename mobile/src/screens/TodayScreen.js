import { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import {
  createCommitment,
  deleteCommitment,
  getTodayCalendarEvents,
  listCommitments,
  updateCommitment,
} from '../api'
import { useAuth } from '../contexts/AuthContext'
import { movesOnWhenDone, reopenChanges } from '../lib/dayTasks'
import { dailyNoteFor, firstNameOf, greetingFor } from '../lib/focus'
import { daySummary, pickNowNext, planToday, todaySections } from '../lib/today'
import { formatDuration } from '../lib/duration'
import { useNow } from '../lib/useNow'
import { useMoveTime } from '../lib/useMoveTime'
import { syncCommitmentReminders } from '../lib/notifications'
import { onTaskNudgesChanged, refreshTaskNudges, reopenTask, stopTaskTimer } from '../lib/taskNudges'
import { startNudgeFetch } from '../lib/taskNudgesConfig'
import { track, trackOnce } from '../lib/usageLog'
import { blockPhaseEvents, changedFields, isTimedBlock, minutesMoved, planProps } from '../lib/usageEvents'
import { reconcileRingAlarms } from '../lib/ringAlarm'
import {
  clearMoveRequest,
  hasConsent,
  isFocusGuardSupported,
  subscribeMoveRequests,
  syncFocusPlan,
} from '../lib/focusGuard'
import TodoItem from '../components/TodoItem'
import SwipeRow from '../components/SwipeRow'
import TimelineBlock, { AllDayEvent, NowLine, TimelineEvent } from '../components/TimelineBlock'
import GuardStatusCard from '../components/GuardStatusCard'
import NowNextCard from '../components/NowNextCard'
import AddEditTodoModal from '../components/AddEditTodoModal'
import ConfirmModal from '../components/ConfirmModal'
import MoveSheet from '../components/MoveSheet'
import MovedBar from '../components/MovedBar'
import FollowUpQuestion from '../components/FollowUpQuestion'
import OnboardingModal from '../components/OnboardingModal'
import ScreenHeader from '../components/ScreenHeader'
import IconButton from '../components/IconButton'
import EmptyState from '../components/EmptyState'
import { useOnboarding } from '../onboarding/useOnboarding'
import { contentMaxWidth, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

// The Today shortcut to the day's note on the Reflect tab (ADR-0033).
const DAILY_NOTE_SHORTCUT = {
  morning: { icon: 'partly-sunny-outline', label: 'Morning brief' },
  evening: { icon: 'moon-outline', label: 'Evening reflection' },
}

/**
 * TodayScreen — the home screen: planning this one day (ADR-0028).
 *
 * Top to bottom: the Now/Next card (the block in progress, or the next
 * one), a one-line "x of y done" summary of today's plan, today's
 * timeline of timed blocks with read-only Google Calendar events
 * interleaved (ADR-0031), untimed todos for today, then what's carried
 * over from earlier days, what's coming up, and what's done — each
 * section on a card of its own (ADR-0033, Stitch "bold hero"). Bucketing,
 * Now/Next selection and the summary are pure (lib/today.js); this screen
 * only fetches, renders, and wires actions. Any of the user's own rows
 * can be swiped right to mark it done; calendar events are read-only.
 *
 * Carried-over items read "from earlier" in a quiet warm grey, never "overdue" in red
 * (ADR-0025, PRD §5 principle 3). Weekly goals, chat and the daily notes
 * are tabs of their own (ADR-0033); a card under the greeting opens the
 * morning brief or evening reflection, whichever fits the time of day.
 *
 * Finishing a follow-up can bring up one question on a card above the chat bar
 * (ADR-0049): its next day is a Sunday, or the third had no reply.
 *
 * "Move it" on the Now card and on each open row offers a few times to move to
 * in one tap, with an Undo above the chat bar (ADR-0053).
 *
 * A new device gets a short walkthrough of the core loop on top of this
 * screen once; "How it works" in the header replays it (ADR-0032).
 */
export default function TodayScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { user, preview } = useAuth()
  const onboarding = useOnboarding()
  const now = useNow()
  const [commitments, setCommitments] = useState([])
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [modalVisible, setModalVisible] = useState(false)
  const [editing, setEditing] = useState(null) // commitment being edited, or null for "new"
  const [pendingDelete, setPendingDelete] = useState(null) // commitment awaiting delete confirmation
  const [moveRequest, setMoveRequest] = useState(null) // block id from the nudge's "Move it"
  const [asking, setAsking] = useState([]) // follow-ups just finished that have a question
  const [editSource, setEditSource] = useState('manual') // where the edit sheet was opened from (usage log)

  const moveTime = useMoveTime(save)

  // Calendar events are context, not the plan: a failure (offline, Google
  // down) just leaves them off the timeline, with no alert.
  const loadEvents = useCallback(async () => {
    try {
      setEvents((await getTodayCalendarEvents()) ?? [])
    } catch {
      setEvents([])
    }
  }, [])

  const load = useCallback(async () => {
    loadEvents()
    const order = startNudgeFetch()
    try {
      const data = await listCommitments()
      setCommitments(data)
      // Reconcile the OS notification schedule with whatever's actually
      // in the list now -- best-effort, never blocks the UI on failure.
      syncCommitmentReminders(data, order)
      reconcileRingAlarms(data)
      syncFocusPlan()
    } catch (err) {
      Alert.alert('Could not load todos', err.message || 'Try again.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [loadEvents])

  // Refetch every time this screen regains focus, not just on mount --
  // commitments created via ChatScreen need to show up on the way back.
  useFocusEffect(
    useCallback(() => {
      load()
    }, [load]),
  )

  // A Done / Drop / Start answered on a task nudge (ADR-0044), or the
  // background refresh, changed the plan: show it.
  useEffect(() => onTaskNudgesChanged(() => load()), [load])

  // "Move it" on the distraction nudge (ADR-0034): come back to Today and
  // open that block's edit sheet so the user can pick a new time.
  useEffect(
    () =>
      subscribeMoveRequests((blockId) => {
        setMoveRequest(blockId)
        navigation.navigate('Today')
      }),
    [navigation],
  )

  useEffect(() => {
    if (!moveRequest || loading) return
    clearMoveRequest()
    setMoveRequest(null)
    const block = commitments.find((c) => c.id === moveRequest)
    if (block) {
      setEditing(block)
      setEditSource('nudge')
      setModalVisible(true)
    }
  }, [moveRequest, loading, commitments])

  // Usage log (ADR-0036): blocks that started or ended, each logged once.
  useEffect(() => {
    if (loading) return
    for (const e of blockPhaseEvents(commitments, now)) trackOnce(e.key, e.type, e.properties, e.at)
  }, [commitments, now, loading])

  async function openFocusGuard() {
    navigation.navigate((await hasConsent()) ? 'FocusGuard' : 'FocusDisclosure')
  }

  async function handleRefresh() {
    setRefreshing(true)
    await load()
  }

  async function handleToggle(commitment) {
    moveTime.forget()
    const newStatus = commitment.status === 'done' ? 'open' : 'done'
    logToggle(commitment, newStatus)
    setCommitments((prev) =>
      prev.map((c) => (c.id === commitment.id ? { ...c, status: newStatus } : c)),
    )
    // Finishing a day task or a repeating one moved it on (ADR-0049), so unticking puts it back.
    const changes = newStatus === 'open' && movesOnWhenDone(commitment) ? reopenChanges(commitment) : { status: newStatus }
    stopAsking(commitment.id)
    try {
      const updated = await updateCommitment(commitment.id, changes)
      if (updated?.follow_up_questions?.length) setAsking((prev) => [...prev, updated])
      if (newStatus === 'done') stopTaskTimer(commitment.id, 'done')
      else await reopenTask(commitment.id)
      refreshTaskNudges()
      syncFocusPlan()
    } catch (err) {
      Alert.alert("Couldn't update", err.message || 'Try again.')
      load()
    }
  }

  function stopAsking(id) {
    setAsking((prev) => prev.filter((c) => c.id !== id))
  }

  function handleDelete(commitment) {
    setModalVisible(false)
    setPendingDelete(commitment)
  }

  async function handleDone(commitment) {
    if (commitment.status !== 'done') await handleToggle(commitment)
  }

  async function confirmDelete() {
    const commitment = pendingDelete
    setPendingDelete(null)
    if (!commitment) return
    stopAsking(commitment.id)
    setCommitments((prev) => prev.filter((c) => c.id !== commitment.id))
    logDelete(commitment, now)
    try {
      await deleteCommitment(commitment.id)
      stopTaskTimer(commitment.id, 'deleted')
      refreshTaskNudges()
      syncFocusPlan()
    } catch (err) {
      Alert.alert("Couldn't delete", err.message || 'Try again.')
      load()
    }
  }

  function openCreate() {
    setEditing(null)
    setEditSource('manual')
    setModalVisible(true)
  }

  function openEdit(commitment, source = 'manual') {
    moveTime.forget()
    setEditing(commitment)
    setEditSource(source)
    setModalVisible(true)
  }

  function pickTime(commitment) {
    const { source } = moveTime
    moveTime.cancel()
    openEdit(commitment, source)
  }

  function tryExample(message) {
    onboarding.close()
    navigation.navigate('Chat', { draft: message })
  }

  async function handleSave(fields) {
    setModalVisible(false)
    await save(editing, fields, editSource)
  }

  /** Change a task, or create one when `before` is null. Returns whether it was saved. */
  async function save(before, fields, source) {
    try {
      if (before) {
        await updateCommitment(before.id, fields)
        logEdit(before, fields, source)
      } else {
        const created = await createCommitment(fields)
        track('plan_created', { ...planProps(created ?? fields), source: 'manual' })
      }
      await load()
      return true
    } catch (err) {
      Alert.alert("Couldn't save", err.message || 'Try again.')
      return false
    }
  }

  const plan = useMemo(() => planToday(commitments, now, events), [commitments, now, events])
  const sections = useMemo(() => todaySections(plan), [plan])
  const summary = daySummary(plan)
  const focus = pickNowNext(commitments, now)

  const firstName = firstNameOf(user)
  const today = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
  const noteMode = dailyNoteFor(now)

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={color.accent} />
      </View>
    )
  }

  const moveFromRow = (commitment) => moveTime.ask(commitment, 'row')

  function renderRow(item, index, section) {
    const edges = { isFirst: index === 0, isLast: index === section.data.length - 1 }
    if (item.kind === 'now-line') return <NowLine key={item.key} now={now} />
    if (item.kind === 'event') return <TimelineEvent key={item.key} entry={item.entry} {...edges} />
    if (item.kind === 'all-day') return <AllDayEvent key={item.key} event={item.event} {...edges} />
    if (item.kind === 'block') {
      return <TimelineBlock key={item.key} block={item.block} onToggle={handleToggle} onPress={(c) => openEdit(c)} onMove={moveFromRow} {...edges} />
    }
    const { commitment } = item
    return (
      <SwipeRow key={item.key} done={commitment.status === 'done'} onComplete={() => handleToggle(commitment)}>
        <TodoItem commitment={commitment} onToggle={handleToggle} onPress={(c) => openEdit(c)} onMove={moveFromRow} />
      </SwipeRow>
    )
  }

  return (
    <View style={styles.container}>
      <ScreenHeader
        eyebrow={today}
        title={`${greetingFor(now)}${firstName ? `, ${firstName}` : ''}`}
        right={
          <>
            {isFocusGuardSupported() && (
              <IconButton icon="shield-checkmark-outline" label="Distraction guard" tone="plain" size={24} onPress={openFocusGuard} />
            )}
            <IconButton icon="help-circle-outline" label="How it works" tone="plain" size={24} onPress={onboarding.replay} />
            <IconButton icon="settings-outline" label="Settings" tone="plain" size={24} onPress={() => navigation.navigate('Settings')} />
          </>
        }
      />

      <ScrollView
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={color.accent} />}
      >
        <GuardStatusCard now={now} />
        <DailyNoteShortcut mode={noteMode} onPress={() => navigation.navigate('Reflect', { mode: noteMode })} />
        {focus && (
          <NowNextCard
            focus={focus}
            now={now}
            onDone={handleDone}
            onMove={(c) => moveTime.ask(c, 'now_card')}
            onTalk={() => navigation.navigate('Chat')}
          />
        )}
        {summary && <DaySummary summary={summary} />}

        {sections.length === 0 ? (
          <EmptyState
            icon="sparkles-outline"
            title="Nothing planned yet"
            body="Tell Hyperfocus what you'll do today. It'll check in at the time you said."
          />
        ) : (
          sections.map((section) => (
            <View key={section.key} style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeader} accessibilityRole="header">
                  {section.title}
                </Text>
                <Text style={styles.sectionCount}>{section.count}</Text>
              </View>
              {section.data.map((item, index) => renderRow(item, index, section))}
            </View>
          ))
        )}
      </ScrollView>

      <View style={styles.captureWrap}>
        {asking.length > 0 && (
          <View style={styles.askingWrap}>
            <View style={styles.asking}>
              <FollowUpQuestion
                key={asking[0].id}
                commitments={[asking[0]]}
                onAnswered={load}
                onFinished={() => stopAsking(asking[0].id)}
              />
            </View>
          </View>
        )}
        {moveTime.moved && (
          <View style={styles.askingWrap}>
            <MovedBar
              key={moveTime.moved.key}
              message={moveTime.moved.message}
              disabled={moveTime.saving}
              onUndo={moveTime.undo}
              onExpire={moveTime.forget}
            />
          </View>
        )}
        <View style={styles.captureBar}>
          <Pressable
            style={({ pressed }) => [styles.captureInput, pressed && styles.capturePressed]}
            onPress={() => navigation.navigate('Chat')}
            accessibilityRole="button"
            accessibilityLabel="Chat with Hyperfocus"
          >
            <Ionicons name="sparkles" size={20} color={color.accentText} />
            <Text style={styles.capturePlaceholder} numberOfLines={1}>
              Tell me what you'll do
            </Text>
            <View style={styles.captureSend}>
              <Ionicons name="arrow-up" size={18} color={color.onAccent} />
            </View>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.addButton, pressed && styles.capturePressed]}
            onPress={openCreate}
            accessibilityRole="button"
            accessibilityLabel="Add a todo manually"
          >
            <Ionicons name="add" size={26} color={color.textPrimary} />
          </Pressable>
        </View>
      </View>

      <MoveSheet
        commitment={moveTime.moving}
        commitments={commitments}
        events={events}
        now={now}
        onMove={moveTime.move}
        onPickTime={pickTime}
        onCancel={moveTime.cancel}
      />

      <AddEditTodoModal
        visible={modalVisible}
        initial={editing}
        onSave={handleSave}
        onCancel={() => setModalVisible(false)}
        onDelete={handleDelete}
      />

      <ConfirmModal
        visible={!!pendingDelete}
        title="Delete todo?"
        message={pendingDelete?.text}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <OnboardingModal
        visible={onboarding.visible}
        preview={preview}
        onClose={onboarding.close}
        onTryExample={tryExample}
      />
    </View>
  )
}

/** Usage log: a todo or block marked done (or reopened) from Today. */
function logToggle(commitment, newStatus) {
  if (newStatus === 'done' && isTimedBlock(commitment)) {
    track('block_completed', { block_id: commitment.id, source: 'today' })
    return
  }
  track('plan_changed', { commitment_id: commitment.id, source: 'manual', fields: 'status', status: newStatus })
}

/** Usage log: a deleted plan; a block deleted before it ended counts as skipped. */
function logDelete(commitment, now) {
  track('plan_deleted', { ...planProps(commitment), source: 'manual' })
  const end = isTimedBlock(commitment)
    ? Date.parse(commitment.due_at) + commitment.duration_minutes * 60_000
    : null
  if (end && end > now.getTime()) track('block_skipped', { block_id: commitment.id, reason: 'deleted' })
}

/** Usage log: an edit-sheet save, by field name (never values), plus block moves. */
function logEdit(before, fields, source) {
  const changed = changedFields(before, fields)
  if (!changed.length) return
  track('plan_changed', { commitment_id: before.id, source, fields: changed.join(',') })
  if (!isTimedBlock(before) && !isTimedBlock({ ...before, ...fields })) return
  if (changed.includes('due_at')) {
    track('block_moved', { block_id: before.id, minutes: minutesMoved(before, fields), source })
  }
  const other = changed.filter((f) => f !== 'due_at')
  if (other.length) track('block_edited', { block_id: before.id, fields: other.join(','), source })
}

/**
 * "2 of 5 done" for today's timeline, with an orange bar, and how long the
 * guarded blocks marked done ran for ("1 hr 30 min focused") when any did.
 */
function DaySummary({ summary }) {
  const styles = useStyles()
  const { done, total, focusedMinutes } = summary
  const fraction = total > 0 ? done / total : 0
  return (
    <View style={styles.summary} accessible accessibilityLabel={`${done} of ${total} done today`}>
      <View style={styles.summaryRow}>
        <Text style={styles.summaryText}>
          {done} of {total} done
        </Text>
        {focusedMinutes > 0 && <Text style={styles.summaryFocus}>{formatDuration(focusedMinutes)} focused</Text>}
      </View>
      <View style={styles.summaryTrack}>
        <View style={[styles.summaryFill, { width: `${Math.round(fraction * 100)}%` }]} />
      </View>
    </View>
  )
}

/**
 * A quiet link under the greeting that opens the morning brief (before mid
 * afternoon) or the evening reflection (after) on the Reflect tab.
 */
function DailyNoteShortcut({ mode, onPress }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { icon, label } = DAILY_NOTE_SHORTCUT[mode]
  return (
    <Pressable
      style={({ pressed }) => [styles.shortcut, pressed && styles.shortcutPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Ionicons name={icon} size={17} color={color.textSecondary} />
      <Text style={styles.shortcutLabel}>{label}</Text>
      <Ionicons name="chevron-forward" size={15} color={color.textMuted} />
    </Pressable>
  )
}

const CAPTURE_HEIGHT = 56

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, backgroundColor: color.background, alignItems: 'center', justifyContent: 'center' },
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    minHeight: 44,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    marginLeft: -spacing.md,
    borderRadius: radius.pill,
  },
  shortcutPressed: { backgroundColor: color.surfaceMuted },
  shortcutLabel: { ...type.callout, color: color.textSecondary, ...weight('600') },
  summary: {
    marginTop: spacing.xxl,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.card,
  },
  summaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  summaryText: { ...type.rowTitle, color: color.textPrimary, ...weight('700') },
  summaryFocus: { ...type.label, color: color.accentText, ...weight('700') },
  summaryTrack: {
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
    marginTop: spacing.md,
    overflow: 'hidden',
  },
  summaryFill: { height: '100%', borderRadius: radius.pill, backgroundColor: color.accent },
  askingWrap: {
    width: '100%',
    maxWidth: contentMaxWidth,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    pointerEvents: 'box-none',
  },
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
  section: {
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
    borderRadius: radius.xxl,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.section,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  sectionHeader: { ...type.headline, color: color.textPrimary },
  sectionCount: { ...type.label, color: color.textMuted },
  listContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: CAPTURE_HEIGHT + spacing.xxxl * 2,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  // box-none: taps between the pills fall through to the list underneath.
  captureWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.md,
    alignItems: 'center',
    pointerEvents: 'box-none',
  },
  captureBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    width: '100%',
    maxWidth: contentMaxWidth,
    pointerEvents: 'box-none',
  },
  captureInput: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    height: CAPTURE_HEIGHT,
    paddingLeft: spacing.lg + 2,
    paddingRight: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.raised,
  },
  captureSend: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capturePressed: { backgroundColor: color.surfaceMuted },
  capturePlaceholder: { ...type.body, color: color.textSecondary, flex: 1 },
  addButton: {
    width: CAPTURE_HEIGHT,
    height: CAPTURE_HEIGHT,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.raised,
  },
}))
