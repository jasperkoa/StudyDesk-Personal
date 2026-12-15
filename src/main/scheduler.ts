import type { JsonStore } from './store'
import { localDateKey } from './time'
import { isValidScheduleTime, scheduleAlarmsOn, type ScheduleRange } from '../shared/scheduleRange'

interface ScheduleItem extends ScheduleRange {
  id: string
  title: string
  location?: string
}

type ReadStore = Pick<JsonStore<Record<string, unknown>>, 'get'>

/**
 * 正常轮询间隔是 10 秒。主进程偶发被系统任务短暂阻塞时，补偿刚跨过的整分钟，
 * 既避免漏铃，也不会在电脑恢复很久后补播过期提醒。
 */
const BELL_CATCH_UP_WINDOW_MS = 90_000

/**
 * 每 10 秒检查日程起止时间。每个起止时间只响铃、通知一次。
 */
export class BellScheduler {
  private timer: NodeJS.Timeout | null = null
  private fired = new Set<string>()
  private lastDay = ''
  private lastCheckAt: number | null = null

  constructor(
    private readonly settings: ReadStore,
    private readonly schedules: ReadStore,
    private readonly broadcast: (channel: string, ...args: unknown[]) => void,
    private readonly notify: (title: string, body: string) => void
  ) {}

  start(): void {
    this.clear()
    this.timer = setInterval(() => this.check(), 10000)
    this.check()
  }

  reload(): void {
    // 更换日程内容后不补播已错过的时间，同一分钟内也不重复通知。
    this.lastCheckAt = null
  }

  /** 退出时停掉轮询；与其它常驻模块保持同名接口 */
  stop(): void {
    this.clear()
  }

  private check(): void {
    const now = new Date()
    const nowAt = now.getTime()
    const dayKey = localDateKey(now)
    const since = this.lastCheckAt !== null && nowAt > this.lastCheckAt && nowAt - this.lastCheckAt <= BELL_CATCH_UP_WINDOW_MS
      ? this.lastCheckAt
      : null
    const checkDays = new Set([dayKey])
    if (since !== null) checkDays.add(localDateKey(new Date(since)))

    if (dayKey !== this.lastDay) {
      for (const key of this.fired) {
        if (!checkDays.has(key.slice(0, 10))) this.fired.delete(key)
      }
      this.lastDay = dayKey
    }

    const pad = (n: number): string => String(n).padStart(2, '0')
    const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`
    const isDue = (date: string, time: string): boolean => {
      if (!checkDays.has(date)) return false
      if (date === dayKey && time === hm) return true
      if (since === null) return false
      const target = new Date(`${date}T${time}:00`).getTime()
      return target > since && target <= nowAt
    }
    const alarmDays = [...checkDays].sort()
    const schedules = (this.schedules.get('items') as ScheduleItem[]) || []
    for (const item of schedules) {
      if (
        !item ||
        item.allDay ||
        typeof item.id !== 'string' ||
        typeof item.title !== 'string' ||
        !isValidScheduleTime(item.start) ||
        !isValidScheduleTime(item.end)
      ) continue
      for (const alarmDay of alarmDays) {
        for (const { start, end } of scheduleAlarmsOn(item, alarmDay)) {
          if (start && isDue(alarmDay, start)) this.fireSchedule(item, 'start', alarmDay, start)
          if (end && isDue(alarmDay, end)) this.fireSchedule(item, 'end', alarmDay, end)
        }
      }
    }

    this.lastCheckAt = nowAt
  }

  private fireSchedule(item: ScheduleItem, kind: 'start' | 'end', dayKey: string, time: string): void {
    const key = `${dayKey}:${item.id}:${kind}:${time}`
    if (this.fired.has(key)) return
    this.fired.add(key)
    if ((this.settings.get('bell') as { enabled?: boolean } | undefined)?.enabled) {
      this.broadcast('bell:ring', kind === 'start' ? 'on' : 'off')
    }
    const label = item.location ? `${item.title} · ${item.location}` : item.title
    this.notify(kind === 'start' ? '日程开始提醒' : '日程结束提醒', label)
  }

  private clear(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
