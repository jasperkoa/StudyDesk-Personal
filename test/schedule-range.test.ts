import { describe, expect, it } from 'vitest'
import { scheduleAlarmsOn, scheduleCountOn, scheduleOccurrencesOn, scheduleOccursOn, type ScheduleRange } from '../src/shared/scheduleRange'

describe('recurring schedule boundaries', () => {
  const series: ScheduleRange = {
    date: '2026-12-31', start: '23:40', end: '00:00', repeat: 'hourly', repeatInterval: 5, repeatForever: true
  }

  it('continues non-divisors of 24 across midnight and rings for the midnight end only once', () => {
    expect(scheduleOccurrencesOn(series, '2026-12-30')).toEqual([])
    expect(scheduleOccurrencesOn(series, '2026-12-31').map((item) => item.start)).toEqual(['23:40'])
    expect(scheduleOccurrencesOn(series, '2027-01-01').map((item) => item.start)).toEqual(['04:40', '09:40', '14:40', '19:40'])
    expect(scheduleAlarmsOn(series, '2027-01-01')[0]).toEqual({ start: '', end: '00:00' })
    expect(scheduleOccurrencesOn(series, '2027-01-02')[0].start).toBe('00:40')
  })

  it('counts minute intervals across midnight without restarting the series at midnight', () => {
    const item: ScheduleRange = { ...series, start: '23:54', end: '00:02', repeat: 'minutely', repeatInterval: 17 }
    const nextDay = scheduleOccurrencesOn(item, '2027-01-01')
    expect(nextDay.slice(0, 3).map((entry) => entry.start)).toEqual(['23:54', '00:11', '00:28'])
    expect(scheduleCountOn(item, '2027-01-01')).toBe(nextDay.length)
    const finite = { ...item, repeatForever: false }
    expect(scheduleCountOn(finite, '2027-01-01')).toBe(1)
    expect(scheduleAlarmsOn(finite, '2027-01-01')).toEqual([{ start: '', end: '00:02' }])
    expect(scheduleCountOn(finite, '2027-01-02')).toBe(0)
  })

  it('excludes the midnight end from the next day count and rejects overlapping intervals', () => {
    const item: ScheduleRange = { ...series, start: '23:59', repeat: 'minutely', repeatInterval: 1 }
    expect(scheduleCountOn(item, item.date)).toBe(1)
    expect(scheduleCountOn(item, '2027-01-01')).toBe(1440)
    expect(scheduleCountOn({ ...item, repeatForever: false }, '2027-01-01')).toBe(0)
    expect(scheduleOccurrencesOn({ ...item, end: '00:01' }, item.date)).toEqual([])
    expect(scheduleOccurrencesOn({ ...item, allDay: true }, item.date)).toEqual([])
  })

  it('keeps the start day of the month and skips missing calendar days', () => {
    const monthly = { ...series, repeat: 'monthly', repeatInterval: 1, allDay: true } as const
    expect(scheduleOccursOn(monthly, '2027-01-31')).toBe(true)
    expect(scheduleOccursOn(monthly, '2027-02-28')).toBe(false)
    expect(scheduleOccursOn(monthly, '2027-03-01')).toBe(false)
    expect(scheduleOccursOn(monthly, '2027-03-31')).toBe(true)
    expect(scheduleAlarmsOn(monthly, '2027-03-31')).toEqual([])
  })

  it('counts every second calendar day across leap day, including a final overnight occurrence', () => {
    const alternate: ScheduleRange = {
      date: '2028-02-27', endDate: '2028-02-29', start: '23:40', end: '00:15', repeat: 'daily', repeatInterval: 2
    }
    expect(scheduleAlarmsOn(alternate, '2028-02-28')).toEqual([{ start: '', end: '00:15' }])
    expect(scheduleAlarmsOn(alternate, '2028-02-29')).toEqual([{ start: '23:40', end: '' }])
    expect(scheduleAlarmsOn(alternate, '2028-03-01')).toEqual([{ start: '', end: '00:15' }])
    expect(scheduleOccurrencesOn(alternate, '2028-03-02')).toEqual([])
  })
})
