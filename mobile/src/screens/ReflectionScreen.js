import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { Ionicons } from '@react-native-vector-icons/ionicons'
import { getEveningReflection, listCommitments, updateCommitment } from '../api'
import DailyNote, { statsFor } from '../components/DailyNote'
import ConfirmModal from '../components/ConfirmModal'
import { onTaskNudgesChanged, refreshTaskNudges, stopTaskTimer } from '../lib/taskNudges'
import { syncFocusPlan } from '../lib/focusGuard'
import { stillOpen } from '../lib/today'
import { localDay } from '../lib/dayTasks'
import { tomorrowFor } from '../lib/when'
import { contentMaxWidth, font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'

// The open-items list shows at most this many; the rest are on Today.
export const OPEN_ITEMS_LIMIT = 5

/**
 * ReflectionScreen — the evening reflection, generated + cached
 * server-side per calendar day. Same shape as BriefingScreen; content
 * authoring lives in backend/app/services/reflection_service.py's prompt.
 *
 * Shown under the Reflect tab's header when its evening segment is picked
 * (ADR-0033), so it has no header of its own.
 *
 * Under the note, "Still open" lists what's open from today and earlier
 * days (Stitch "journal" design), each with two calm choices: Move to
 * tomorrow (same clock time, or 9 AM if it had none; a day task gets no time) or Let it go, which
 * marks it abandoned after a confirm — a choice, never a failure
 * (PRD §5 principle 3). Recurring items are listed without those two
 * choices: they roll forward on their own.
 *
 * The "still open" tile is the length of that list, so it always agrees with
 * it and goes down as items are finished, moved or let go (ADR-0052). The
 * number saved with the note is used only when the list can't load.
 *
 * The screen reloads on focus and when a task changes outside it. A reload
 * that fails leaves the note and list already shown in place, and an answer
 * older than what is shown is dropped. One that overlaps a change made here is
 * dropped too, and asked for again once the change is saved or refused.
 */
export default function ReflectionScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const [reflection, setReflection] = useState(null)
  const [openItems, setOpenItems] = useState(null) // null until the list has loaded
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [lettingGo, setLettingGo] = useState(null) // commitment awaiting the confirm
  const noteOrder = useRef(newOrder())
  const listOrder = useRef(newOrder())

  const loadOpenItems = useCallback(async () => {
    const request = startRequest(listOrder.current)
    try {
      const commitments = await listCommitments()
      if (isNewer(listOrder.current, request)) setOpenItems(stillOpen(commitments, new Date()))
    } catch {
      // Best-effort: the reflection still shows; pull-to-refresh retries.
    } finally {
      listOrder.current.pending -= 1
    }
  }, [])

  const load = useCallback(
    async (forceRegenerate = false) => {
      const request = startRequest(noteOrder.current)
      try {
        const data = await getEveningReflection({ forceRegenerate })
        if (isNewer(noteOrder.current, request)) {
          setReflection(data)
          setError(null)
        }
      } catch (err) {
        const nothingShown = noteOrder.current.shown === 0
        if (forceRegenerate || nothingShown) setError(err.message || 'Could not load your reflection.')
      } finally {
        noteOrder.current.pending -= 1
        setLoading(false)
      }
      loadOpenItems()
    },
    [loadOpenItems],
  )

  useFocusEffect(
    useCallback(() => {
      load()
      // A task finished from its notification while this is on screen.
      return onTaskNudgesChanged(() => load())
    }, [load]),
  )

  async function handleRefresh() {
    setRefreshing(true)
    await load(true)
    setRefreshing(false)
  }

  async function change(commitment, fields) {
    const letGo = fields.status === 'abandoned'
    listOrder.current.saving += 1
    if (letGo) noteOrder.current.saving += 1
    setOpenItems((prev) => prev.filter((c) => c.id !== commitment.id))
    if (letGo) countLetGo(1)
    try {
      await updateCommitment(commitment.id, fields)
      if (letGo) stopTaskTimer(commitment.id, 'dropped')
      refreshTaskNudges()
      syncFocusPlan()
    } catch {
      setOpenItems((prev) => (prev.some((c) => c.id === commitment.id) ? prev : [commitment, ...prev]))
      if (letGo) countLetGo(-1)
      listOrder.current.dropped = true
    } finally {
      if (finishSaving(listOrder.current)) loadOpenItems()
      if (letGo && finishSaving(noteOrder.current)) load()
    }
  }

  function countLetGo(by) {
    setReflection((prev) => prev && { ...prev, abandoned_count: (prev.abandoned_count ?? 0) + by })
  }

  function moveToTomorrow(commitment) {
    const tomorrow = tomorrowFor(commitment, new Date())
    // A follow-up moves to the day, not to 9 AM, so it still won't buzz (ADR-0049).
    change(commitment, commitment.due_on ? { due_on: localDay(tomorrow) } : { due_at: tomorrow.toISOString() })
  }

  function confirmLetGo() {
    const commitment = lettingGo
    setLettingGo(null)
    if (commitment) change(commitment, { status: 'abandoned' })
  }

  const counts = openItems ? { ...reflection, open_count: openItems.length } : reflection

  return (
    <View style={styles.container}>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={color.accent} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={color.accent} />}
        >
          {error && <Text style={styles.error}>{error}</Text>}
          {reflection && (
            <DailyNote
              icon="moon-outline"
              label="Evening note"
              content={reflection.content}
              stats={statsFor(counts, [['done_count', 'done'], ['open_count', 'still open'], ['abandoned_count', 'let go']])}
              actionLabel="Renegotiate in chat"
              onAction={() => navigation.navigate('Chat')}
            >
              {openItems?.length > 0 && (
                <OpenItems items={openItems} onMove={moveToTomorrow} onLetGo={setLettingGo} />
              )}
            </DailyNote>
          )}
        </ScrollView>
      )}

      <ConfirmModal
        visible={!!lettingGo}
        title="Let it go?"
        message={lettingGo ? `“${lettingGo.text}” comes off your list. That's a fine choice to make.` : null}
        confirmLabel="Let it go"
        onConfirm={confirmLetGo}
        onCancel={() => setLettingGo(null)}
      />
    </View>
  )
}

