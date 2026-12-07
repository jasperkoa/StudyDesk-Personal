import { isValidDateKey, isValidScheduleTime, scheduleEndDate } from '../../../shared/scheduleRange'
import type { ScheduleItem } from '../types'

/** Items are sorted by their original start date and time. */
export function timedScheduleStatus(items: readonly ScheduleItem[], now: string): {
  current: ScheduleItem | null
  currentEndAt: number | null
  next: ScheduleItem | null
} {
  let current: ScheduleItem | null = null
  let currentEndAt: number | null = null
  let next: ScheduleItem | null = null
  for (const item of items) {
    if (item.allDay || !isValidDateKey(item.date) || !isValidScheduleTime(item.start) || !isValidScheduleTime(item.end)) continue
    const start = `${item.date}T${item.start}`
    const end = `${scheduleEndDate(item)}T${item.end}`
    if (end <= start) continue
    if (start > now) {
      if (item.date === now.slice(0, 10)) next = item
      break
    }
    if (!current && now < end) {
      current = item
      currentEndAt = new Date(`${end}:00`).getTime()
    }
  }
  return { current, currentEndAt, next }
}

export function scheduleCountdown(item: ScheduleItem, now: Date): string {
  const startAt = new Date(`${item.date}T${item.start}:00`).getTime()
  const minutes = Math.max(0, Math.ceil((startAt - now.getTime()) / 60_000))
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  if (hours) return `${hours} 小时 ${remainingMinutes} 分`
  return `${remainingMinutes} 分钟`
}
