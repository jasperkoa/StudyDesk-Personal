import { WELLNESS_KINDS, type WellnessAction, type WellnessDay, type WellnessKind } from '../shared/wellness'
import type { StatsStoreLike } from './focusStats'
import { localDateKey } from './time'

const MINUTE = 60_000
const SAMPLE_INTERVAL = 15_000
const IDLE_GAP = 5 * MINUTE

const MESSAGES: Record<WellnessKind, [title: string, body: string]> = {
  water: ['喝水提醒', '喝完后记一杯。点击打开每日总结。'],
  sit: ['起身活动', '离开桌面走一走。点击打开每日总结。'],
  eye: ['护眼提醒', '离开屏幕，远眺 20 秒。点击打开每日总结。']
}

function emptyDay(): WellnessDay {
  return {
    longestActiveSeconds: 0,
    reminders: {
      water: { prompted: 0, done: 0, skipped: 0 },
      sit: { prompted: 0, done: 0, skipped: 0 },
      eye: { prompted: 0, done: 0, skipped: 0 }
    }
  }
}

export class WellnessReminder {
  private timer: ReturnType<typeof setInterval> | undefined
  private readonly pending = new Set<WellnessKind>()
  private readonly paused = new Set<'lock' | 'suspend'>()
  private intervals = { water: 0, sit: 0, eye: 0 }
  private next = { water: Infinity, sit: Infinity, eye: Infinity }
  private date = ''
  private activeSince: number | null = null
  private lastInput: number | null = null
  private lastSample: number | null = null
  private longest = 0
  private totalActiveMillis = 0
  private activityStartsAt: number | null = null
  private activityLastInput: number | null = null

  constructor(
    private readonly settings: StatsStoreLike,
    private readonly diary: StatsStoreLike,
    private readonly water: StatsStoreLike,
    private readonly idleSeconds: () => number,
    private readonly notify: (title: string, body: string) => void,
    private readonly changed: () => void,
    private readonly now: () => number = Date.now
  ) {}

  start(): void {
    this.rollover(this.now())
    this.reload()
    this.poll()
    this.timer = setInterval(() => this.poll(), SAMPLE_INTERVAL)
  }

  stop(): void {
    clearInterval(this.timer)
    this.endActivePeriod()
  }

  reload(): void {
    const water = this.settings.get('water') as { enabled?: boolean; intervalMin?: number } | undefined
    const health = this.settings.get('health') as {
      sitEnabled?: boolean
      sitIntervalMin?: number
      eyeEnabled?: boolean
      eyeIntervalMin?: number
    } | undefined
    const intervals = {
      water: water?.enabled ? (water.intervalMin || 60) * MINUTE : 0,
      sit: health?.sitEnabled ? (health.sitIntervalMin || 45) * MINUTE : 0,
      eye: health?.eyeEnabled ? (health.eyeIntervalMin || 20) * MINUTE : 0
    }
    for (const kind of WELLNESS_KINDS) {
      if (intervals[kind] === this.intervals[kind]) continue
      if (!intervals[kind]) this.pending.delete(kind)
      this.intervals[kind] = intervals[kind]
      this.schedule(kind, this.now())
    }
    this.changed()
  }

  pause(reason: 'lock' | 'suspend'): void {
    this.paused.add(reason)
    this.endActivePeriod()
  }

  resume(reason: 'lock' | 'suspend'): void {
    this.paused.delete(reason)
    this.poll()
  }

  getDay(date: string): WellnessDay | null {
    let current: WellnessDay | undefined = this.days()[date]
    if (date === this.date && (this.longest > 0 || this.totalActiveMillis >= 1000)) {
      current = this.withActivity(current ?? emptyDay())
    }
    if (!current) return null
    return {
      ...current,
      reminders: {
        ...current.reminders,
        water: { ...current.reminders.water, done: this.waterDays()[date] ?? 0 }
      }
    }
  }

  getPending(): WellnessKind[] {
    this.rollover(this.now())
    return WELLNESS_KINDS.filter((kind) => this.pending.has(kind))
  }

  adjustWater(delta: 1 | -1): Record<string, number> {
    const now = this.now()
    this.rollover(now)
    const days = this.waterDays()
    const cups = Math.max(0, (days[this.date] ?? 0) + delta)
    const updated = { ...days, [this.date]: cups }
    this.water.set('days', updated)
    if (delta === 1) {
      this.pending.delete('water')
      this.schedule('water', now)
    }
    this.saveActivity(1)
    this.changed()
    return updated
  }

