/**
 * ChatScreen.guardSync.test.js — a task changed in chat, a day plan locked
 * in, and Undo each update the distraction guard's plan at once (ADR-0046),
 * so a block planned in the evening is guarded the next day.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

jest.mock('../../modules/focus-guard', () => ({
  __esModule: true,
  default: { setPlan: jest.fn(() => Promise.resolve()) },
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn((key) => Promise.resolve(key === 'ow.focusGuard.consent' ? '1' : null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}))
jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  lockDayPlan: jest.fn(),
  getChatHistory: jest.fn(() => Promise.resolve([])),
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(),
  deleteCommitment: jest.fn(),
  getFocusToday: jest.fn(),
}))

import FocusGuard from '../../modules/focus-guard'
import TaskNudges from '../../modules/task-nudges'
import * as api from '../api'
import { __resetForTests as resetFocusGuard } from '../lib/focusGuard'
import { fakeServer, focusBlock, handedOver, settle } from '../lib/guardSyncTestUtils'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const originalOS = Platform.OS

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
  Platform.OS = 'android'
})

afterEach(() => {
  Platform.OS = originalOS
})

/** Open chat and send one message; the server applies `write`, then answers `result`. */
async function chat(result, write = () => {}) {
  api.sendChatMessage.mockImplementationOnce(async () => {
    write()
    return { reply: 'Okay.', ...result }
  })
  const screen = await render(<ChatScreen navigation={navigation} />)
  await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
  await sendViaInput(screen, 'hello')
  await screen.findByText('Okay.')
  await settle()
  return screen
}

async function press(screen, label) {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label))
  })
  await settle()
}

describe('ChatScreen — guard plan', () => {
  it('guards a block chat added', async () => {
    const server = fakeServer(api)
    const block = focusBlock('a')
    await chat({ intent: 'add_commitment', commitment: block }, () => server.add(block))
    expect(handedOver(FocusGuard)).toEqual([['a']])
  })

  it('follows a block chat changed', async () => {
    const server = fakeServer(api, [focusBlock('a')])
    const changed = focusBlock('a', { focus: false })
    await chat({ intent: 'modify_commitment', commitment: changed }, () => {
      server.rows = [changed]
    })
    expect(handedOver(FocusGuard)).toEqual([[]])
  })

  it.each(['done', 'deleted'])('stops guarding a block chat closed as %s', async (action) => {
    const server = fakeServer(api, [focusBlock('a'), focusBlock('b')])
    await chat({ intent: 'close_commitment', close_action: action, closed: [focusBlock('a')] }, () => {
      server.rows = [focusBlock('b')]
    })
    expect(handedOver(FocusGuard)).toEqual([['b']])
  })

  it('guards a day plan locked in by saying so', async () => {
    const server = fakeServer(api)
    const block = focusBlock('a')
    await chat({ intent: 'confirm_plan', locked_in: { created: [block], scheduled: [], skipped: 0 } }, () =>
      server.add(block),
    )
    expect(handedOver(FocusGuard)).toEqual([['a']])
  })

  it('guards a day plan locked in from its button', async () => {
    const server = fakeServer(api)
    const block = focusBlock('a')
    const plan = [{ text: block.text, start: block.due_at, duration_minutes: 60, kind: 'task', focus: true }]
    api.lockDayPlan.mockImplementation(async () => {
      server.add(block)
      return { reply: 'Locked in.', created: [block], scheduled: [], skipped: 0 }
    })
    const screen = await chat({ intent: 'plan_day', plan })
    expect(handedOver(FocusGuard)).toEqual([])
    await press(screen, 'Lock it in')
    expect(handedOver(FocusGuard)).toEqual([['a']])
  })

  it('guards a reopened block again after Undo', async () => {
    const block = focusBlock('a')
    const server = fakeServer(api, [block])
    const screen = await chat({ intent: 'close_commitment', close_action: 'done', closed: [{ ...block }] }, () => {
      server.rows = [{ ...block, status: 'done' }]
    })
    expect(TaskNudges.reopenTask).not.toHaveBeenCalled()
    await press(screen, 'Undo Done: Block a')
    expect(TaskNudges.reopenTask).toHaveBeenCalledWith('a')
    expect(TaskNudges.reopenTask.mock.invocationCallOrder[0]).toBeLessThan(
      FocusGuard.setPlan.mock.invocationCallOrder[1],
    )
    expect(handedOver(FocusGuard)).toEqual([[], ['a']])
  })

  it('guards the new time a one-tap When? gives a block', async () => {
    const block = focusBlock('a', { due_at: null })
    const server = fakeServer(api)
    const screen = await chat({ intent: 'add_commitment', commitment: block }, () => server.add(block))
    await press(screen, 'Tomorrow')
    expect(handedOver(FocusGuard)).toEqual([[], ['a']])
  })

  it('follows the part of an Undo that went through before it failed', async () => {
    const blocks = [focusBlock('a'), focusBlock('b')]
    const server = fakeServer(api)
    const screen = await chat({ intent: 'confirm_plan', locked_in: { created: blocks, scheduled: [], skipped: 0 } }, () =>
      server.add(...blocks),
    )
    const deleteRow = api.deleteCommitment.getMockImplementation()
    api.deleteCommitment.mockImplementation(async (id) => {
      if (id === 'b') throw new TypeError('Network request failed')
      return deleteRow(id)
    })
    await press(screen, 'Undo Locked in: 2 blocks')
    expect(handedOver(FocusGuard)).toEqual([['a', 'b'], ['b']])
  })

  it('leaves the plan alone when nothing changed', async () => {
    fakeServer(api, [focusBlock('a')])
    await chat({ intent: 'close_commitment', closed: null })
    expect(api.getFocusToday).not.toHaveBeenCalled()
  })

  it('leaves the plan alone when a goal was logged', async () => {
    fakeServer(api, [focusBlock('a')])
    await chat({ intent: 'log_goal', goal: { id: 'g', text: 'Gym', target_count: 4, done_this_week: 1 } })
    expect(api.getFocusToday).not.toHaveBeenCalled()
  })

  it('keeps the reply and its receipt, with no error, when the sync fails', async () => {
    const server = fakeServer(api)
    const block = focusBlock('a')
    api.getFocusToday.mockRejectedValue(new TypeError('Network request failed'))
    const screen = await chat({ intent: 'add_commitment', commitment: block }, () => server.add(block))
    expect(api.getFocusToday).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Added a todo: Block a')).toBeTruthy()
    expect(screen.queryByText('Network request failed')).toBeNull()
  })
})
