import { useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { useAuth } from '../contexts/AuthContext'
import ConfirmModal from '../components/ConfirmModal'
import { FocusQuestion, FocusSummary } from '../components/FocusQuestion'
import FocusRunning from '../components/FocusRunning'
import FocusStart from '../components/FocusStart'
import IconButton from '../components/IconButton'
import OnboardingModal from '../components/OnboardingModal'
import ScreenHeader from '../components/ScreenHeader'
import {
  answerSession,
  dismissSession,
  extendSession,
  finishSession,
  getSession,
  resumeSession,
  saveSessionTask,
  startSession,
} from '../lib/focusSession'
import { hapticSuccess } from '../lib/haptics'
import { useFocusSession } from '../lib/useFocusSession'
import { useGuardProblem } from '../lib/useGuardState'
import { useOnboarding } from '../onboarding/useOnboarding'
import { contentMaxWidth, makeStyles, spacing, useTheme } from '../theme'

const PROBLEM = {
  offline: 'Not started: you’re offline, so it couldn’t be saved. What you typed is still here.',
  failed: 'Not started: it couldn’t be saved. What you typed is still here, so try again.',
  timer: 'It’s saved, but the timer didn’t start. Tap Start to try again.',
}

/**
 * FocusScreen — the first tab, and what the app is about (ADR-0054): hold the
 * user to one thing at a time. It asks for the one thing, shows it running,
 * asks "Did you do it?" and says how it went in one line. The phone keeps the
 * session, so closing the app changes nothing.
 *
 * Nothing here waits for the distraction popup to be set up: without it a
 * session still runs, and one quiet line leads to the setup on Today.
 *
 * A new device gets the walkthrough on top of this screen once; "How it
 * works" in the header replays it (ADR-0032).
 */
export default function FocusScreen({ navigation }) {
  const styles = useStyles()
  const { color } = useTheme()
  const { preview } = useAuth()
  const onboarding = useOnboarding()
  const guardProblem = useGuardProblem()
  const { session, phase, now, apply } = useFocusSession(() => navigation.navigate('Focus'))
  const { start, starting, problem, switching } = useStart(apply)

  async function answer(done) {
    if (done) hapticSuccess()
    await apply(() => answerSession(session, done))
  }

  const dismiss = () =>
    apply(async () => {
      await dismissSession()
      return getSession()
    })

  const setUpGuard = () =>
    guardProblem === 'consent'
      ? navigation.navigate('FocusDisclosure', { returnTo: 'Today' })
      : navigation.navigate('Today')

  function body() {
    if (session === undefined) return <ActivityIndicator color={color.accent} />
    if (phase === 'time_up' || phase === 'asking') {
      return (
        <FocusQuestion session={session} timeUp={phase === 'time_up'} onAnswer={answer} onExtend={() => apply(extendSession)} />
      )
    }
    if (phase === 'answered') return <FocusSummary session={session} onDismiss={dismiss} />
    if (phase === 'running' || phase === 'paused') {
      return (
        <FocusRunning
          session={session}
          now={now}
          onDone={() => apply(finishSession)}
          onExtend={() => apply(extendSession)}
          onStop={() => answer(false)}
          onResume={() => apply(resumeSession)}
        />
      )
    }
    return (
      <FocusStart onStart={start} starting={starting} problem={problem} guardProblem={guardProblem} onSetUpGuard={setUpGuard} />
    )
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
      <ScreenHeader
        title="Focus"
        right={<IconButton icon="help-circle-outline" label="How it works" tone="plain" size={24} onPress={onboarding.replay} />}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.column}>{body()}</View>
      </ScrollView>

      <ConfirmModal
        visible={!!switching}
        title={`Stop “${switching?.text}” first?`}
        message="Its timer is still going. One thing at a time."
        confirmLabel="Switch"
        cancelLabel="Keep it"
        onConfirm={() => switching.confirm()}
        onCancel={() => switching.cancel()}
      />
      <OnboardingModal visible={onboarding.visible} preview={preview} onClose={onboarding.close} />
    </KeyboardAvoidingView>
  )
}

/**
 * Starting a session: save the words as a task, unless a suggestion already
 * is one, then start its timer. A second tap while one is on its way does
 * nothing, and a task saved by a start that then failed is used again, so
 * neither makes a second task.
 *
 * Args:
 *   apply: from useFocusSession().
 *
 * Returns:
 *   start({ text, minutes, task }), starting, problem (words, or null), and
 *   switching: { text, confirm(), cancel() } while another session, started
 *   outside this screen, has to be stopped first, else null.
 */
function useStart(apply) {
  const busy = useRef(false)
  const saved = useRef(null) // { text, minutes, commitment } of a start that didn't finish
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState(null)
  const [switching, setSwitching] = useState(null)

  async function taskFor({ text, minutes, task }) {
    if (task) return task
    const last = saved.current
    if (last?.text === text && last.minutes === minutes) return last.commitment
    const commitment = await saveSessionTask(text, minutes)
    saved.current = { text, minutes, commitment }
    return commitment
  }

  async function begin(wanted) {
    let commitment
    try {
      commitment = await taskFor(wanted)
    } catch (err) {
      setProblem(err?.status ? PROBLEM.failed : PROBLEM.offline)
      return
    }
    const session = await apply(async () => (await startSession(commitment, wanted.minutes)) ?? getSession())
    if (session?.commitmentId === commitment.id) saved.current = null
    else setProblem(PROBLEM.timer)
  }

  async function once(work) {
    if (busy.current) return
    busy.current = true
    setStarting(true)
    setProblem(null)
    try {
      await work()
    } finally {
      busy.current = false
      setStarting(false)
    }
  }

  const start = (wanted) =>
    once(async () => {
      const on = await getSession()
      if (on?.phase !== 'running' && on?.phase !== 'paused') return begin(wanted)
      setSwitching({
        text: on.text,
        confirm: () => {
          setSwitching(null)
          once(() => begin(wanted))
        },
        cancel: () => {
          setSwitching(null)
          apply(getSession)
        },
      })
    })

  return { start, starting, problem, switching }
}

const useStyles = makeStyles(({ color }) => ({
  container: { flex: 1, backgroundColor: color.background },
  content: { flexGrow: 1, paddingHorizontal: spacing.xl, paddingTop: spacing.xxl, paddingBottom: spacing.xxl },
  column: { width: '100%', maxWidth: contentMaxWidth - spacing.lg * 2, alignSelf: 'center' },
}))
