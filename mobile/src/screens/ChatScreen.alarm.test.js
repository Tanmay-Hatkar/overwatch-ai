/**
 * ChatScreen.alarm.test.js — an alarm asked for in chat is set on the phone
 * with the reply, without opening Today, and the reply says what this phone
 * would keep from it (ADR-0050). One scenario per file; see
 * chatScreenTestUtils.js for why.
 */
import { afterAll, beforeAll, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'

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

it('sets the alarm at once, and offers the setting that is off', async () => {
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
  await waitFor(() => screen.getByText(/isn't letting it fill the screen/))
  await act(async () => {
    fireEvent.press(screen.getByText('Allow full screen'))
  })
  expect(RingAlarm.openAlarmSetting).toHaveBeenCalledWith('fullScreen')
})
