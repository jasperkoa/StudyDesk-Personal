import { describe, expect, it } from 'vitest'
import { scheduleCountdown, timedScheduleStatus } from '../src/renderer/src/lib/scheduleStatus'
import type { ScheduleItem } from '../src/renderer/src/types'

const overnight: ScheduleItem = {
  id: 'overnight', date: '2026-12-31', endDate: '2027-01-01', start: '22:00', end: '01:00',
  title: '跨年备考', allDay: false, location: '', note: '', color: '#4f8fd8', createdAt: 0, updatedAt: 0
}

describe('desktop schedule status', () => {
  it('keeps the same schedule active at midnight until its actual end', () => {
    expect(timedScheduleStatus([overnight], '2026-12-31T21:59').next).toBe(overnight)
    for (const now of ['2026-12-31T23:59', '2027-01-01T00:00']) {
      expect(timedScheduleStatus([overnight], now)).toMatchObject({
        current: overnight,
        currentEndAt: new Date(2027, 0, 1, 1).getTime()
      })
    }
    expect(timedScheduleStatus([overnight], '2027-01-01T01:00').current).toBeNull()
  })

  it('keeps next within today while skipping a malformed old date', () => {
    const invalid = { ...overnight, date: '' }
    const next = timedScheduleStatus([invalid, overnight], '2026-12-31T21:00').next
    expect(next).toBe(overnight)
    expect(timedScheduleStatus([overnight], '2026-12-30T21:00').next).toBeNull()
  })

  it('shows a repeated schedule on its occurrence day', () => {
    const repeated: ScheduleItem = {
      ...overnight,
      id: 'daily',
      date: '2026-12-29',
      endDate: '2027-01-03',
      start: '09:00',
      end: '10:00',
      repeat: 'daily'
    }
    expect(timedScheduleStatus([repeated], '2026-12-30T09:30')).toMatchObject({
      current: { ...repeated, date: '2026-12-30', endDate: undefined },
      currentEndAt: new Date(2026, 11, 30, 10).getTime()
    })
    expect(scheduleCountdown(repeated, new Date(2026, 11, 30, 8, 30))).toBe('30 分钟')
  })

  it('sorts hourly occurrences together with standalone appointments and selects one live entry', () => {
    const hourly: ScheduleItem = {
      ...overnight, id: 'stretch', start: '09:15', end: '09:25', repeat: 'hourly', repeatInterval: 2
    }
    const meeting = { ...overnight, id: 'meeting', start: '12:00', end: '12:30', endDate: undefined }
    const status = timedScheduleStatus([meeting, hourly], '2026-12-31T11:20')
    expect(status.today.map((entry) => entry.start)).toEqual([
      '09:15', '11:15', '12:00', '13:15', '15:15', '17:15', '19:15', '21:15', '23:15'
    ])
    expect(new Set(status.today.map((entry) => entry.key)).size).toBe(status.today.length)
    expect(status.today.filter(({ item }) => item === status.current)).toHaveLength(1)
    expect(status.current).toMatchObject({ id: 'stretch', start: '11:15', end: '11:25' })
    expect(status.currentEndAt).toBe(new Date(2026, 11, 31, 11, 25).getTime())
    expect(status.next).toBe(meeting)
    const next = timedScheduleStatus([meeting, hourly], '2026-12-31T12:01').next
    expect(next).toMatchObject({ id: 'stretch', start: '13:15' })
    expect(scheduleCountdown(next!, new Date(2026, 11, 31, 12, 1))).toBe('1 小时 14 分')
    expect(scheduleCountdown(hourly, new Date(2026, 11, 31, 12, 1))).toBe('1 小时 14 分')
  })

  it('shows the tail of a final overnight occurrence after the series cutoff', () => {
    const series: ScheduleItem = { ...overnight, repeat: 'daily' }
    const status = timedScheduleStatus([series], '2027-01-02T00:30')
    expect(status.today).toMatchObject([{ start: '00:00', end: '01:00' }])
    expect(status.current).toMatchObject({ date: '2027-01-01', endDate: '2027-01-02' })
    expect(status.currentEndAt).toBe(new Date(2027, 0, 2, 1).getTime())
    expect(status.next).toBeNull()
  })
})
