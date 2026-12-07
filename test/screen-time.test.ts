import { describe, expect, it } from 'vitest'
import { getScreenTimeDay, saveScreenTime } from '../src/main/screenTime'
import { parseScreenTimeText } from '../src/shared/screenTime'

function memoryStore(initial: Record<string, unknown> = {}) {
  let values = { ...initial }
  return {
    healthy: true,
    get: (key: string) => values[key],
    set: (key: string, value: unknown) => { values = { ...values, [key]: value } }
  }
}

describe('本机屏幕使用记录', () => {
  const day = '2025-12-05'

  it('保留旧版导入的设备用量、安卓专注和应用明细，手动录入只修改指定手机', () => {
    const app = { package: 'com.example.reader', label: '阅读器', seconds: 73 }
    const android = { minutes: 75, source: 'android-usage', recordedAt: 123 }
    const androidFocus = { minutes: 25, sessions: 1 }
    const stored = { android, androidFocus, androidAppsReport: { apps: [app], receivedAt: 456, uid: 1 } }
    const store = memoryStore({ days: { [day]: stored } })
    expect(getScreenTimeDay(store, day)).toEqual({ android, androidFocus, androidApps: [app] })
    expect(saveScreenTime(store, day, 'iphone', 90)).toEqual({
      android, androidFocus, androidApps: [app], iphone: { minutes: 90, source: 'manual', recordedAt: expect.any(Number) }
    })
    expect(store.get('days')).toMatchObject({ [day]: stored })
    expect(getScreenTimeDay(store, '2025-12-04')).toEqual({})
  })

  it('同一日期的手动记录可独立更新到零', () => {
    const store = memoryStore()
    saveScreenTime(store, day, 'iphone', 90)
    saveScreenTime(store, day, 'android', 75)
    saveScreenTime(store, day, 'iphone', 0)
    expect(getScreenTimeDay(store, day)).toEqual({
      iphone: { minutes: 0, source: 'manual', recordedAt: expect.any(Number) },
      android: { minutes: 75, source: 'manual', recordedAt: expect.any(Number) }
    })
    expect(() => saveScreenTime(store, day, 'iphone', -1)).toThrow()
    expect(() => getScreenTimeDay(store, '2025-02-29')).toThrow()
  })

  it('解析粘贴的时长，拒绝包含多个时长或时钟时间的字符串', () => {
    expect(parseScreenTimeText('２ 小時\n１５ 分鐘')).toBe(135)
    expect(parseScreenTimeText('1 hr 7 min')).toBe(67)
    expect(parseScreenTimeText('75分钟')).toBe(75)
    expect(parseScreenTimeText('0 min')).toBe(0)
    expect(parseScreenTimeText('9:04')).toBeUndefined()
    expect(parseScreenTimeText('2小时 60分钟')).toBeUndefined()
    expect(parseScreenTimeText('屏幕使用时间 2小时 15分钟 娱乐 45分钟')).toBeUndefined()
  })
})
