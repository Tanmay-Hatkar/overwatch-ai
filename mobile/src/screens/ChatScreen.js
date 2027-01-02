import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { deleteCommitment, getChatHistory, lockDayPlan, sendChatMessage, updateCommitment } from '../api'
import { contentMaxWidth, font, makeStyles, radius, spacing, type, useTheme, weight } from '../theme'
import ScreenHeader from '../components/ScreenHeader'
import EmptyState from '../components/EmptyState'
import ProgressRing from '../components/ProgressRing'
import PlanCard from '../components/PlanCard'
import AlarmNotice from '../components/AlarmNotice'
import FollowUpQuestion from '../components/FollowUpQuestion'
import { setAlarms } from '../lib/alarms'
import { reopenChanges } from '../lib/dayTasks'
import { FEATURES } from '../lib/features'
import { changedTasks, commitmentDetail, mergeReceipts, receiptFor } from '../lib/chatReceipts'
import { pendingPlanTurn, planUsage } from '../lib/dayPlan'
import { syncFocusPlan } from '../lib/focusGuard'
import { track } from '../lib/usageLog'
import { refreshTaskNudges, reopenTask, stopTaskTimer } from '../lib/taskNudges'
import QuickPlanChips from '../components/QuickPlanChips'
import { planProps } from '../lib/usageEvents'
import { speak, speakableText, stopSpeaking } from '../lib/speech'
import { readAutoRead, writeAutoRead, AUTO_READ_DEFAULT } from '../lib/voicePrefs'
import { useKeyboardUp } from '../lib/useKeyboardUp'
import { useVoiceInput } from '../lib/useVoiceInput'
import IconButton from '../components/IconButton'
import { Ionicons } from '@react-native-vector-icons/ionicons'

const MAX_HISTORY_TURNS = 20
const HISTORY_FOR_PROMPT = 10
// Coming back to Chat reloads history (server-written turns such
// as stale check-ins), unless it was loaded this recently.
const FOCUS_RELOAD_MIN_MS = 2000
// Starters under an empty composer; tapping one only types it in.
export const SUGGESTIONS = ['Plan my day', 'Log progress', "What's next?"]
// Shown over the composer when voice input can't go ahead.
export const VOICE_NOTICES = {
  'not-allowed': 'Microphone is off for Hyperfocus. Type instead, or allow it in Settings.',
  'no-speech': "Didn't catch that. Tap the mic and try again.",
  failed: "Voice input didn't work. You can type instead.",
}
// The user turn shown when the plan card's button locks a plan in; the
// server records the same words (ChatService.LOCK_IN_MESSAGE).
export const LOCK_IN_MESSAGE = 'Lock it in'

/**
 * ChatScreen — the primary AI capture surface. Natural language (typed or
 * spoken) is the only channel that reliably fills
 * due_at/recurrence/reminder_phrase correctly — the structured form on
 * TodayScreen only fills what's explicitly typed into fields.
 *
 * Ports frontend/src/components/ChatBar.jsx's logic: server-backed history
 * (cross-device) with instant local state for optimistic UI, and structured
 * clarify — a clarify reply with clarify_options (confirm_recurring /
 * confirm_target, a yes/no or pick-one-of-a-few question) renders as
 * tap-only chips instead of forcing the user to type a free-text answer.
 *
 * Chat is a tab (ADR-0033), so it stays mounted between visits; it reloads
 * the history each time the tab comes back into focus, as the pushed
 * screen it replaced did on every open, keeping this session's receipts
 * on the replies they belong to.
 *
 * Laid out after the Stitch "receipts" design (ADR-0033): near-black user
 * bubbles, assistant replies with a small sparkle, and under a reply a
 * slim receipt of what it changed (lib/chatReceipts.js), with Undo where
 * that can be done exactly. Suggestion chips over an empty composer type a
 * starter in; nothing is sent until the user taps send.
 *
 * Voice (ADR-0039) uses the phone's own speech services (Android's
 * recognizer may send audio to Google; nothing goes to the Hyperfocus
 * backend): the composer's mic listens to one
 * utterance, shows it in the input as it's heard, and sends it when the
 * user stops talking (or taps the mic again). A reply to a spoken message
 * is read aloud while the header's speaker toggle is on (saved on this
 * device), then the mic listens again, so a day can be planned by talking
 * back and forth. Any reply can be read aloud from its speaker button.
 * Reading stops when the user taps the mic, sends a message or leaves the
 * tab.
 *
 * Day planner (ADR-0040): a plan_day reply shows its plan as a PlanCard
 * with one "Lock it in" button. The latest plan not yet locked in is sent
 * back with every message as pending_plan, so "move gym to the evening"
 * re-proposes and "lock it in" (said or tapped) saves it; the lock-in's
 * receipt can undo the whole plan.
 *
 * Follow-ups (ADR-0049): when the server has something to ask about one just
 * added or finished, the reply ends with the question and its answers show
 * as buttons (FollowUpQuestion) until one is picked or the user moves on.
 *
 * Alarms (ADR-0050): one a reply saved is set on the phone at once, and the
 * reply says so if this phone would keep it from ringing properly.
 */
