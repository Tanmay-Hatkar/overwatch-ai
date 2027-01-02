/**
 * focusScreenTestUtils.js — shared by the FocusScreen tests: a pretend phone
 * that keeps one session, and the taps. One render per file; see
 * chatScreenTestUtils.js for why.
 */
import { jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'
import TaskNudges from '../../modules/task-nudges'

const MIN = 60_000

/** A running session, `minutes` long and `run` minutes in. */
export function runningSession({ id = 'c1', text = 'Write', minutes = 25, run = 0 } = {}) {
  const at = Date.now()
  return { phase: 'running', commitmentId: id, text, startedAt: at - run * MIN, elapsedMs: run * MIN, remainingMs: (minutes - run) * MIN, at }
}

/** Make the native mock keep `session` and answer as the phone does. */
export function phoneWith(session = null) {
  const phone = { session }
  const ended = (fields) => ({ commitmentId: phone.session.commitmentId, text: phone.session.text, forgotten: false, done: null, line: '', ...fields })
  TaskNudges.getSession.mockImplementation(async () => phone.session)
  TaskNudges.startSession.mockImplementation(async (json, minutes) => {
    const { id, text } = JSON.parse(json)
    return (phone.session = runningSession({ id, text, minutes }))
  })
  TaskNudges.finishSession.mockImplementation(async () => (phone.session = ended({ phase: 'asking' })))
  TaskNudges.answerSession.mockImplementation(
    async (id, done) => (phone.session = ended({ phase: 'answered', done, line: '45 minutes. Drifted twice, came back twice.' })),
  )
  TaskNudges.extendSession.mockImplementation(
    async () => (phone.session = { ...phone.session, remainingMs: Math.max(0, phone.session.remainingMs) + 15 * MIN }),
  )
  TaskNudges.dismissSession.mockImplementation(async () => {
    phone.session = null
    return true
  })
  return phone
}

/** Render the Focus tab; resolves with the screen and its navigation mock. */
export async function renderFocus(FocusScreen) {
  const navigation = { navigate: jest.fn() }
  const screen = await render(
    <NavigationContainer>
      <FocusScreen navigation={navigation} />
    </NavigationContainer>,
  )
  return { screen, navigation }
}

export const BOX = 'The one thing you’re doing now'

export async function type(screen, text) {
  await waitFor(() => screen.getByLabelText(BOX))
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText(BOX), text)
  })
}

export async function press(screen, label) {
  await act(async () => {
    fireEvent.press(screen.getByText(label))
  })
}
