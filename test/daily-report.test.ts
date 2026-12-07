import { expect, it, vi } from 'vitest'
import type { CampusAndroidUsageDay, CampusAndroidUsageReport } from '../src/shared/screenTime'
import type { WellnessDay } from '../src/shared/wellness'
import { buildDailyReport } from '../src/main/dailyReport'
import type { AppStores } from '../src/main/store'

function mockStores(content: { stats?: Record<string, unknown>; screenTime?: Record<string, unknown>; water?: Record<string, unknown> } = {}): AppStores {
  const store = (data: Record<string, unknown> = {}) => ({ get: (key: string) => data[key] })
  return { stats: store(content.stats), screenTime: store(content.screenTime), water: store(content.water) } as AppStores
}

const missingUsage: CampusAndroidUsageDay = { state: 'live', report: null, message: '' }
const sharedPackage = 'com.example.reader'
const wellDay = (seconds?: number): WellnessDay => ({
  longestActiveSeconds: 0,
  totalActiveSeconds: seconds,
  reminders: {
    water: { prompted: 1, done: 0, skipped: 0 },
    sit: { prompted: 0, done: 0, skipped: 0 },
    eye: { prompted: 0, done: 0, skipped: 0 }
  }
})

const status = (endpoint: string): ReturnType<Parameters<typeof buildDailyReport>[3]['getStatus']> => ({
  endpoint, state: endpoint ? 'connected' : 'unconfigured', pending: false, message: ''
})

const campusReport: CampusAndroidUsageReport = {
  deviceId: 'device-identifier-not-exported', deviceName: 'device-name-not-exported', capturedAt: 700,
  totalMinutes: 51,
  apps: [{ package: sharedPackage, label: '阅读器', seconds: 220 }, { package: 'com.example.no.label', label: 'com.example.no.label', seconds: 34 }]
}

it('按本地自然日汇总原有统计和安卓来源，输出无设备、应用包及任务标识', async () => {
  const stores = mockStores({
    stats: {
      days: {
        '2025-03-04': { focusMinutes: 0, pomodoros: 0 },
        '2025-03-09': { focusMinutes: 50, pomodoros: 2 }
      },
      sessions: [{
        id: 'session-not-exported', startAt: new Date('2025-03-09T10:00:00').getTime(),
        minutes: 25, completed: true, targetName: 'task-title-not-exported', source: 'campus'
      }]
    },
    screenTime: { days: {
      '2025-03-07': {
        android: { minutes: 75, source: 'android-usage', recordedAt: 123 },
        androidAppsReport: { uid: 1, receivedAt: 123, apps: [{ package: sharedPackage, label: '旧名', seconds: 60 }] }
      },
      '2025-03-09': {
        android: { minutes: 99, source: 'manual', recordedAt: 123 },
        androidAppsReport: { uid: 2, receivedAt: 124, apps: [{ package: sharedPackage, label: '不应计入', seconds: 2000 }] }
      }
    } },
    water: { days: { '2025-03-04': 0, '2025-03-09': 3 } }
  })
  const campus = {
    getStatus: () => status('https://sync.example.test'),
    getAndroidUsage: vi.fn(async (key: string): Promise<CampusAndroidUsageDay> => {
      if (key === '2025-03-09') return { state: 'offline', report: campusReport, message: 'connection details' }
      if (key === '2025-03-10') return { state: 'live', report: { ...campusReport, totalMinutes: 0, apps: [] }, message: '' }
      return missingUsage
    })
  }
  const getDay = (date: string) => date === '2025-03-04' ? wellDay(0)
    : date === '2025-03-09' ? { ...wellDay(312), rawEvents: ['not-exported'] } : null
  const report = await buildDailyReport({ endDate: '2025-03-10', days: 7 }, stores, { getDay }, campus)
  expect(report.startDate).toBe('2025-03-04')
  expect(report.endDate).toBe('2025-03-10')
  expect(report.days.map((day) => day.date)).toEqual(['04', '05', '06', '07', '08', '09', '10'].map((day) => `2025-03-${day}`))
  expect(report.days[0]).toMatchObject({ windowsActiveSeconds: 0, focus: { minutes: 0, sessions: 0 }, waterCups: 0 })
  expect(report.days[1]).toMatchObject({ windowsActiveSeconds: null, focus: null, waterCups: null, reminders: null,
    android: { totalMinutes: null, totalSource: null, apps: null, appsSource: null } })
  expect(report.days[3].android).toEqual({
    totalMinutes: 75, totalSource: 'android-usage', apps: [{ label: '旧名', seconds: 60 }], appsSource: 'legacy'
  })
  expect(report.days[5].android).toMatchObject({ totalMinutes: 51, totalSource: 'campus-cached', appsSource: 'campus-cached' })
  expect(report.days[6].android).toEqual({ totalMinutes: 0, totalSource: 'campus-live', apps: [], appsSource: 'campus-live' })
  expect(report.totals).toEqual({
    windows: { seconds: 312, recordedDays: 2 },
    focus: { minutes: 50, sessions: 2, recordedDays: 2 },
    android: { minutes: 126, recordedDays: 3, appRecordedDays: 3, topApps: [
      { label: '阅读器', seconds: 280 }, { label: '未命名应用', seconds: 34 }
    ] }
  })
  const serialized = JSON.stringify(report)
  expect(serialized).not.toMatch(/com\.example|not-exported|connection details|recordedAt|receivedAt|capturedAt|不应计入/)
})

it('只接受指定范围，未配置校园同步时按本机记录直接生成', async () => {
  const campus = { getStatus: () => status(''), getAndroidUsage: vi.fn() }
  const wellness = { getDay: () => null }
  const stores = mockStores()
  for (const request of [{ endDate: '2025-02-29', days: 1 }, { endDate: '2025-03-10', days: 3 },
    { endDate: '2099-01-01', days: 1 }, { endDate: '2025-03-10', days: '1' }]) {
    await expect(buildDailyReport(request, stores, wellness, campus)).rejects.toThrow('请选择')
  }
  const report = await buildDailyReport({ endDate: '2025-03-10', days: 1 }, stores, wellness, campus)
  expect(report.startDate).toBe(report.endDate)
  expect(report.days).toHaveLength(1)
  expect(campus.getAndroidUsage).not.toHaveBeenCalled()
})

it('30 天报告的校内读取并发有上限，取消后不再发起其他日期请求', async () => {
  const stores = mockStores()
  const wellness = { getDay: () => null }
  const request = { endDate: '2025-03-10', days: 30 }
  let running = 0
  let peak = 0
  const campus = {
    getStatus: () => status('https://sync.example.test'),
    getAndroidUsage: vi.fn(async () => {
      peak = Math.max(peak, ++running)
      await Promise.resolve()
      running--
      return missingUsage
    })
  }
  const report = await buildDailyReport(request, stores, wellness, campus)
  expect(report.startDate).toBe('2025-02-09')
  expect(report.days).toHaveLength(30)
  expect(campus.getAndroidUsage).toHaveBeenCalledTimes(30)
  expect(peak).toBe(5)

  const waiting: Array<(usage: CampusAndroidUsageDay) => void> = []
  campus.getAndroidUsage.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)))
  campus.getAndroidUsage.mockClear()
  const controller = new AbortController()
  const pending = buildDailyReport(request, stores, wellness, campus, controller.signal)
  expect(waiting).toHaveLength(5)
  controller.abort()
  for (const settle of waiting) settle(missingUsage)
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(campus.getAndroidUsage).toHaveBeenCalledTimes(5)
})
