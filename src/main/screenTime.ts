import type { AndroidAppUsage, ScreenDevice, ScreenTimeDay } from '../shared/screenTime'
import { isValidDateKey } from './schedulePdf'
import type { JsonStore } from './store'
import { localDateKey } from './time'

type Store = Pick<JsonStore<Record<string, unknown>>, 'get' | 'set' | 'healthy'>
type StoredScreenTimeDay = ScreenTimeDay & { androidAppsReport?: { apps: AndroidAppUsage[] } }

function storedDays(store: Store): Record<string, StoredScreenTimeDay> {
  return (store.get('days') as Record<string, StoredScreenTimeDay> | undefined) ?? {}
}

function screenTimeDay({ androidAppsReport, ...day }: StoredScreenTimeDay): ScreenTimeDay {
  // Old imported app history was stored with its delivery metadata.
  return androidAppsReport ? { ...day, androidApps: androidAppsReport.apps } : day
}

export function getScreenTimeDay(store: Store, date: string): ScreenTimeDay {
  if (!isValidDateKey(date)) throw new Error('无效日期')
  return screenTimeDay(storedDays(store)[date] ?? {})
}

export function saveScreenTime(store: Store, date: string, device: ScreenDevice, minutes: number): ScreenTimeDay {
  if ((device !== 'iphone' && device !== 'android') ||
    !Number.isInteger(minutes) || minutes < 0 || minutes > 25 * 60) {
    throw new Error('请输入有效的单日屏幕使用时间')
  }
  if (!isValidDateKey(date)) throw new Error('无效日期')
  if (date > localDateKey()) throw new Error('请选择今天或以前的日期')
  const days = storedDays(store)
  const updated: StoredScreenTimeDay = { ...days[date], [device]: { minutes, source: 'manual', recordedAt: Date.now() } }
  store.set('days', { ...days, [date]: updated })
  if (!store.healthy) throw new Error('未能保存屏幕使用时间')
  return screenTimeDay(updated)
}
