/**
 * alarms.test.js — setting an alarm the moment chat saves it, and saying what
 * would keep it from ringing (ADR-0050).
 */
import { afterEach, beforeEach, describe, it, expect, jest } from '@jest/globals'
import { Platform } from 'react-native'
import RingAlarm from '../../modules/ring-alarm'
import TaskNudges from '../../modules/task-nudges'
import { alarmProblem, openAlarmSetting, setAlarms } from './alarms'
import { quickPlanFor, receiptFor } from './chatReceipts'
import { pickNowNext } from './today'

const ALARM = { id: 'a1', text: 'Wake up', kind: 'alarm', status: 'open', due_at: '2030-05-14T12:00:00Z' }
const READY = { notifications: true, exact: true, fullScreen: true }
const realOS = Platform.OS

beforeEach(() => {
  jest.clearAllMocks()
  Platform.OS = 'android'
})
afterEach(() => {
  Platform.OS = realOS
})

describe('setAlarms', () => {
  it('hands each alarm to the phone, and says whether all were taken', async () => {
    expect(await setAlarms([ALARM, { ...ALARM, id: 'a2' }])).toBe(true)
    expect(TaskNudges.upsert.mock.calls.map(([json]) => JSON.parse(json).id)).toEqual(['a1', 'a2'])
    TaskNudges.upsert.mockResolvedValueOnce(false)
    expect(await setAlarms([ALARM, ALARM])).toBe(false)
    TaskNudges.upsert.mockRejectedValueOnce(new Error('no module'))
    expect(await setAlarms([ALARM])).toBe(false)
  })

  it('does nothing off Android', async () => {
    Platform.OS = 'ios'
    expect(await setAlarms([ALARM])).toBe(true)
    expect(TaskNudges.upsert).not.toHaveBeenCalled()
  })
})

describe('alarmProblem', () => {
  it('names the worst thing Android withholds', async () => {
    expect(await alarmProblem()).toBeNull()
    const cases = [
      [{ notifications: false, fullScreen: false }, 'notifications', 'Allow notifications'],
      [{ exact: false, fullScreen: false }, 'exact', 'Allow exact alarms'],
      [{ fullScreen: false }, 'fullScreen', 'Allow full screen'],
    ]
    for (const [off, key, action] of cases) {
      RingAlarm.alarmReadiness.mockResolvedValueOnce({ ...READY, ...off })
      expect(await alarmProblem()).toMatchObject({ key, action })
    }
  })

  it('says so when the alarm is not set, or this is not an Android phone', async () => {
    expect(await alarmProblem(false)).toMatchObject({ key: 'unset', action: null })
    Platform.OS = 'ios'
    expect(await alarmProblem()).toMatchObject({ key: 'platform', action: null })
  })

  it('claims nothing when the phone cannot say, and never throws', async () => {
    RingAlarm.alarmReadiness.mockRejectedValueOnce(new Error('no module'))
    expect(await alarmProblem()).toBeNull()
    RingAlarm.openAlarmSetting.mockRejectedValueOnce(new Error('no screen'))
    await openAlarmSetting('exact')
    expect(RingAlarm.openAlarmSetting).toHaveBeenCalledWith('exact')
  })
})

describe('an alarm elsewhere in the app', () => {
  it('is not asked how long it takes, and its receipt calls it an alarm', () => {
    expect(quickPlanFor(ALARM, new Date('2030-05-14T11:00:00Z'))).toBeNull()
    expect(receiptFor({ intent: 'add_commitment', commitment: ALARM })).toMatchObject({
      title: 'Added an alarm: Wake up',
      icon: 'alarm-outline',
    })
  })

  it('is up next before it rings, and never "still the plan?" after', () => {
    expect(pickNowNext([ALARM], new Date('2030-05-14T11:00:00Z'))).toMatchObject({ kind: 'next' })
    expect(pickNowNext([ALARM], new Date('2030-05-14T13:00:00Z'))).toBeNull()
    const todo = { ...ALARM, id: 't', kind: 'todo' }
    expect(pickNowNext([ALARM, todo], new Date('2030-05-14T13:00:00Z')).commitment.id).toBe('t')
  })
})