export default function ChatScreen({ navigation, route }) {
  const styles = useStyles()
  const { color } = useTheme()
  const insets = useSafeAreaInsets()
  const keyboardUp = useKeyboardUp()
  const [history, setHistory] = useState([])
  // Another screen can open chat with a line already typed
  // (ADR-0032); it's only a draft, so nothing is sent until the user taps send.
  // The tab stays mounted, so a draft arriving later replaces the input too;
  // the param is cleared once applied so the same draft can be sent again.
  const draft = route?.params?.draft
  const [input, setInput] = useState(draft ?? '')
  useEffect(() => {
    if (!draft) return
    setInput(draft)
    navigation?.setParams?.({ draft: undefined })
  }, [draft, navigation])
  const [busy, setBusy] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const listRef = useRef(null)

  const busyRef = useRef(false)
  const lastLoadRef = useRef(0)

  // Voice (ADR-0039). autoRead: read replies to spoken messages aloud.
  const [autoRead, setAutoRead] = useState(AUTO_READ_DEFAULT)
  const autoReadRef = useRef(AUTO_READ_DEFAULT)
  const [speakingId, setSpeakingId] = useState(null)
  const [voiceNotice, setVoiceNotice] = useState(null)
  const focusedRef = useRef(true)
  // Bumped on every read and stop, so a cut-short reading's late callbacks
  // can't clear or re-arm anything.
  const utteranceRef = useRef(0)

  const voice = useVoiceInput({
    onPartial: (text) => setInput(text),
    onFinal: (text) => {
      setInput(text) // kept in the input if it can't be sent right now
      sendMessage(text, 'voice')
    },
    onError: (code) => setVoiceNotice(VOICE_NOTICES[code] ?? VOICE_NOTICES.failed),
  })
  const voiceRef = useRef(voice)
  voiceRef.current = voice

  useEffect(() => {
    let cancelled = false
    readAutoRead().then((on) => {
      if (cancelled) return
      autoReadRef.current = on
      setAutoRead(on)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const stopReading = useCallback(() => {
    utteranceRef.current += 1
    stopSpeaking()
    setSpeakingId(null)
  }, [])

  // Leaving Chat stops reading and listening; Chat stays mounted (ADR-0033).
  useEffect(() => {
    const offBlur = navigation?.addListener?.('blur', () => {
      focusedRef.current = false
      stopReading()
      voiceRef.current.abort()
    })
    const offFocus = navigation?.addListener?.('focus', () => {
      focusedRef.current = true
    })
    return () => {
      offBlur?.()
      offFocus?.()
      stopSpeaking()
    }
  }, [navigation, stopReading])

  const loadHistory = useCallback(() => {
    let cancelled = false
    lastLoadRef.current = Date.now()
    getChatHistory()
      .then((turns) => {
        if (!cancelled && Array.isArray(turns)) {
          const loaded = turns.slice(-MAX_HISTORY_TURNS).map((t) => ({ ...t, id: makeId() }))
          setHistory((prev) => mergeReceipts(loaded, prev))
        }
      })
      .catch(() => {
        // Offline / not signed in yet — start with empty history rather
        // than blocking the screen; the user can still send a message.
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancel = loadHistory()
    const unsubscribe = navigation?.addListener?.('focus', () => {
      if (busyRef.current || Date.now() - lastLoadRef.current < FOCUS_RELOAD_MIN_MS) return
      cancel()
      cancel = loadHistory()
    })
    return () => {
      cancel()
      unsubscribe?.()
    }
  }, [navigation, loadHistory])

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }))
  }, [])

  useEffect(() => {
    if (history.length > 0) scrollToEnd()
  }, [history.length, scrollToEnd])

  /**
   * Read a reply aloud (only its words; receipts and chips aren't text).
   * With listenAfter, the mic opens again once it has been read in full,
   * so a spoken conversation carries on without a tap.
   */
  function readAloud(turn, listenAfter = false) {
    stopReading()
    const text = speakableText(turn.content)
    const token = utteranceRef.current
    const current = () => utteranceRef.current === token
    const started = speak(text, {
      onDone: () => {
        if (!current()) return
        setSpeakingId(null)
        if (listenAfter && focusedRef.current && autoReadRef.current && !busyRef.current) voiceRef.current.start()
      },
      onStopped: () => {
        if (current()) setSpeakingId(null)
      },
    })
    if (started) setSpeakingId(turn.id)
  }

  function toggleReadAloud(turn) {
    if (speakingId === turn.id) stopReading()
    else readAloud(turn)
  }

  function onMicPress() {
    setVoiceNotice(null)
    stopReading()
    if (voice.listening) voice.stop()
    else voice.start()
  }

  function toggleAutoRead() {
    const next = !autoRead
    autoReadRef.current = next
    setAutoRead(next)
    writeAutoRead(next)
    if (!next) stopReading()
  }

  /**
   * Send a message. via says how it was written ('typed', 'voice' or
   * 'chip'), for the usage log and for whether the reply is read aloud.
   */
  async function sendMessage(text, via = 'typed') {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    stopReading()
    setVoiceNotice(null)
    if (via !== 'voice') voice.abort()
    const readReply = via === 'voice' && autoReadRef.current
    const logProps = { via, read_aloud: readReply }

    const userTurn = { id: makeId(), role: 'user', content: trimmed }
    const planTurn = pendingPlanTurn(history)
    const nextHistory = [...history, userTurn].slice(-MAX_HISTORY_TURNS)
    setHistory(nextHistory)
    setInput('')
    setBusy(true)
    busyRef.current = true
    const sentAt = Date.now()

    try {
      const promptHistory = nextHistory
        .slice(-HISTORY_FOR_PROMPT - 1, -1)
        .map(({ role, content }) => ({ role, content }))
      const result = await sendChatMessage(trimmed, promptHistory, undefined, planTurn?.plan)
      logChatResult(trimmed.length, Date.now() - sentAt, result, logProps, !!planTurn)
      stopClosedTimers(result)
      const alarms = result.alarms ?? []
      const alarmsSet = alarms.length > 0 && (await setAlarms(alarms))
      if (changesPlan(result)) refreshTaskNudges()
      const receipt = receiptFor(result) ?? undefined
      if (changedTasks(receipt)) syncFocusPlan()

      const assistantTurn = {
        id: makeId(),
        role: 'assistant',
        content: result.reply,
        clarifyKind: result.intent === 'clarify' ? result.clarify_kind : undefined,
        clarifyOptions: result.intent === 'clarify' ? result.clarify_options : undefined,
        receipt,
        followUps: result.follow_ups?.length ? result.follow_ups : undefined,
        alarm: alarms.length ? { isSet: alarmsSet } : undefined,
        plan: result.intent === 'plan_day' && result.plan?.length ? result.plan : undefined,
      }
      const lockedTurnId = result.intent === 'confirm_plan' && result.locked_in ? planTurn?.id : null
      setHistory((prev) =>
        [...markPlan(prev, lockedTurnId, 'locked'), assistantTurn].slice(-MAX_HISTORY_TURNS),
      )
      if (readReply) readAloud(assistantTurn, true)
    } catch (err) {
      track('chat_message_sent', { length: trimmed.length, reply_ms: Date.now() - sentAt, ok: false, ...logProps })
      const message = err.message?.includes('503')
        ? "I'm having trouble thinking right now. Try again in a moment."
        : err.message || 'Something went wrong.'
      const errorTurn = { id: makeId(), role: 'assistant', content: message, error: true }
      setHistory((prev) => [...prev, errorTurn].slice(-MAX_HISTORY_TURNS))
      if (readReply) readAloud(errorTurn)
    } finally {
      setBusy(false)
      busyRef.current = false
    }
  }

  /**
   * The plan card's "Lock it in": save the plan's task blocks, then show
   * the exchange as if it had been said, with a receipt that can undo it.
   * A failure leaves the plan pending and says so on the card.
   */
  async function lockPlan(turn) {
    if (busyRef.current) return
    setBusy(true)
    busyRef.current = true
    setHistory((prev) => markPlan(prev, turn.id, 'busy'))
    try {
      const result = await lockDayPlan(turn.plan)
      logPlanLocked(result, 'button')
      refreshTaskNudges()
      const receipt = receiptFor({ intent: 'confirm_plan', locked_in: result }) ?? undefined
      if (changedTasks(receipt)) syncFocusPlan()
      const exchange = [
        { id: makeId(), role: 'user', content: LOCK_IN_MESSAGE },
        {
          id: makeId(),
          role: 'assistant',
          content: result.reply,
          receipt,
        },
      ]
      setHistory((prev) => [...markPlan(prev, turn.id, 'locked'), ...exchange].slice(-MAX_HISTORY_TURNS))
    } catch {
      setHistory((prev) => markPlan(prev, turn.id, 'failed'))
    } finally {
      setBusy(false)
      busyRef.current = false
    }
  }

  const canSend = !busy && !!input.trim()
  const listening = voice.listening
  const latestPlanTurnId = [...history].reverse().find((t) => t.plan?.length)?.id
  const lastTurn = history[history.length - 1]
  const clarifying = !!lastTurn?.clarifyOptions?.length
  const showSuggestions = !loadingHistory && !busy && !input && !clarifying

  /** An answer moved a follow-up this turn added: its receipt shows the new day. */
  function followUpMoved(turnId, saved) {
    replanTask()
    const moved = (t) => t.id === turnId && t.receipt?.undo?.id === saved?.id && !!(saved?.due_on || saved?.due_at)
    setHistory((prev) =>
      prev.map((t) => (moved(t) ? { ...t, receipt: { ...t.receipt, detail: commitmentDetail(saved) } } : t)),
    )
  }

  /** Stop asking about a turn's follow-ups: answered, or undone. */
  function clearFollowUps(turnId) {
    setHistory((prev) => prev.map((t) => (t.id === turnId ? { ...t, followUps: undefined } : t)))
  }

  /**
   * Take back what a receipt recorded, then mark the receipt undone. A
   * failed undo leaves the receipt as it was and says so on the receipt.
   */
  async function undoReceipt(turnId, receipt) {
    const mark = (state) =>
      setHistory((prev) => prev.map((t) => (t.id === turnId ? { ...t, receipt: { ...t.receipt, undoState: state } } : t)))
    mark('busy')
    try {
      await undoChanges(receipt.undo)
      refreshTaskNudges()
      mark('done')
      clearFollowUps(turnId)
    } catch {
      mark('failed')
    }
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      <ScreenHeader
        title="Chat"
        right={
          <>
            {voice.available && (
              <IconButton
                icon={autoRead ? 'volume-high-outline' : 'volume-mute-outline'}
                label={autoRead ? 'Read replies aloud: on' : 'Read replies aloud: off'}
                tone="plain"
                onPress={toggleAutoRead}
              />
            )}
            <IconButton icon="close" label="Back" tone="plain" size={24} onPress={() => navigation.goBack()} />
          </>
        }
      />

      {loadingHistory ? (
        <View style={styles.center}>
          <ActivityIndicator color={color.accent} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={history}
          keyExtractor={(turn) => turn.id}
          renderItem={({ item, index }) => (
            <ChatBubble
              turn={item}
              isLatest={index === history.length - 1}
              onChipTap={(option) => sendMessage(option, 'chip')}
              onUndo={(receipt) => undoReceipt(item.id, receipt)}
              speaking={speakingId === item.id}
              onReadAloud={() => toggleReadAloud(item)}
              disabled={busy}
              planIsLatest={item.id === latestPlanTurnId}
              onLockPlan={() => lockPlan(item)}
              onFollowUpAnswered={(saved) => followUpMoved(item.id, saved)}
              onFollowUpsDone={() => clearFollowUps(item.id)}
            />
          )}
          contentContainerStyle={styles.listContent}
          onContentSizeChange={scrollToEnd}
          ListEmptyComponent={
            <EmptyState
              icon="chatbubbles-outline"
              title="Tell Hyperfocus what you said you'd do"
              body={'"call mom tomorrow at 3pm", "gym 4 times a week"…'}
            />
          }
          ListFooterComponent={
            busy ? (
              <View style={styles.typingRow}>
                <ActivityIndicator size="small" color={color.textMuted} />
                <Text style={styles.typingText}>thinking…</Text>
              </View>
            ) : null
          }
        />
      )}

      <View style={[styles.composerBar, { paddingBottom: (keyboardUp ? 0 : insets.bottom) + spacing.md }]}>
        {showSuggestions && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.suggestionsScroll}
            contentContainerStyle={styles.suggestions}
          >
            {SUGGESTIONS.map((text) => (
              <Pressable
                key={text}
                onPress={() => setInput(text)}
                accessibilityRole="button"
                accessibilityLabel={`Type: ${text}`}
                style={({ pressed }) => [styles.suggestion, pressed && styles.suggestionPressed]}
              >
                <Text style={styles.suggestionText}>{text}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {!!voiceNotice && (
          <Text style={styles.voiceNotice} accessibilityLiveRegion="polite">
            {voiceNotice}
          </Text>
        )}
        <View style={styles.composer}>
          <TextInput
            value={input}
            onChangeText={(text) => {
              setVoiceNotice(null)
              setInput(text)
            }}
            placeholder={listening ? 'Listening…' : 'Talk to Hyperfocus…'}
            placeholderTextColor={color.textMuted}
            style={styles.input}
            editable={!busy}
            multiline
            // Web textareas default to two rows; Android sizes to content.
            numberOfLines={Platform.OS === 'web' ? 1 : undefined}
            onSubmitEditing={() => sendMessage(input)}
            blurOnSubmit={false}
          />
          {voice.available && (
            <Pressable
              testID="chat-mic-button"
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={listening ? 'Stop listening and send' : 'Speak a message'}
              accessibilityState={{ disabled: busy, selected: listening }}
              onPress={onMicPress}
              disabled={busy}
              style={({ pressed }) => [
                styles.micButton,
                listening && styles.micButtonListening,
                pressed && (listening ? styles.sendPressed : styles.micPressed),
              ]}
            >
              <Ionicons
                name={listening ? 'stop' : 'mic-outline'}
                size={listening ? 18 : 22}
                color={listening ? color.onAccent : busy ? color.textMuted : color.textSecondary}
              />
            </Pressable>
          )}
          <Pressable
            testID="chat-send-button"
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Send"
            onPress={() => sendMessage(input)}
            disabled={!canSend}
            style={({ pressed }) => [
              styles.sendButton,
              !canSend && styles.sendButtonDisabled,
              pressed && styles.sendPressed,
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={color.textSecondary} />
            ) : (
              <Ionicons name="arrow-up" size={22} color={canSend ? color.onAccent : color.textMuted} />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

let idCounter = 0

function makeId() {
  idCounter += 1
  return `t${Date.now()}-${idCounter}`
}

/** History with one turn's plan lock-in state set (no-op for a null id). */
function markPlan(history, turnId, planState) {
  if (!turnId) return history
  return history.map((t) => (t.id === turnId ? { ...t, planState } : t))
}

/**
 * Take back what a receipt's Undo names: one todo chat added ({ id }), a
 * locked-in day plan ({ ids, unschedule }): its new blocks are deleted and
 * the existing todos it gave a time to are put back to no time, or todos
 * chat closed ({ reopen }, ADR-0043): each is set open again at its old time or day.
 * The distraction guard then gets the new plan, also when a later step fails.
 */
async function undoChanges(undo) {
  let changed = false
  const step = async (request) => {
    const applied = await undoStep(request)
    changed = changed || applied
    return applied
  }
  try {
    await undoAll(undo, step)
  } finally {
    if (changed) syncFocusPlan()
  }
}

async function undoAll(undo, step) {
  const deletes = undo.id ? [undo.id] : undo.ids ?? []
  for (const id of deletes) {
    if (await step(() => deleteCommitment(id))) {
      track('plan_deleted', { commitment_id: id, source: 'chat_undo' })
    }
    await stopTaskTimer(id, 'deleted') // an alarm goes quiet even if the next list can't be fetched
  }
  for (const id of undo.unschedule ?? []) {
    if (await step(() => updateCommitment(id, { due_at: null }))) {
      track('plan_changed', { commitment_id: id, source: 'chat_undo', timed: false })
    }
  }
  for (const { id, ...before } of undo.reopen ?? []) {
    if (await step(() => updateCommitment(id, reopenChanges(before)))) {
      await reopenTask(id)
      track('plan_changed', { commitment_id: id, source: 'chat_undo', fields: 'status', status: 'open' })
    }
  }
}

async function undoStep(request) {
  try {
    await request()
    return true
  } catch (err) {
    if (err.status !== 404) throw err
    return false
  }
}

/**
 * Renders one turn. When the latest assistant turn is a 'clarify' with
 * clarify_options (confirm_recurring / confirm_target), shows tap-only
 * chips instead of leaving the user to type a free-text answer. Tapping a
 * chip sends its exact label as the next message via onChipTap — same
 * pipeline as typing it, no new endpoint. 'time'/'open' clarify_kinds have
 * no fixed options and fall back to the plain bubble, same as today.
 *
 * An assistant reply has a small speaker button that reads it aloud (or
 * stops it while it's being read).
 */
function ChatBubble({ turn, isLatest, onChipTap, onUndo, speaking, onReadAloud, disabled, planIsLatest, onLockPlan, onFollowUpAnswered, onFollowUpsDone }) {
  const styles = useStyles()
  const { color } = useTheme()
  const isUser = turn.role === 'user'
  const showChips = isLatest && !isUser && turn.clarifyOptions && turn.clarifyOptions.length > 0

  return (
    <View style={[styles.bubbleRow, isUser ? styles.bubbleRowUser : styles.bubbleRowAssistant]}>
      <View
        style={[
          styles.bubble,
          isUser ? styles.bubbleUser : turn.error ? styles.bubbleError : styles.bubbleAssistant,
        ]}
      >
        {!isUser && !turn.error && (
          <View style={styles.spark}>
            <Ionicons name="sparkles" size={13} color={color.accentText} />
          </View>
        )}
        <Text style={[styles.bubbleText, isUser && styles.bubbleTextUser]}>{turn.content}</Text>
        {!isUser && (
          <Pressable
            testID={`read-aloud-${turn.id}`}
            onPress={onReadAloud}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={speaking ? 'Stop reading aloud' : 'Read aloud'}
            style={({ pressed }) => [styles.readAloud, pressed && styles.readAloudPressed]}
          >
            <Ionicons
              name={speaking ? 'stop-circle-outline' : 'volume-medium-outline'}
              size={18}
              color={speaking ? color.accentText : color.textMuted}
            />
          </Pressable>
        )}
      </View>
      {!!turn.plan?.length && (
        <PlanCard
          plan={turn.plan}
          state={turn.planState}
          pending={planIsLatest}
          canLock={planIsLatest && !disabled}
          onLock={onLockPlan}
        />
      )}
      {!!turn.receipt && <Receipt receipt={turn.receipt} onUndo={() => onUndo(turn.receipt)} />}
      {FEATURES.alarms && !!turn.alarm && turn.receipt?.undoState !== 'done' && <AlarmNotice isSet={turn.alarm.isSet} />}
      {isLatest && !!turn.followUps && (
        <FollowUpQuestion
          commitments={turn.followUps}
          textAbove
          disabled={disabled}
          onAnswered={onFollowUpAnswered}
          onFinished={onFollowUpsDone}
        />
      )}
      {!!turn.receipt?.quickPlan && turn.receipt.undoState !== 'done' && (
        <QuickPlanChips plan={turn.receipt.quickPlan} onChanged={replanTask} />
      )}
      {showChips && (
        <View style={styles.chipRow}>
          {turn.clarifyOptions.map((option) => (
            <Pressable
              key={option}
              testID={`clarify-chip-${option}`}
              disabled={disabled}
              onPress={() => onChipTap(option)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.clarifyChip,
                disabled && styles.clarifyChipDisabled,
                pressed && styles.clarifyChipPressed,
              ]}
            >
              <Text style={styles.clarifyChipText}>{option}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

/**
 * A slim row under a reply saying what chat just changed, with an orange
 * edge, and Undo when it can be taken back (lib/chatReceipts.js).
 */
function Receipt({ receipt, onUndo }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { undoState } = receipt
  const undone = undoState === 'done'
  return (
    <View style={[styles.receipt, undone && styles.receiptUndone]}>
      {receipt.progress !== undefined ? (
        <ProgressRing progress={receipt.progress} size={32} stroke={4} color={color.accent} trackColor={color.surfaceMuted} />
      ) : (
        <Ionicons name={receipt.icon} size={20} color={color.accentText} />
      )}
      <View style={styles.receiptText}>
        <Text style={[styles.receiptTitle, undone && styles.receiptTitleUndone]} numberOfLines={2}>
          {receipt.title}
        </Text>
        {!!receipt.detail && <Text style={styles.receiptDetail}>{receipt.detail}</Text>}
        {undoState === 'failed' && <Text style={styles.receiptError}>Couldn't undo. Try again.</Text>}
      </View>
      {!!receipt.undo &&
        (undone ? (
          <Text style={styles.undoneText}>Undone</Text>
        ) : (
          <Pressable
            onPress={onUndo}
            disabled={undoState === 'busy'}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Undo ${receipt.title}`}
            style={({ pressed }) => [styles.undo, pressed && styles.undoPressed]}
          >
            {undoState === 'busy' ? (
              <ActivityIndicator size="small" color={color.accentText} />
            ) : (
              <Text style={styles.undoText}>Undo</Text>
            )}
          </Pressable>
        ))}
    </View>
  )
}

/**
 * Usage log (ADR-0036): a sent message by length and outcome only (never
 * its words), how it was written and whether its reply was read aloud
 * (ADR-0039), and the plan it created, changed or closed (ADR-0043), or the
 * day plan it proposed or locked in (ADR-0040).
 */
function logChatResult(length, replyMs, result, voiceProps, hadPendingPlan) {
  track('chat_message_sent', { length, intent: result?.intent ?? null, reply_ms: replyMs, ok: true, ...voiceProps })
  if (result?.intent === 'plan_day' && result.plan?.length) {
    track('day_plan_proposed', { ...planUsage(result.plan), adjusted: hadPendingPlan })
  }
  if (result?.intent === 'confirm_plan' && result.locked_in) logPlanLocked(result.locked_in, 'chat')
  if (result?.intent === 'close_commitment') logPlansClosed(result.closed, result.close_action)
  const commitment = result?.commitment
  if (!commitment?.id) return
  if (result.intent === 'add_commitment') track('plan_created', { ...planProps(commitment), source: 'chat' })
  if (result.intent === 'modify_commitment') {
    track('plan_changed', { commitment_id: commitment.id, source: 'chat', timed: planProps(commitment).timed })
  }
}

/**
 * Whether a chat reply added, changed, closed or locked in commitments, so
 * the phone's task nudges should re-plan now (ADR-0044) rather than wait for
 * the next Today load.
 */
export function changesPlan(result) {
  if (!result) return false
  if (['add_commitment', 'modify_commitment', 'close_commitment'].includes(result.intent)) return true
  return result.intent === 'confirm_plan' && !!result.locked_in
}

/** A one-tap When? / How long? moved a task: its nudges and the distraction guard both follow. */
function replanTask() {
  syncFocusPlan()
  refreshTaskNudges()
}

/** Stop the timer of each task chat finished, dropped or deleted. */
function stopClosedTimers(result) {
  if (result?.intent !== 'close_commitment') return
  const outcome = { done: 'done', deleted: 'deleted' }[result.close_action] ?? 'dropped'
  for (const c of result.closed ?? []) stopTaskTimer(c.id, outcome)
}

/** Usage log: each commitment chat finished, dropped or deleted. */
function logPlansClosed(closed, action) {
  for (const c of closed ?? []) {
    if (action === 'deleted') track('plan_deleted', { ...planProps(c), source: 'chat' })
    else track('plan_changed', { commitment_id: c.id, source: 'chat', fields: 'status', status: action })
  }
}

/** Usage log: a day plan locked in, and each block it saved. */
function logPlanLocked(lockedIn, source) {
  const created = lockedIn?.created ?? []
  const scheduled = lockedIn?.scheduled ?? []
  track('day_plan_confirmed', {
    created: created.length,
    scheduled: scheduled.length,
    skipped: lockedIn?.skipped ?? 0,
    source,
  })
  for (const c of created) track('plan_created', { ...planProps(c), source: 'chat_plan' })
  for (const c of scheduled) track('plan_changed', { commitment_id: c.id, source: 'chat_plan', timed: true })
}

const useStyles = makeStyles(({ color, elevation, scheme }) => ({
  container: { flex: 1, backgroundColor: color.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    flexGrow: 1,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
  },
  bubbleRow: { marginBottom: spacing.lg, maxWidth: '88%' },
  bubbleRowUser: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubbleRowAssistant: { alignSelf: 'flex-start', alignItems: 'stretch' },
  bubble: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md - 2,
    borderRadius: radius.xl,
  },
  bubbleUser: { backgroundColor: color.textPrimary, borderBottomRightRadius: spacing.xs },
  bubbleAssistant: {
    alignSelf: 'flex-start',
    backgroundColor: color.surface,
    borderBottomLeftRadius: spacing.xs,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border } : {}),
    ...elevation.card,
  },
  bubbleError: { alignSelf: 'flex-start', backgroundColor: color.dangerSoft, borderBottomLeftRadius: spacing.xs },
  spark: {
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  bubbleText: { ...type.body, color: color.textPrimary, flexShrink: 1 },
  readAloud: { marginTop: 1, marginRight: -spacing.xs, borderRadius: radius.pill, padding: 2 },
  readAloudPressed: { backgroundColor: color.surfaceMuted },
  bubbleTextUser: { color: color.background },
  receipt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    paddingLeft: spacing.md + 2,
    paddingRight: spacing.sm,
    borderRadius: radius.md,
    borderLeftWidth: 4,
    borderLeftColor: color.accent,
    backgroundColor: color.surface,
    ...(scheme === 'dark' ? { borderWidth: 1, borderColor: color.border, borderLeftWidth: 4, borderLeftColor: color.accent } : {}),
    ...elevation.card,
  },
  receiptUndone: { borderLeftColor: color.borderStrong },
  receiptText: { flex: 1 },
  receiptTitle: { color: color.textPrimary, fontSize: font.md, lineHeight: 20, ...weight('700') },
  receiptTitleUndone: { color: color.textMuted, textDecorationLine: 'line-through' },
  receiptDetail: { ...type.footnote, color: color.textSecondary, marginTop: 1 },
  receiptError: { ...type.footnote, color: color.danger, marginTop: 2 },
  undo: { minHeight: 44, minWidth: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.pill },
  undoPressed: { backgroundColor: color.accentSoft },
  undoText: { color: color.accentText, fontSize: font.md, ...weight('700') },
  undoneText: { ...type.footnote, color: color.textMuted, paddingHorizontal: spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  clarifyChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  clarifyChipPressed: { backgroundColor: color.surfaceMuted },
  clarifyChipDisabled: { opacity: 0.5 },
  clarifyChipText: { color: color.textPrimary, fontSize: font.md, ...weight('600') },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md - 2,
    borderRadius: radius.xl,
    borderBottomLeftRadius: spacing.xs,
    backgroundColor: color.surface,
  },
  typingText: { color: color.textMuted, fontSize: font.sm, ...weight() },
  composerBar: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    backgroundColor: color.background,
  },
  suggestionsScroll: { flexGrow: 0, width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center', marginBottom: spacing.sm },
  suggestions: { gap: spacing.sm },
  suggestion: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
  suggestionPressed: { backgroundColor: color.surfaceMuted },
  suggestionText: { color: color.textPrimary, fontSize: font.sm, ...weight('600') },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
    paddingLeft: spacing.xl,
    paddingRight: spacing.xs + 2,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    ...elevation.raised,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingVertical: spacing.sm + 3,
    color: color.textPrimary,
    fontSize: font.lg,
    lineHeight: 22,
    ...weight(),
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendPressed: { backgroundColor: color.accentPressed },
  micButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micButtonListening: { backgroundColor: color.accent },
  micPressed: { backgroundColor: color.surfaceMuted },
  voiceNotice: {
    ...type.footnote,
    color: color.textSecondary,
    width: '100%',
    maxWidth: contentMaxWidth,
    alignSelf: 'center',
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  sendButtonDisabled: { backgroundColor: color.surfaceMuted },
}))
