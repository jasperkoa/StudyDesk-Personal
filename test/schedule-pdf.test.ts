import { describe, expect, it } from 'vitest'
import {
  buildSchedulePdfHtml,
  getDaySchedules,
  isValidDateKey,
  scheduleDurationMinutes,
  totalScheduleDuration
} from '../src/main/schedulePdf'

describe('schedule PDF data and layout', () => {
  it('accepts only real calendar dates', () => {
    expect(isValidDateKey('2026-09-01')).toBe(true)
    expect(isValidDateKey('2026-02-29')).toBe(false)
    expect(isValidDateKey('2026-13-01')).toBe(false)
  })

  it('filters by date and places all-day items before timed items', () => {
    const items = getDaySchedules([
      { date: '2026-09-01', start: '14:00', end: '15:30', title: '下午复盘', allDay: false },
      { date: '2026-09-02', start: '08:00', end: '09:00', title: '其他日期', allDay: false },
      { date: '2026-09-01', start: '', end: '', title: '提交作业', allDay: true },
      { date: '2026-09-01', start: '09:00', end: '10:30', title: '晨间学习', allDay: false }
    ], '2026-09-01')

    expect(items.map((item) => item.title)).toEqual(['提交作业', '晨间学习', '下午复盘'])
    expect(totalScheduleDuration(items)).toBe(180)
    expect(scheduleDurationMinutes(items[0])).toBe(0)
  })

  it('exports each hourly occurrence and clips the final one on both sides of midnight', () => {
    const schedules = [{
      date: '2026-09-01', endDate: '2026-09-01', start: '21:50', end: '22:10',
      repeat: 'hourly', repeatInterval: 2, title: '复习'
    }]
    const first = getDaySchedules(schedules, '2026-09-01')
    const second = getDaySchedules(schedules, '2026-09-02')
    expect(first).toMatchObject([{ start: '21:50', end: '22:10' }, { start: '23:50', end: '24:00' }])
    expect(second).toMatchObject([{ start: '00:00', end: '00:10' }])
    expect([first, second].map(totalScheduleDuration)).toEqual([30, 10])
  })

  it('exports only the matching weeks for an open-ended fortnightly schedule', () => {
    const schedules = [{
      date: '2026-09-01', start: '09:00', end: '10:00',
      repeat: 'weekly', repeatInterval: 2, repeatForever: true, title: '组会'
    }]
    expect(getDaySchedules(schedules, '2026-09-08')).toEqual([])
    expect(getDaySchedules(schedules, '2026-09-15')).toMatchObject([{ start: '09:00', end: '10:00' }])
  })

  it('clips a multi-day timed schedule to each displayed date and totals the clipped intervals', () => {
    const schedules = [{ date: '2026-09-01', endDate: '2026-09-03', start: '21:30', end: '01:20', title: '跨日复习' }]
    const first = getDaySchedules(schedules, '2026-09-01')
    const middle = getDaySchedules(schedules, '2026-09-02')
    const last = getDaySchedules(schedules, '2026-09-03')
    expect(first).toMatchObject([{ date: '2026-09-01', start: '21:30', end: '24:00' }])
    expect(middle).toMatchObject([{ date: '2026-09-02', start: '00:00', end: '24:00' }])
    expect(last).toMatchObject([{ date: '2026-09-03', start: '00:00', end: '01:20' }])
    expect([first, middle, last].map(totalScheduleDuration)).toEqual([150, 1440, 80])
    expect(buildSchedulePdfHtml('2026-09-01', first)).toContain('21:30 - 24:00')
  })

  it('includes the last date of all-day schedules and excludes timed spans ending exactly at midnight', () => {
    const schedules = [
      { date: '2026-09-01', endDate: '2026-09-03', title: '全天安排', allDay: true },
      { date: '2026-09-02', endDate: '2026-09-03', start: '23:30', end: '00:00', title: '跨夜安排' }
    ]
    expect(getDaySchedules(schedules, '2026-09-02').map((item) => item.title)).toEqual(['全天安排', '跨夜安排'])
    expect(getDaySchedules(schedules, '2026-09-03').map((item) => item.title)).toEqual(['全天安排'])
    expect(getDaySchedules(schedules, '2026-09-04')).toEqual([])
  })

  it('escapes user text and includes summary sections in the printable HTML', () => {
    const html = buildSchedulePdfHtml('2026-09-01', getDaySchedules([
      { date: '2026-09-01', start: '09:00', end: '10:30', title: '<晨间>', location: 'A&B', note: '准备 > 资料', color: '#4f8fd8' }
    ], '2026-09-01'))

    expect(html).toContain('今日计划')
    expect(html).toContain('时间安排')
    expect(html).toContain('&lt;晨间&gt;')
    expect(html).toContain('A&amp;B')
    expect(html).not.toContain('<晨间>')
  })
})
