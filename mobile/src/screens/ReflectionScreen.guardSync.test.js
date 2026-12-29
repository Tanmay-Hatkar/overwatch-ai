/**
 * ReflectionScreen.guardSync.test.js — "Move to tomorrow" and "Let it go"
 * in the evening update the distraction guard's plan at once (ADR-0046).
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'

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
  getEveningReflection: jest.fn(() => Promise.resolve({ content: 'A calm day.' })),
  listCommitments: jest.fn(),
  updateCommitment: jest.fn(),
  getFocusToday: jest.fn(),
}))

import FocusGuard from '../../modules/focus-guard'
import * as api from '../api'
import { __resetForTests as resetFocusGuard } from '../lib/focusGuard'
import { fakeServer, focusBlock, handedOver, settle } from '../lib/guardSyncTestUtils'
import ReflectionScreen from './ReflectionScreen'

const originalOS = Platform.OS
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString()

beforeEach(() => {
  jest.clearAllMocks()
  resetFocusGuard()
  Platform.OS = 'android'
  fakeServer(api, [focusBlock('a', { due_at: yesterday() }), focusBlock('b')])
})

afterEach(() => {
  Platform.OS = originalOS
})

async function renderReflection() {
  const screen = await render(
    <NavigationContainer>
      <ReflectionScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>,
  )
  await screen.findByLabelText('Move Block a to tomorrow')
  return screen
}

async function press(element) {
  await act(async () => {
    fireEvent.press(element)
  })
  await settle()
}

describe('ReflectionScreen — guard plan', () => {
  it('guards a block moved to tomorrow', async () => {
    const screen = await renderReflection()
    expect(handedOver(FocusGuard)).toEqual([])
    await press(screen.getByLabelText('Move Block a to tomorrow'))
    expect(handedOver(FocusGuard).map((ids) => [...ids].sort())).toEqual([['a', 'b']])
  })

  it('hands over the plan without a block that was let go', async () => {
    const server = fakeServer(api, [focusBlock('a', { due_at: yesterday() }), focusBlock('b')])
    const screen = await renderReflection()
    await press(screen.getByLabelText('Let Block a go'))
    await press(screen.getByRole('button', { name: 'Let it go' }))
    expect(server.rows[0].status).toBe('abandoned')
    expect(handedOver(FocusGuard)).toEqual([['b']])
  })

  it('leaves the plan alone when the change was not saved', async () => {
    api.updateCommitment.mockRejectedValue(new TypeError('Network request failed'))
    const screen = await renderReflection()
    await press(screen.getByLabelText('Move Block a to tomorrow'))
    expect(api.getFocusToday).not.toHaveBeenCalled()
  })

  it('keeps the move when the sync fails', async () => {
    api.getFocusToday.mockRejectedValue(new TypeError('Network request failed'))
    const screen = await renderReflection()
    await press(screen.getByLabelText('Move Block a to tomorrow'))
    expect(api.getFocusToday).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('Move Block a to tomorrow')).toBeNull()
  })
})
