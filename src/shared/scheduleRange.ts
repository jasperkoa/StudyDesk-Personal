export interface ScheduleRange {
  date: string
  endDate?: string
  start: string
  end: string
  allDay?: boolean
}

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function isValidScheduleTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function scheduleEndDate(item: Pick<ScheduleRange, 'date' | 'endDate'>): string {
  return isValidDateKey(item.endDate) && item.endDate >= item.date ? item.endDate : item.date
}

export function scheduleOccursOn(item: ScheduleRange, day: string): boolean {
  const endDate = scheduleEndDate(item)
  if (day < item.date || day > endDate) return false
  return item.allDay || day === item.date || day < endDate || item.end !== '00:00'
}

export function scheduleTimesOn(item: ScheduleRange, day: string): { start: string; end: string } {
  return {
    start: item.allDay || day === item.date ? item.start : '00:00',
    end: item.allDay || day === scheduleEndDate(item) ? item.end : '24:00'
  }
}
