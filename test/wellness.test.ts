import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WellnessReminder } from '../src/main/wellness'
import { localDateKey } from '../src/main/time'
import type { WellnessDay } from '../src/shared/wellness'

function createStore(values: Record<string, unknown>) {
  return {
    get: (key: string) => values[key],
    set: (key: string, value: unknown) => { values[key] = value }
  }
}

function start() {
  const settings = createStore({
    water: { enabled: true, intervalMin: 2 },
    health: { sitEnabled: true, sitIntervalMin: 2, eyeEnabled: true, eyeIntervalMin: 1 }
  })
  const diary = createStore({ days: {} })
  const water = createStore({ days: { [localDateKey()]: 2 } })
  const idle = vi.fn(() => 0)
  const notify = vi.fn()
  const reminders = new WellnessReminder(settings, diary, water, idle, notify, vi.fn())
  reminders.start()
  return { reminders, settings, diary, water, idle, notify }
}

async function elapse(minutes: number) {
  await vi.advanceTimersByTimeAsync(minutes * 60_000)
}

describe('daily wellness records', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 5, 9))
  })

  afterEach(() => vi.useRealTimers())

  it('distinguishes a delivered reminder, a snooze, and confirmation', async () => {
    const { reminders, notify } = start()
    const today = localDateKey()
    await elapse(1)
    expect(reminders.getPending()).toEqual(['eye'])
    expect(reminders.getDay(today)?.reminders.eye).toEqual({ prompted: 1, done: 0, skipped: 0 })
    reminders.act('eye', 'snooze')
    await elapse(4.75)
    expect(reminders.getPending()).toEqual(['water', 'sit'])
    await elapse(0.25)
    expect(reminders.getPending()).toContain('eye')
    expect(notify.mock.calls.filter(([title]) => title === '护眼提醒')).toHaveLength(2)
    reminders.act('eye', 'done')
    reminders.act('sit', 'skip')
    expect(reminders.getDay(today)?.reminders.eye).toEqual({ prompted: 2, done: 1, skipped: 0 })
    expect(reminders.getDay(today)?.reminders.sit).toEqual({ prompted: 1, done: 0, skipped: 1 })
  })

  it('preserves existing water history and uses the cup count for confirmations', async () => {
    const { reminders, water } = start()
    const today = localDateKey()
    await elapse(2)
    reminders.act('water', 'done')
    expect(reminders.getPending()).not.toContain('water')
    expect(water.get('days')).toEqual({ [today]: 3 })
    expect(reminders.adjustWater(-1)[today]).toBe(2)
    expect(reminders.getDay(today)?.reminders.water).toEqual({ prompted: 1, done: 2, skipped: 0 })
  })

  it('preserves reminder deadlines when unrelated settings are saved', async () => {
    const { reminders, settings } = start()
    await elapse(0.75)
    settings.set('theme', 'dark')
    reminders.reload()
    await elapse(0.25)
    expect(reminders.getPending()).toEqual(['eye'])
  })

  it('excludes locked and idle periods from continuous computer-use estimates', async () => {
    const { reminders, idle, notify } = start()
    const today = localDateKey()
    await elapse(0.75)
    reminders.pause('lock')
    reminders.pause('suspend')
    await elapse(12)
    reminders.resume('suspend')
    await elapse(2)
    expect(notify).not.toHaveBeenCalled()
    expect(reminders.getDay(today)?.longestActiveSeconds).toBe(45)
    expect(reminders.getDay(today)?.totalActiveSeconds).toBe(45)
    reminders.resume('lock')
    await elapse(0.75)
    idle.mockReturnValue(300)
    await elapse(6)
    expect(reminders.getDay(today)?.longestActiveSeconds).toBe(45)
    expect(reminders.getDay(today)?.totalActiveSeconds).toBe(90)
    expect(reminders.getPending()).not.toContain('eye')
  })

  it('keeps previous-day summaries and clears the old reminder queue at midnight', async () => {
    vi.setSystemTime(new Date(2026, 11, 5, 23, 58))
    const yesterday = localDateKey()
    const { reminders } = start()
    await elapse(1)
    expect(reminders.getPending()).toContain('eye')
    await elapse(1)
    expect(reminders.getPending()).toEqual([])
    expect(reminders.getDay(yesterday)?.reminders.eye.prompted).toBe(1)
    expect(reminders.getDay(yesterday)?.totalActiveSeconds).toBe(105)
    expect(reminders.getDay(localDateKey())).toBeNull()
    await elapse(0.5)
    expect(reminders.getDay(localDateKey())?.totalActiveSeconds).toBe(30)
  })

  it('adds confirmed input intervals from distinct sessions without trailing idle time', async () => {
    const { reminders, diary, idle } = start()
    const date = localDateKey()
    await elapse(0.5)
    const firstLastInput = Date.now()
    idle.mockImplementation(() => (Date.now() - firstLastInput) / 1000)
    await elapse(6)

    idle.mockReturnValue(0)
    await elapse(0.75)
    const secondLastInput = Date.now()
    idle.mockImplementation(() => (Date.now() - secondLastInput) / 1000)
    await elapse(2)
    reminders.stop()

    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(60)
    expect(reminders.getDay(date)?.longestActiveSeconds).toBe(30)
    expect(diary.get('days')).toMatchObject({ [date]: { totalActiveSeconds: 60 } })
  })

  it('saves partial activity with reminder actions and resumes accumulation after reopening', async () => {
    const { reminders, settings, diary, water, idle, notify } = start()
    const date = localDateKey()
    await elapse(0.5)
    reminders.act('sit', 'done')
    expect(diary.get('days')).toMatchObject({ [date]: { totalActiveSeconds: 30 } })
    await elapse(0.25)
    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(45)
    reminders.stop()
    await elapse(10)

    const reopened = new WellnessReminder(settings, diary, water, idle, notify, vi.fn())
    reopened.start()
    expect(reopened.getDay(date)?.totalActiveSeconds).toBe(45)
    await elapse(0.5)
    reopened.stop()
    expect(diary.get('days')).toMatchObject({ [date]: { totalActiveSeconds: 75 } })
  })

  it('opens a new sample window after clock jumps', async () => {
    const { reminders } = start()
    const date = localDateKey()
    await elapse(0.5)

    vi.setSystemTime(Date.now() + 10 * 60_000)
    await elapse(0.25)
    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(30)
    await elapse(0.25)
    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(45)

    vi.setSystemTime(Date.now() - 10 * 60_000)
    await elapse(0.25)
    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(45)
    await elapse(0.25)
    expect(reminders.getDay(date)?.totalActiveSeconds).toBe(60)
  })

  it('leaves unmeasured totals absent in older daily records', async () => {
    const { reminders, diary } = start()
    const earlierDate = localDateKey(new Date(2026, 11, 4))
    const date = localDateKey()
    const legacy: WellnessDay = {
      longestActiveSeconds: 150,
      reminders: {
        water: { prompted: 0, done: 0, skipped: 0 },
        sit: { prompted: 1, done: 1, skipped: 0 },
        eye: { prompted: 0, done: 0, skipped: 0 }
      }
    }
    diary.set('days', { [earlierDate]: legacy, [date]: legacy })
    expect(reminders.getDay(date)?.totalActiveSeconds).toBeUndefined()
    await elapse(0.5)
    expect(reminders.getDay(date)).toMatchObject({ longestActiveSeconds: 150, totalActiveSeconds: 30 })
    expect(reminders.getDay(earlierDate)).toEqual(legacy)
  })
})
