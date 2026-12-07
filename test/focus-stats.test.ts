import { describe, expect, it } from 'vitest'
import {
  appendSession,
  campusCompletionCursor,
  dayTotals,
  importCampusCompletions,
  nonCampusDayTotals,
  type FocusSession
} from '../src/main/focusStats'

function makeStore(initial: Record<string, unknown> = {}) {
  let data: Record<string, unknown> = { ...initial }
  let writable = true
  return {
    get data() { return data },
    get all() { return data },
    get: (key: string) => data[key],
    set: (key: string, value: unknown) => {
      data[key] = value
    },
    tryReplace: (next: Record<string, unknown>) => {
      if (!writable) return false
      data = next
      return true
    },
    setWritable: (value: boolean) => { writable = value }
  }
}

function session(partial: Partial<FocusSession> & { startAt: number; minutes: number }): FocusSession {
  return {
    id: `s${partial.startAt}`,
    endAt: partial.startAt + partial.minutes * 60_000,
    mode: 'countdown',
    targetId: '',
    targetName: '',
    completed: true,
    ...partial
  }
}

const DAY = new Date(2026, 7, 13, 9, 0, 0).getTime()

describe('专注明细写入', () => {
  it('明细与当日聚合一起更新，两边说的是同一件事', () => {
    const store = makeStore()
    appendSession(store, session({ startAt: DAY, minutes: 25 }))

    expect((store.data.sessions as FocusSession[])).toHaveLength(1)
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 1, focusMinutes: 25 })
  })

  it('中断的那段计时长但不计番茄', () => {
    const store = makeStore()
    appendSession(store, session({ startAt: DAY, minutes: 12, completed: false }))
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 0, focusMinutes: 12 })
  })

  it('同一天多段累加，不同天各算各的', () => {
    const store = makeStore()
    appendSession(store, session({ startAt: DAY, minutes: 25 }))
    appendSession(store, session({ startAt: DAY + 3600_000, minutes: 30 }))
    const otherDay = DAY - 24 * 3600_000
    appendSession(store, session({ startAt: otherDay, minutes: 40 }))

    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 2, focusMinutes: 55 })
    expect(dayTotals(store, otherDay)).toEqual({ pomodoros: 1, focusMinutes: 40 })
  })

  it('明细超过上限时丢最早的，但当日聚合不受影响', () => {
    const store = makeStore()
    for (let i = 0; i < 3; i++) appendSession(store, session({ startAt: DAY + i * 1000, minutes: 10 }), 2)
    expect((store.data.sessions as FocusSession[])).toHaveLength(2)
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 3, focusMinutes: 30 })
  })

  it('只有旧版聚合、没有明细的历史数据照样读得出来', () => {
    const store = makeStore({ days: { '2026-08-13': { pomodoros: 4, focusMinutes: 100 } } })
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 4, focusMinutes: 100 })
  })

  it('升级当天两份数据各记一半时取大的，不会比实际少', () => {
    const store = makeStore({ days: { '2026-08-13': { pomodoros: 4, focusMinutes: 100 } } })
    appendSession(store, session({ startAt: DAY, minutes: 25 }))
    // 聚合里已经含这 25 分钟，取大的才不会重复累加
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 5, focusMinutes: 125 })
  })

  it('没有任何记录时返回零而不是 undefined', () => {
    expect(dayTotals(makeStore(), DAY)).toEqual({ pomodoros: 0, focusMinutes: 0 })
  })

  it('明细数据损坏时不炸，按空处理', () => {
    const store = makeStore({ sessions: 'not-an-array' })
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 0, focusMinutes: 0 })
    appendSession(store, session({ startAt: DAY, minutes: 25 }))
    expect((store.data.sessions as FocusSession[])).toHaveLength(1)
  })
})

describe('跨设备专注归档', () => {
  const completion = {
    id: '1b894825-1254-43a6-b111-618a574a274e',
    title: '图书馆阅读',
    taskId: null,
    startedAt: DAY,
    completedAt: DAY + 900_000,
    durationMs: 900_000
  }

  it('同一会话从不同游标或重连后重放时只增加一笔，旧版专注记录仍计入日报', () => {
    const store = makeStore({ days: { '2026-08-13': { pomodoros: 4, focusMinutes: 100 } } })
    expect(importCampusCompletions(store, 'campus-a', 1, [completion])).toBe(1)
    expect(importCampusCompletions(store, 'campus-a', 1, [completion])).toBe(0)
    expect(importCampusCompletions(store, 'campus-b', 2, [completion])).toBe(0)
    expect(campusCompletionCursor(store, 'campus-a')).toBe(1)
    expect(campusCompletionCursor(store, 'campus-b')).toBe(2)
    expect(store.data.sessions).toEqual([expect.objectContaining({ id: completion.id, source: 'campus', minutes: 15 })])
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 5, focusMinutes: 115 })
    expect(nonCampusDayTotals(store, DAY)).toEqual({ pomodoros: 4, focusMinutes: 100 })
  })

  it('磁盘写入失败不会推进游标或多记专注，成功重试时一次写入', () => {
    const store = makeStore()
    store.setWritable(false)
    expect(() => importCampusCompletions(store, 'campus', 1, [completion])).toThrow('专注记录写入失败')
    expect(campusCompletionCursor(store, 'campus')).toBe(0)
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 0, focusMinutes: 0 })
    store.setWritable(true)
    expect(importCampusCompletions(store, 'campus', 1, [completion])).toBe(1)
    expect(campusCompletionCursor(store, 'campus')).toBe(1)
    expect(dayTotals(store, DAY)).toEqual({ pomodoros: 1, focusMinutes: 15 })
  })
})
