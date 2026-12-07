import type { ScreenTimeSource } from './screenTime'
import type { WellnessDay } from './wellness'

export interface DailyReportRequest {
  endDate: string
  days: 1 | 7 | 30
}

export interface DailyReportApp {
  label: string
  seconds: number
}

type CampusUsageSource = 'campus-live' | 'campus-cached'

export interface DailyReportDay {
  date: string
  windowsActiveSeconds: number | null
  focus: { minutes: number; sessions: number } | null
  waterCups: number | null
  reminders: WellnessDay['reminders'] | null
  android: {
    totalMinutes: number | null
    totalSource: ScreenTimeSource | CampusUsageSource | null
    apps: DailyReportApp[] | null
    appsSource: 'legacy' | CampusUsageSource | null
  }
}

export interface DailyReport {
  startDate: string
  endDate: string
  days: DailyReportDay[]
  totals: {
    windows: { seconds: number; recordedDays: number }
    focus: { minutes: number; sessions: number; recordedDays: number }
    android: { minutes: number; recordedDays: number; appRecordedDays: number; topApps: DailyReportApp[] }
  }
}

export type DailyReportAnalysisResult =
  | { status: 'complete'; startDate: string; endDate: string; text: string }
  | { status: 'cancelled' }
