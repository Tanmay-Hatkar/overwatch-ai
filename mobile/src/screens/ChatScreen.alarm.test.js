/**
 * ChatScreen.alarm.test.js — an alarm asked for in chat is set on the phone
 * with the reply, without opening Today (ADR-0050). The notice about ringing
 * is put away (ADR-0054); an older server may still make the alarm. One scenario per file; see
 * chatScreenTestUtils.js for why.
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import { render, waitFor } from '@testing-library/react-native'

jest.mock('../api', () => ({
  sendChatMessage: jest.fn(),
  listCommitments: jest.fn(() => Promise.reject(new Error('offline'))),
  getChatHistory: jest.fn(() => Promise.resolve([])),
}))
jest.mock('../lib/focusGuard', () => ({ syncFocusPlan: jest.fn() }))

import { sendChatMessage } from '../api'
import RingAlarm from '../../modules/ring-alarm'
import TaskNudges from '../../modules/task-nudges'
import ChatScreen from './ChatScreen'
import { navigation, sendViaInput } from './chatScreenTestUtils'

const ALARM = { id: 'a1', text: 'Alarm', kind: 'alarm', status: 'open', due_at: '2030-05-14T12:00:00Z' }
const realOS = Platform.OS
beforeAll(() => {
  Platform.OS = 'android'
})
afterAll(() => {
  Platform.OS = realOS
})

it('sets the alarm at once, without the notice', async () => {
  RingAlarm.alarmReadiness.mockResolvedValue({ notifications: true, exact: true, fullScreen: false })
  sendChatMessage.mockResolvedValueOnce({
    reply: 'Alarm set for 8:00 AM tomorrow.',
    intent: 'add_commitment',
    commitment: ALARM,
    alarms: [ALARM],
  })

  const screen = await render(<ChatScreen navigation={navigation} />)
  await waitFor(() => screen.getByPlaceholderText('Talk to Hyperfocus…'))
  await sendViaInput(screen, 'set an alarm for 8')

  await waitFor(() => screen.getByText('Alarm set for 8:00 AM tomorrow.'))
  expect(TaskNudges.upsert.mock.calls).toEqual([[JSON.stringify(ALARM)]])
  expect(TaskNudges.sync).not.toHaveBeenCalled() // offline: the alarm didn't wait for the list
  expect(screen.queryByText('Allow full screen')).toBeNull()
})