  act(kind: WellnessKind, action: WellnessAction): void {
    const now = this.now()
    this.rollover(now)
    if (action !== 'done' && !this.pending.has(kind)) return
    if (action === 'done' && kind === 'water') {
      this.adjustWater(1)
      return
    }
    this.pending.delete(kind)
    this.schedule(kind, now, action === 'snooze' ? 5 * MINUTE : this.intervals[kind])
    if (action === 'snooze') this.saveActivity(1)
    if (action === 'skip') this.record(kind, 'skipped')
    if (action === 'done') {
      this.record(kind, 'done')
      if (kind === 'sit') this.endActivePeriod(true)
    }
    this.changed()
  }

  private poll(): void {
    const now = this.now()
    this.rollover(now)
    if (this.paused.size) return
    const idle = this.idleSeconds() * 1000
    if (idle >= IDLE_GAP) {
      this.endActivePeriod()
      return
    }
    const inputAt = now - idle
    const discontinuity = this.lastSample !== null && (now < this.lastSample || now - this.lastSample > 3 * SAMPLE_INTERVAL)
    const missedIdle = this.lastInput !== null && inputAt - this.lastInput >= IDLE_GAP
    if (discontinuity || missedIdle) this.endActivePeriod()
    if (this.activeSince === null) {
      this.activeSince = now
      this.schedule('sit', now)
      this.schedule('eye', now)
    }
    this.lastInput = inputAt
    this.lastSample = now
    this.longest = Math.max(this.longest, Math.floor((inputAt - this.activeSince) / 1000))
    this.trackActivity(now, inputAt)
    let changed = this.saveActivity(60)
    for (const kind of WELLNESS_KINDS) {
      if (now < this.next[kind] || this.pending.has(kind)) continue
      this.record(kind, 'prompted')
      this.pending.add(kind)
      this.notify(...MESSAGES[kind])
      changed = true
    }
    if (changed) this.changed()
  }

  private trackActivity(now: number, inputAt: number): void {
    this.activityStartsAt ??= now
    if (inputAt < this.activityStartsAt) return
    if (this.activityLastInput !== null) {
      // A repeated input timestamp gives no evidence of further activity.
      if (inputAt <= this.activityLastInput) return
      this.totalActiveMillis += inputAt - this.activityLastInput
    }
    this.activityLastInput = inputAt
  }

  private schedule(kind: WellnessKind, at: number, interval = this.intervals[kind]): void {
    this.next[kind] = interval ? at + interval : Infinity
  }

  private rollover(at: number): void {
    const date = localDateKey(new Date(at))
    if (date === this.date) return
    this.endActivePeriod()
    this.date = date
    this.longest = 0
    this.totalActiveMillis = (this.days()[date]?.totalActiveSeconds ?? 0) * 1000
    this.pending.clear()
    for (const kind of WELLNESS_KINDS) this.schedule(kind, at)
  }

  private endActivePeriod(preserveSamples = false): void {
    this.activeSince = null
    if (!preserveSamples) {
      this.lastInput = null
      this.lastSample = null
      this.activityStartsAt = null
      this.activityLastInput = null
    }
    this.saveActivity(1)
  }

  private withActivity(day: WellnessDay): WellnessDay {
    const totalActiveSeconds = Math.floor(this.totalActiveMillis / 1000)
    return {
      ...day,
      longestActiveSeconds: Math.max(day.longestActiveSeconds, this.longest),
      ...(totalActiveSeconds > (day.totalActiveSeconds ?? 0) ? { totalActiveSeconds } : {})
    }
  }

  private saveActivity(step: number): boolean {
    const days = this.days()
    const day = days[this.date] ?? emptyDay()
    const updated = this.withActivity(day)
    const longestIncrease = updated.longestActiveSeconds - day.longestActiveSeconds
    const totalIncrease = (updated.totalActiveSeconds ?? 0) - (day.totalActiveSeconds ?? 0)
    if (longestIncrease < step && totalIncrease < step) return false
    this.diary.set('days', { ...days, [this.date]: updated })
    return true
  }

  private record(kind: WellnessKind, field: 'prompted' | 'done' | 'skipped'): void {
    const days = this.days()
    const day = days[this.date] ?? emptyDay()
    this.diary.set('days', {
      ...days,
      [this.date]: {
        ...this.withActivity(day),
        reminders: {
          ...day.reminders,
          [kind]: { ...day.reminders[kind], [field]: day.reminders[kind][field] + 1 }
        }
      }
    })
  }

  private days(): Record<string, WellnessDay> {
    return (this.diary.get('days') as Record<string, WellnessDay> | undefined) ?? {}
  }

  private waterDays(): Record<string, number> {
    return (this.water.get('days') as Record<string, number> | undefined) ?? {}
  }
}
