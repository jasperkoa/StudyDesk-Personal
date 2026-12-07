/**
 * 专注统计的唯一写入口。
 *
 * 番茄引擎负责计时，但「这段专注怎么记账」不该散在它里面：
 * 主进程要用今日累计做自习室画像，渲染层要用明细画图表，
 * 各自去读同一份文件、各自解释一遍，迟早出现两个地方数字对不上的情况。
 *
 * 明细（sessions）是事实来源，按日聚合（days）是旧版留下的冗余，
 * 两份都写、读的时候取大的——升级当天两边各记了一半，取小的会凭空少一截。
 */
import { localDateKey } from './time'

export type FocusMode = 'countdown' | 'countup' | 'untimed'

/** 一次专注的明细 */
export interface FocusSession {
  id: string
  startAt: number
  endAt: number
  /** 实际专注分钟数，不是配置里的那个值 */
  minutes: number
  mode: FocusMode
  /** 关联的待办 id，空表示只是单纯计时 */
  targetId: string
  /** 冗余存一份名字，待办删了历史记录也还看得懂 */
  targetName: string
  /** 是否走完了整段，中途放弃为 false */
  completed: boolean
  source?: 'campus'
}

export interface DayTotals {
  pomodoros: number
  focusMinutes: number
}

/** 明细上限，按每天 10 次算能存两年多 */
export const SESSION_LIMIT = 8000

/** 只依赖 get/set，方便测试传假实现 */
export interface StatsStoreLike {
  get(key: string): unknown
  set(key: string, value: unknown): void
}

export interface CampusFocusCompletion {
  id: string
  title: string
  taskId: string | null
  startedAt: number
  completedAt: number
  durationMs: number
}

interface CampusFocusLedger {
  cursors: Record<string, number>
  imported: Record<string, true>
  days: Record<string, DayTotals>
}

type CampusStatsStore = Pick<StatsStoreLike, 'get'> & {
  readonly all: Record<string, unknown>
  tryReplace(data: Record<string, unknown>): boolean
}

function readSessions(store: Pick<StatsStoreLike, 'get'>): FocusSession[] {
  const raw = store.get('sessions')
  return Array.isArray(raw) ? (raw as FocusSession[]) : []
}

function readDays(store: Pick<StatsStoreLike, 'get'>): Record<string, DayTotals> {
  const raw = store.get('days')
  return raw && typeof raw === 'object' ? (raw as Record<string, DayTotals>) : {}
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** 记一段专注：明细与当日聚合一起更新 */
export function appendSession(
  store: StatsStoreLike,
  session: FocusSession,
  limit = SESSION_LIMIT
): void {
  store.set('sessions', [...readSessions(store), session].slice(-limit))

  const key = localDateKey(new Date(session.startAt))
  const days = readDays(store)
  const day = days[key] ?? { pomodoros: 0, focusMinutes: 0 }
  days[key] = {
    pomodoros: num(day.pomodoros) + (session.completed ? 1 : 0),
    focusMinutes: num(day.focusMinutes) + num(session.minutes)
  }
  store.set('days', days)
}

function campusLedger(store: Pick<StatsStoreLike, 'get'>): CampusFocusLedger {
  const ledger = store.get('campusFocus') as Partial<CampusFocusLedger> | undefined
  return { cursors: ledger?.cursors ?? {}, imported: ledger?.imported ?? {}, days: ledger?.days ?? {} }
}

export function campusCompletionCursor(store: Pick<StatsStoreLike, 'get'>, source: string): number {
  return campusLedger(store).cursors[source] ?? 0
}

/** Advance the feed cursor and record its rows in the same write. */
export function importCampusCompletions(
  store: CampusStatsStore,
  source: string,
  cursor: number,
  completions: CampusFocusCompletion[]
): number {
  const ledger = campusLedger(store)
  if (cursor <= (ledger.cursors[source] ?? 0)) return 0
  const imported = { ...ledger.imported }
  const sessions = readSessions(store)
  const days = { ...readDays(store) }
  const campusDays = { ...ledger.days }
  const knownIds = new Set(sessions.map((session) => session.id))
  const additions: FocusSession[] = []
  for (const completion of completions) {
    if (Object.hasOwn(imported, completion.id)) continue
    imported[completion.id] = true
    if (knownIds.has(completion.id)) continue
    const minutes = Math.round(completion.durationMs / 60_000)
    const key = localDateKey(new Date(completion.startedAt))
    const day = days[key]
    days[key] = { pomodoros: num(day?.pomodoros) + 1, focusMinutes: num(day?.focusMinutes) + minutes }
    const campusDay = campusDays[key]
    campusDays[key] = { pomodoros: num(campusDay?.pomodoros) + 1, focusMinutes: num(campusDay?.focusMinutes) + minutes }
    additions.push({
      id: completion.id,
      startAt: completion.startedAt,
      endAt: completion.completedAt,
      minutes,
      mode: 'countdown',
      targetId: completion.taskId ?? '',
      targetName: completion.title,
      completed: true,
      source: 'campus'
    })
  }
  const persisted = store.tryReplace({
    ...store.all,
    days,
    sessions: [...sessions, ...additions].slice(-SESSION_LIMIT),
    campusFocus: { cursors: { ...ledger.cursors, [source]: cursor }, imported, days: campusDays }
  })
  if (!persisted) throw new Error('专注记录写入失败，稍后会自动重试')
  return additions.length
}

/** The community study room profile does not include private campus activity. */
export function nonCampusDayTotals(store: StatsStoreLike, at: number = Date.now()): DayTotals {
  const totals = dayTotals(store, at)
  const campus = campusLedger(store).days[localDateKey(new Date(at))]
  return {
    pomodoros: Math.max(0, totals.pomodoros - num(campus?.pomodoros)),
    focusMinutes: Math.max(0, totals.focusMinutes - num(campus?.focusMinutes))
  }
}

/** 某一天的累计。明细优先，历史数据用旧聚合兜底 */
export function dayTotals(store: StatsStoreLike, at: number = Date.now()): DayTotals {
  const key = localDateKey(new Date(at))
  const fromSessions = readSessions(store).reduce<DayTotals>(
    (total, session) => {
      if (localDateKey(new Date(num(session.startAt))) !== key) return total
      return {
        pomodoros: total.pomodoros + (session.completed ? 1 : 0),
        focusMinutes: total.focusMinutes + num(session.minutes)
      }
    },
    { pomodoros: 0, focusMinutes: 0 }
  )
  const legacy = readDays(store)[key]
  if (!legacy) return fromSessions
  return {
    pomodoros: Math.max(fromSessions.pomodoros, num(legacy.pomodoros)),
    focusMinutes: Math.max(fromSessions.focusMinutes, num(legacy.focusMinutes))
  }
}
