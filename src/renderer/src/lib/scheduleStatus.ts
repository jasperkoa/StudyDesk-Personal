import { isValidScheduleTime, scheduleEndDate, scheduleOccurrencesOn, scheduleTimesOn } from '../../../shared/scheduleRange'
import type { ScheduleItem } from '../types'
import { dateKey } from './reviewSchedule'

export function scheduleDayEntries(items: readonly ScheduleItem[], day: string) {
  return items
    .flatMap((item) => scheduleOccurrencesOn(item, day))
    .map((item) => ({
      item,
      key: `${item.id}:${item.date}:${item.start}`,
      ...scheduleTimesOn(item, day)
    }))
    .sort((a, b) => Number(a.item.allDay) - Number(b.item.allDay)
      || a.item.date.localeCompare(b.item.date) || a.item.start.localeCompare(b.item.start))
}

export function timedScheduleStatus(items: readonly ScheduleItem[], now: string) {
  const today = scheduleDayEntries(items, now.slice(0, 10))
  let current: ScheduleItem | null = null
  let currentEndAt: number | null = null
  let next: ScheduleItem | null = null
  for (const { item } of today) {
    if (item.allDay || !isValidScheduleTime(item.start) || !isValidScheduleTime(item.end)) continue
    const start = `${item.date}T${item.start}`
    const end = `${scheduleEndDate(item)}T${item.end}`
    if (end <= start) continue
    if (start > now) {
      next = item
      break
    }
    if (!current && now < end) {
      current = item
      currentEndAt = new Date(`${end}:00`).getTime()
    }
  }
  return { today, current, currentEndAt, next }
}

export function scheduleCountdown(item: ScheduleItem, now: Date): string {
  const startTime = (entry: ScheduleItem) => new Date(`${entry.date}T${entry.start}:00`).getTime()
  let startAt = startTime(item)
  if (startAt < now.getTime() && item.repeat && item.repeat !== 'none') {
    const upcoming = scheduleOccurrencesOn(item, dateKey(now)).find((entry) => startTime(entry) >= now.getTime())
    if (upcoming) startAt = startTime(upcoming)
  }
  const minutes = Math.max(0, Math.ceil((startAt - now.getTime()) / 60_000))
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  if (hours) return `${hours} 小时 ${remainingMinutes} 分`
  return `${remainingMinutes} 分钟`
}
