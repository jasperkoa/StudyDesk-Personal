export type ScreenDevice = 'iphone' | 'android'
export type ScreenTimeSource = 'manual' | 'android-interactive' | 'remote-system' | 'android-usage'

export interface ScreenTimeEntry {
  minutes: number
  source: ScreenTimeSource
  recordedAt: number
}

export interface AndroidFocusDay {
  minutes: number
  sessions: number
}

export interface AndroidAppUsage {
  package: string
  label: string
  seconds: number
}

export interface CampusAndroidUsageReport {
  deviceId: string
  deviceName: string
  capturedAt: number
  totalMinutes: number
  apps: AndroidAppUsage[]
}

export interface CampusAndroidUsageDay {
  state: 'unconfigured' | 'live' | 'offline'
  report: CampusAndroidUsageReport | null
  message: string
}

export type ScreenTimeDay = Partial<Record<ScreenDevice, ScreenTimeEntry>> & {
  androidFocus?: AndroidFocusDay
  androidApps?: AndroidAppUsage[]
}

export function parseScreenTimeText(text: string): number | undefined {
  const value = text.normalize('NFKC').trim()
  const match = /^(?:(\d{1,2})\s*(?:小时|小時|hours?|hrs?|h)\s*)?(?:(\d{1,4})\s*(?:分钟|分鐘|分|minutes?|mins?|m))?$/i.exec(value)
  if (!match || (!match[1] && !match[2])) return
  const hours = Number(match[1] ?? 0)
  const minutes = Number(match[2] ?? 0)
  const total = hours * 60 + minutes
  if ((match[1] && minutes >= 60) || total > 25 * 60) return
  return total
}
