import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BellScheduler } from '../src/main/scheduler'

const schedule = { id: 's1', date: '2026-01-05', start: '08:00', end: '08:45', title: '项目评审', location: '会议室' }

function setup(items: unknown[], bell = { enabled: true }) {
  const notify = vi.fn()
  const broadcast = vi.fn()
  const getSchedules = vi.fn((key: string) => (key === 'items' ? items : undefined))
  const scheduler = new BellScheduler({ get: () => bell }, { get: getSchedules }, broadcast, notify)
  scheduler.start()
  return { scheduler, notify, broadcast, getSchedules }
}

describe('BellScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 5, 8, 0, 0))
  })
  afterEach(() => vi.useRealTimers())

  it('rings and notifies once at a schedule start and once at its end', () => {
    const { broadcast, notify } = setup([schedule])
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('bell:ring', 'on')
    expect(notify).toHaveBeenCalledExactlyOnceWith('日程开始提醒', '项目评审 · 会议室')

    vi.advanceTimersByTime(50_000)
    expect(broadcast).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date(2026, 0, 5, 8, 45, 0))
    vi.advanceTimersByTime(10_000)
    expect(broadcast).toHaveBeenCalledTimes(2)
    expect(broadcast).toHaveBeenLastCalledWith('bell:ring', 'off')
    expect(notify).toHaveBeenLastCalledWith('日程结束提醒', '项目评审 · 会议室')
  })

  it('rings a multi-day schedule only at each endpoint on its own date', () => {
    const { broadcast, notify } = setup([{ ...schedule, endDate: '2026-01-07' }])
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('bell:ring', 'on')

    for (const [day, minute] of [[5, 45], [6, 0], [6, 45], [7, 0]]) {
      vi.setSystemTime(new Date(2026, 0, day, 8, minute, 0))
      vi.advanceTimersByTime(10_000)
    }
    expect(notify).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date(2026, 0, 7, 8, 45, 0))
    vi.advanceTimersByTime(30_000)
    expect(broadcast.mock.calls).toEqual([['bell:ring', 'on'], ['bell:ring', 'off']])
    expect(notify).toHaveBeenLastCalledWith('日程结束提醒', '项目评审 · 会议室')
  })

  it('catches a start just before midnight and rings for an end at midnight once', () => {
    vi.setSystemTime(new Date(2026, 0, 5, 23, 58, 50))
    const { broadcast, notify } = setup([{ ...schedule, start: '23:59', endDate: '2026-01-06', end: '00:00' }])
    expect(notify).not.toHaveBeenCalled()

    vi.setSystemTime(new Date(2026, 0, 6, 0, 0, 0))
    vi.advanceTimersByTime(30_000)
    expect(broadcast.mock.calls).toEqual([['bell:ring', 'on'], ['bell:ring', 'off']])
    expect(notify.mock.calls.map(([title]) => title)).toEqual(['日程开始提醒', '日程结束提醒'])
  })

  it('catches a start missed during a brief polling delay', () => {
    vi.setSystemTime(new Date(2026, 0, 5, 7, 59, 50))
    const { notify } = setup([schedule])
    vi.setSystemTime(new Date(2026, 0, 5, 8, 1, 0))
    vi.advanceTimersByTime(20_000)
    expect(notify).toHaveBeenCalledExactlyOnceWith('日程开始提醒', '项目评审 · 会议室')
  })

  it('does not replay expired reminders after a long pause', () => {
    vi.setSystemTime(new Date(2026, 0, 5, 7, 59, 50))
    const { notify } = setup([schedule])
    vi.setSystemTime(new Date(2026, 0, 5, 8, 1, 30))
    vi.advanceTimersByTime(10_000)
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps schedule notifications when the custom bell is disabled', () => {
    const bell = { enabled: false }
    const { broadcast, notify } = setup([schedule], bell)
    expect(broadcast).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledTimes(1)

    bell.enabled = true
    vi.advanceTimersByTime(10_000)
    expect(broadcast).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date(2026, 0, 5, 8, 45, 0))
    vi.advanceTimersByTime(10_000)
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('bell:ring', 'off')
  })

  it('queries just dated schedules and skips all-day or other dates', () => {
    const { broadcast, notify, getSchedules } = setup([
      { ...schedule, id: 'all-day', allDay: true },
      { ...schedule, id: 'other-day', date: '2026-01-12' },
      { id: 'old-class', day: 1, periodId: 'p1', start: '08:00', name: '旧课程' }
    ])
    expect(getSchedules).toHaveBeenCalledExactlyOnceWith('items')
    expect(broadcast).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps fired reminders across schedule reloads and fires a newly set time', () => {
    const items = [schedule]
    const { scheduler, notify } = setup(items)
    scheduler.reload()
    vi.advanceTimersByTime(10_000)
    expect(notify).toHaveBeenCalledTimes(1)

    items[0] = { ...schedule, start: '08:01' }
    scheduler.reload()
    vi.advanceTimersByTime(50_000)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenLastCalledWith('日程开始提醒', '项目评审 · 会议室')
  })

  it('fires minute-based reminders once at each boundary across polling and reload', () => {
    const { scheduler, broadcast } = setup([{ ...schedule, repeat: 'minutely', repeatInterval: 15, end: '08:03' }])
    for (const minute of [3, 14, 15, 18, 30]) {
      vi.setSystemTime(new Date(2026, 0, 5, 8, minute))
      vi.advanceTimersByTime(10_000)
      scheduler.reload()
      vi.advanceTimersByTime(20_000)
    }
    expect(broadcast.mock.calls.map(([, kind]) => kind)).toEqual(['on', 'off', 'on', 'off', 'on'])
  })

  it('fires once per actual start and end of an hourly series, including after reloading', () => {
    const { scheduler, notify } = setup([{ ...schedule, repeat: 'hourly', repeatInterval: 2 }])
    for (const [hour, minute] of [[8, 45], [9, 0], [9, 45], [10, 0], [10, 45]]) {
      vi.setSystemTime(new Date(2026, 0, 5, hour, minute))
      vi.advanceTimersByTime(10_000)
      scheduler.reload()
      vi.advanceTimersByTime(20_000)
    }
    expect(notify.mock.calls.map(([title]) => title)).toEqual([
      '日程开始提醒', '日程结束提醒', '日程开始提醒', '日程结束提醒'
    ])
  })

  it('fires the previous end and next start once when adjacent occurrences meet', () => {
    const { broadcast } = setup([{ ...schedule, repeat: 'hourly', end: '09:00' }])
    vi.setSystemTime(new Date(2026, 0, 5, 9, 0))
    vi.advanceTimersByTime(30_000)
    expect(broadcast.mock.calls.map(([, kind]) => kind)).toEqual(['on', 'off', 'on'])
  })

  it('keeps the last hourly end reminder past midnight without starting another occurrence', () => {
    vi.setSystemTime(new Date(2026, 0, 5, 22, 50))
    const { broadcast } = setup([{ ...schedule, start: '22:50', end: '23:10', repeat: 'hourly', endDate: schedule.date }])
    for (const [day, hour, minute] of [[5, 23, 10], [5, 23, 50], [6, 0, 10], [6, 0, 50]]) {
      vi.setSystemTime(new Date(2026, 0, day, hour, minute))
      vi.advanceTimersByTime(20_000)
    }
    expect(broadcast.mock.calls.map(([, kind]) => kind)).toEqual(['on', 'off', 'on', 'off'])
  })

  it('repeats daily reminders within the configured date range', () => {
    const { scheduler, notify } = setup([{ ...schedule, endDate: '2026-01-07', repeat: 'daily' }])
    expect(notify).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date(2026, 0, 6, 8, 0, 0))
    scheduler.reload()
    vi.advanceTimersByTime(10_000)
    expect(notify).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date(2026, 0, 8, 8, 0, 0))
    scheduler.reload()
    vi.advanceTimersByTime(10_000)
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('repeats weekly reminders on the original weekday', () => {
    const { scheduler, notify } = setup([{ ...schedule, endDate: '2026-01-20', repeat: 'weekly' }])
    vi.setSystemTime(new Date(2026, 0, 12, 8, 0, 0))
    scheduler.reload()
    vi.advanceTimersByTime(10_000)
    expect(notify).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date(2026, 0, 13, 8, 0, 0))
    scheduler.reload()
    vi.advanceTimersByTime(10_000)
    expect(notify).toHaveBeenCalledTimes(2)
  })
})
