export interface ScheduleRange {
  date: string
  endDate?: string
  start: string
  end: string
  allDay?: boolean
  repeat?: ScheduleRepeatMode
  repeatInterval?: number
  repeatForever?: boolean
}

export const SCHEDULE_REPEATS = [
  { value: 'none', label: '不重复', unit: '' },
  { value: 'minutely', label: '每分钟', unit: '分钟' },
  { value: 'hourly', label: '每小时', unit: '小时' },
  { value: 'daily', label: '每天', unit: '天' },
  { value: 'weekly', label: '每周', unit: '周' },
  { value: 'monthly', label: '每月', unit: '个月' }
] as const

export type ScheduleRepeatMode = typeof SCHEDULE_REPEATS[number]['value']

export function repeatMode(value: unknown): ScheduleRepeatMode {
  return SCHEDULE_REPEATS.find((option) => option.value === value)?.value ?? 'none'
}

export function repeatInterval(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 1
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

const DAY_MS = 86_400_000
const DAY_MINUTES = 1440

// 日期用 UTC 零点做日历运算，时分始终是用户所选的本地钟面时间。
function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(day) + offset * DAY_MS).toISOString().slice(0, 10)
}

function minutes(time: string): number {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

function timeLabel(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

export function repeatDuration(item: Pick<ScheduleRange, 'start' | 'end'>): number {
  return (minutes(item.end) - minutes(item.start) + DAY_MINUTES) % DAY_MINUTES
}

export function repeatStepMinutes(mode: ScheduleRange['repeat'], interval = 1): number {
  if (mode === 'minutely') return repeatInterval(interval)
  if (mode === 'hourly') return repeatInterval(interval) * 60
  return 0
}

// 以查询日零点为原点，负数表示前一天开始的跨夜事项。截止日只限制开始时间。
function timedWindow(item: ScheduleRange, day: string, step: number) {
  if (item.allDay || !isValidDateKey(item.date) || !isValidDateKey(day) || day < item.date
    || !isValidScheduleTime(item.start) || !isValidScheduleTime(item.end)) return null
  const duration = repeatDuration(item)
  if (!duration || duration > step) return null
  const days = (Date.parse(day) - Date.parse(item.date)) / DAY_MS
  const origin = minutes(item.start) - days * DAY_MINUTES
  const first = origin + Math.max(0, Math.ceil((-duration - origin) / step)) * step
  let limit = DAY_MINUTES
  if (item.repeatForever !== true && day > scheduleEndDate(item)) {
    if (shiftDay(day, -1) !== scheduleEndDate(item)) return null
    limit = 0
  }
  return first < limit ? { first, limit, duration } : null
}

function timedOccurrences<T extends ScheduleRange>(item: T, day: string, step: number): T[] {
  const window = timedWindow(item, day, step)
  if (!window) return []
  const { first, limit, duration } = window
  const result: T[] = []
  for (let start = first; start < limit; start += step) {
    const end = start + duration
    result.push({
      ...item,
      date: start < 0 ? shiftDay(day, -1) : day,
      endDate: end >= DAY_MINUTES ? shiftDay(day, 1) : start < 0 ? day : undefined,
      start: timeLabel((start + DAY_MINUTES) % DAY_MINUTES),
      end: timeLabel(end % DAY_MINUTES)
    })
  }
  return result
}

function startsOn<T extends ScheduleRange>(item: T, day: string): T[] {
  if (day < item.date || (item.repeatForever !== true && day > scheduleEndDate(item))) return []
  const interval = repeatInterval(item.repeatInterval)
  const days = (Date.parse(day) - Date.parse(item.date)) / DAY_MS
  if (item.repeat === 'monthly') {
    const [year, month, date] = day.split('-').map(Number)
    const [firstYear, firstMonth, firstDate] = item.date.split('-').map(Number)
    if (date !== firstDate || ((year - firstYear) * 12 + month - firstMonth) % interval !== 0) return []
  } else if (days % (interval * (item.repeat === 'weekly' ? 7 : 1)) !== 0) {
    return []
  }
  const overnight = !item.allDay && item.end < item.start
  return [{ ...item, date: day, endDate: overnight ? shiftDay(day, 1) : undefined }]
}

// 仅展开所查日期附近的实例。截止日期约束开始时间，最后一场可以跨到次日。
function occurrencesTouchingDay<T extends ScheduleRange>(item: T, day: string): T[] {
  const step = repeatStepMinutes(item.repeat, item.repeatInterval)
  if (step) return timedOccurrences(item, day, step)
  if (!isValidDateKey(item.date) || !isValidDateKey(day) || day < item.date) return []
  if (repeatMode(item.repeat) === 'none') return day <= scheduleEndDate(item) ? [item] : []
  if (!item.allDay && (!isValidScheduleTime(item.start) || !isValidScheduleTime(item.end) || item.start === item.end)) return []
  const today = startsOn(item, day)
  if (item.allDay || item.end > item.start || day === item.date) return today
  const overnight = startsOn(item, shiftDay(day, -1)).filter((entry) => entry.endDate === day)
  return overnight.concat(today)
}

export function scheduleOccurrencesOn<T extends ScheduleRange>(item: T, day: string): T[] {
  return occurrencesTouchingDay(item, day).filter((entry) =>
    entry.allDay || entry.date === day || day < scheduleEndDate(entry) || entry.end !== '00:00')
}

// 月视图只需数量，按分钟重复时无需为整月构造数万条实例。
export function scheduleCountOn(item: ScheduleRange, day: string): number {
  const step = repeatStepMinutes(item.repeat, item.repeatInterval)
  if (!step) return scheduleOccurrencesOn(item, day).length
  const window = timedWindow(item, day, step)
  if (!window) return 0
  const { first, limit, duration } = window
  const count = Math.ceil((limit - first) / step)
  return first + duration === 0 ? count - 1 : count
}

export function scheduleOccursOn(item: ScheduleRange, day: string): boolean {
  return scheduleCountOn(item, day) > 0
}

export function scheduleTimesOn(item: ScheduleRange, day: string): { start: string; end: string } {
  return {
    start: item.allDay || day === item.date ? item.start : '00:00',
    end: item.allDay || day === scheduleEndDate(item) ? item.end : '24:00'
  }
}

export function scheduleAlarmsOn(item: ScheduleRange, day: string): { start: string; end: string }[] {
  if (item.allDay) return []
  return occurrencesTouchingDay(item, day).flatMap((entry) => {
    const start = entry.date === day ? entry.start : ''
    const end = scheduleEndDate(entry) === day ? entry.end : ''
    return start || end ? [{ start, end }] : []
  })
}
