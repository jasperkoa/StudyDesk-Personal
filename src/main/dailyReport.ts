import type { DailyReport, DailyReportApp, DailyReportDay, DailyReportRequest } from '../shared/dailyReport'
import type { AndroidAppUsage, CampusAndroidUsageDay } from '../shared/screenTime'
import type { WellnessDay, WellnessKind } from '../shared/wellness'
import type { CampusFocusClient } from './campusFocus'
import { dayTotals, type DayTotals, type FocusSession } from './focusStats'
import { isValidDateKey } from './schedulePdf'
import { getScreenTimeDay } from './screenTime'
import type { AppStores } from './store'
import { localDateKey } from './time'
import type { WellnessReminder } from './wellness'

const MAX_CAMPUS_READS = 5
const MAX_TOP_APPS = 10

function reportDates(request: unknown): Date[] {
  const { endDate, days } = (request ?? {}) as Partial<DailyReportRequest>
  if (!isValidDateKey(endDate) || endDate > localDateKey() || (days !== 1 && days !== 7 && days !== 30)) {
    throw new Error('请选择今天或以前的有效日期，以及 1 天、7 天或 30 天的范围。')
  }
  const end = new Date(`${endDate}T12:00:00`)
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(end)
    date.setDate(end.getDate() + index - days + 1)
    return date
  })
}

function appLabel(app: AndroidAppUsage): string {
  const label = app.label.trim()
  return label && label !== app.package ? label : '未命名应用'
}

function sortApps(apps: DailyReportApp[]): DailyReportApp[] {
  return apps.sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label, 'zh-CN'))
}

function copyReminders(reminders: WellnessDay['reminders']): WellnessDay['reminders'] {
  const copy = (kind: WellnessKind) => {
    const { prompted, done, skipped } = reminders[kind]
    return { prompted, done, skipped }
  }
  return { water: copy('water'), sit: copy('sit'), eye: copy('eye') }
}

export async function buildDailyReport(
  request: unknown,
  stores: AppStores,
  wellness: Pick<WellnessReminder, 'getDay'>,
  campus: Pick<CampusFocusClient, 'getAndroidUsage' | 'getStatus'>,
  signal?: AbortSignal
): Promise<DailyReport> {
  signal?.throwIfAborted()
  const dates = reportDates(request)
  const keys = dates.map((date) => localDateKey(date).padStart(10, '0'))
  if (!isValidDateKey(keys[0])) throw new Error('起始日期超出可选范围。')
  const focusByDay = (stores.stats.get('days') as Record<string, DayTotals> | undefined) ?? {}
  const rawSessions = stores.stats.get('sessions')
  const sessionDates = new Set(Array.isArray(rawSessions)
    ? (rawSessions as FocusSession[]).map((session) => localDateKey(new Date(session.startAt)))
    : [])
  const waterByDay = (stores.water.get('days') as Record<string, number> | undefined) ?? {}
  const local = keys.map((key, index) => {
    const activity = wellness.getDay(key)
    const focus = Object.hasOwn(focusByDay, key) || sessionDates.has(key) ? dayTotals(stores.stats, dates[index].getTime()) : null
    return {
      date: key,
      windowsActiveSeconds: activity?.totalActiveSeconds ?? null,
      focus: focus ? { minutes: focus.focusMinutes, sessions: focus.pomodoros } : null,
      waterCups: waterByDay[key] ?? null,
      reminders: activity ? copyReminders(activity.reminders) : null,
      phone: getScreenTimeDay(stores.screenTime, key)
    }
  })

  const campusUsage: Array<CampusAndroidUsageDay | undefined> = []
  if (campus.getStatus().endpoint) {
    let next = 0
    await Promise.all(Array.from({ length: Math.min(MAX_CAMPUS_READS, keys.length) }, async () => {
      while (next < keys.length) {
        signal?.throwIfAborted()
        const index = next++
        campusUsage[index] = await campus.getAndroidUsage(keys[index], stores.screenTime)
      }
    }))
  }
  signal?.throwIfAborted()

  const appTotals = new Map<string, DailyReportApp>()
  const totals: DailyReport['totals'] = {
    windows: { seconds: 0, recordedDays: 0 },
    focus: { minutes: 0, sessions: 0, recordedDays: 0 },
    android: { minutes: 0, recordedDays: 0, appRecordedDays: 0, topApps: [] }
  }
  const days = local.map(({ phone, ...day }, index): DailyReportDay => {
    if (day.windowsActiveSeconds !== null) {
      totals.windows.seconds += day.windowsActiveSeconds
      totals.windows.recordedDays++
    }
    if (day.focus) {
      totals.focus.minutes += day.focus.minutes
      totals.focus.sessions += day.focus.sessions
      totals.focus.recordedDays++
    }

    const usage = campusUsage[index]
    const campusReport = usage?.report
    const campusSource = usage?.state === 'offline' ? 'campus-cached' : 'campus-live'
    const totalMinutes = campusReport?.totalMinutes ?? phone.android?.minutes ?? null
    const appRows = campusReport?.apps ?? phone.androidApps
    const apps = appRows?.map((app) => {
      const row = { label: appLabel(app), seconds: app.seconds }
      const prior = appTotals.get(app.package)
      appTotals.set(app.package, { label: row.label, seconds: row.seconds + (prior?.seconds ?? 0) })
      return row
    }) ?? null

    if (totalMinutes !== null) {
      totals.android.minutes += totalMinutes
      totals.android.recordedDays++
    }
    if (apps) totals.android.appRecordedDays++
    return {
      ...day,
      android: {
        totalMinutes,
        totalSource: campusReport ? campusSource : phone.android?.source ?? null,
        apps: apps && sortApps(apps),
        appsSource: campusReport ? campusSource : apps ? 'legacy' : null
      }
    }
  })

  totals.android.topApps = sortApps([...appTotals.values()]).slice(0, MAX_TOP_APPS)
  return { startDate: keys[0], endDate: keys[keys.length - 1], days, totals }
}