/**
 * Track one kind of request, so its answers never undo something newer.
 *
 * Returns: { started, shown } — the last request started and the one shown;
 *   { pending, saving } — requests and user changes on their way; and
 *   `dropped`, whether an answer was dropped because a change was saving.
 */
function newOrder() {
  return { started: 0, shown: 0, pending: 0, saving: 0, dropped: false }
}

/**
 * Number a request that is about to be sent.
 *
 * Args: order — from newOrder.
 * Returns: the request's number, for isNewer.
 */
function startRequest(order) {
  order.pending += 1
  order.started += 1
  return order.started
}

/**
 * Take a request's answer unless something newer is already shown, or a
 * change it may not include is still saving.
 *
 * Args:
 *   order: from newOrder.
 *   request: the answered request's number.
 * Returns: true when the answer should be shown; it is then recorded as shown.
 */
function isNewer(order, request) {
  if (order.saving > 0) {
    order.dropped = true
    return false
  }
  if (request < order.shown) return false
  order.shown = request
  return true
}

/**
 * Record that a user's change was saved or refused. After the last one, the
 * answers still on their way are dropped: they may not include it.
 *
 * Args: order — from newOrder.
 * Returns: true when an answer was dropped, so it must be asked for again.
 */
function finishSaving(order) {
  order.saving -= 1
  if (order.saving > 0) return false
  const reload = order.dropped || order.pending > 0
  order.dropped = false
  order.started += 1
  order.shown = order.started
  return reload
}

/**
 * Whether a commitment repeats (it rolls forward on its own).
 *
 * Args: commitment — a commitment from the API.
 * Returns: true for daily/weekly items.
 */
function isRecurring(commitment) {
  return !!commitment.recurrence && commitment.recurrence !== 'none'
}

/**
 * "Still open": up to OPEN_ITEMS_LIMIT open items, each with Move to
 * tomorrow and Let it go — except recurring ones, which roll forward on
 * their own and so get neither (letting one go would end the series).
 */
function OpenItems({ items, onMove, onLetGo }) {
  const styles = useStyles()
  const { color } = useTheme()
  const shown = items.slice(0, OPEN_ITEMS_LIMIT)
  const more = items.length - shown.length
  return (
    <View style={styles.open}>
      <View style={styles.openHeader}>
        <Text style={styles.openTitle} accessibilityRole="header">
          Still open
        </Text>
        <Text style={styles.openCount}>{items.length}</Text>
      </View>
      {shown.map((c) => (
        <View key={c.id} style={styles.item}>
          <Text style={styles.itemText} numberOfLines={2}>
            {c.text}
          </Text>
          {isRecurring(c) ? null : (
            <View style={styles.itemActions}>
              <Pressable
                onPress={() => onMove(c)}
                accessibilityRole="button"
                accessibilityLabel={`Move ${c.text} to tomorrow`}
                style={({ pressed }) => [styles.move, pressed && styles.movePressed]}
              >
                <Ionicons name="calendar-outline" size={15} color={color.textPrimary} />
                <Text style={styles.moveText}>Move to tomorrow</Text>
              </Pressable>
              <Pressable
                onPress={() => onLetGo(c)}
                accessibilityRole="button"
                accessibilityLabel={`Let ${c.text} go`}
                style={({ pressed }) => [styles.letGo, pressed && styles.movePressed]}
              >
                <Text style={styles.letGoText}>Let it go</Text>
              </Pressable>
            </View>
          )}
        </View>
      ))}
      {more > 0 && <Text style={styles.more}>{more} more on Today</Text>}
    </View>
  )
}

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxxl,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  error: { color: color.danger, fontSize: font.md, padding: spacing.md, ...weight() },
  open: { marginTop: spacing.xxl },
  openHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: spacing.md, paddingHorizontal: spacing.xs },
  openTitle: { ...type.headline, color: color.textPrimary },
  openCount: { ...type.label, color: color.textMuted },
  item: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: color.surface,
    marginBottom: spacing.md,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.card,
  },
  itemText: { ...type.rowTitle, color: color.textPrimary },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: color.border,
  },
  move: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceMuted,
  },
  movePressed: { backgroundColor: color.surfacePressed },
  moveText: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  letGo: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill },
  letGoText: { color: color.textSecondary, fontSize: font.sm, ...weight('600') },
  more: { ...type.footnote, color: color.textMuted, textAlign: 'center' },
}))
