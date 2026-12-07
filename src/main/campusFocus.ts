import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import type { CampusFocusCredentials, CampusFocusStatus } from '../shared/campusFocusUi'
import type { CampusAndroidUsageDay, CampusAndroidUsageReport } from '../shared/screenTime'
import { campusCompletionCursor, importCampusCompletions, type CampusFocusCompletion } from './focusStats'
import { isValidDateKey } from './schedulePdf'
import type { JsonStore } from './store'

type CampusAction = 'start' | 'pause' | 'resume' | 'complete' | 'cancel'
type SessionStatus = 'running' | 'paused' | 'completed' | 'canceled'

interface CampusSession {
  id: string
  title: string
  taskId: string | null
  plannedMs: number
  startedAt: number
  deadlineAt: number | null
  remainingMs: number
  elapsedMs: number
  status: SessionStatus
  completedAt: number | null
}

interface CampusSnapshot {
  revision: number
  serverNow: number
  session: CampusSession | null
}

interface CampusStart {
  title: string
  taskId: string | null
  plannedMs: number
}

interface Link {
  credentials: CampusFocusCredentials
  source: string
  controller: AbortController
}

interface CampusHooks {
  onStatus: (status: CampusFocusStatus) => void
  onTimerChange: () => void
  onStatsChange: () => void
}

type Storage = Pick<JsonStore<Record<string, unknown>>, 'all' | 'get' | 'tryReplace'>
interface CampusVault {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

const REQUEST_TIMEOUT = 8000
const LONG_POLL_MS = 15_000
const MAX_ANDROID_USAGE_BYTES = 256 * 1024
const ANDROID_PACKAGE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const statuses: SessionStatus[] = ['running', 'paused', 'completed', 'canceled']

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function timed(value: unknown): value is number | null {
  return value === null || nonnegative(value)
}

function validateCredentials(input: unknown): CampusFocusCredentials {
  const value = input as Partial<CampusFocusCredentials> | undefined
  const address = typeof value?.endpoint === 'string' ? value.endpoint.trim() : ''
  const token = typeof value?.token === 'string' ? value.token.trim() : ''
  let url: URL
  try { url = new URL(address) } catch { throw new Error('请输入校园网 HTTPS 同步地址') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请输入不带登录信息的校园网 HTTPS 同步地址')
  }
  if (!/^[\x21-\x7e]{32,512}$/.test(token)) throw new Error('请输入部署时分配的同步令牌')
  return { endpoint: url.href.replace(/\/+$/, ''), token }
}

function parseSnapshot(value: unknown): CampusSnapshot {
  const row = value as Partial<CampusSnapshot> | undefined
  if (!nonnegative(row?.revision) || !nonnegative(row?.serverNow)) throw new Error('同步服务返回了无效的状态')
  if (row.session === null) return { revision: row.revision, serverNow: row.serverNow, session: null }
  const session = row.session
  if (!session || !UUID.test(session.id) || typeof session.title !== 'string' ||
      (session.taskId !== null && typeof session.taskId !== 'string') ||
      !nonnegative(session.plannedMs) || !nonnegative(session.startedAt) ||
      !nonnegative(session.remainingMs) || !nonnegative(session.elapsedMs) ||
      !timed(session.deadlineAt) || !timed(session.completedAt) || !statuses.includes(session.status) ||
      (session.status === 'running' && session.deadlineAt === null)) {
    throw new Error('同步服务返回了无效的专注会话')
  }
  return { revision: row.revision, serverNow: row.serverNow, session }
}

function parseCompletions(value: unknown, after: number): { cursor: number; completions: CampusFocusCompletion[] } {
  const page = value as { cursor?: number; completions?: CampusFocusCompletion[] } | undefined
  if (!nonnegative(page?.cursor) || page.cursor < after || !Array.isArray(page.completions) ||
      page.completions.length > 100 || (page.completions.length > 0 && page.cursor === after) ||
      page.completions.some((completion) => !completion || !UUID.test(completion.id) ||
        typeof completion.title !== 'string' || (completion.taskId !== null && typeof completion.taskId !== 'string') ||
        !nonnegative(completion.startedAt) || !nonnegative(completion.completedAt) || !nonnegative(completion.durationMs))) {
    throw new Error('同步服务返回了无效的专注记录')
  }
  return { cursor: page.cursor, completions: page.completions }
}

async function readAndroidUsage(response: Response): Promise<CampusAndroidUsageReport | null> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('同步服务未返回安卓用量')
  let length = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > MAX_ANDROID_USAGE_BYTES) {
        await reader.cancel()
        throw new Error('安卓用量超过同步大小限制')
      }
      chunks.push(part.value)
    }
  } finally {
    reader.releaseLock()
  }

  const data = JSON.parse(Buffer.concat(chunks, length).toString('utf8')) as { report?: CampusAndroidUsageReport | null } | null
  const report = data?.report
  if (report === null) return null
  const validLabel = (value: unknown): value is string =>
    typeof value === 'string' && !!value.trim() && Buffer.byteLength(value) <= 120
  if (!report || typeof report.deviceId !== 'string' || !UUID.test(report.deviceId) || !validLabel(report.deviceName) ||
      !nonnegative(report.capturedAt) || report.capturedAt === 0 || report.capturedAt > 8.64e15 ||
      !nonnegative(report.totalMinutes) || report.totalMinutes > 1500 ||
      !Array.isArray(report.apps) || report.apps.length > 500 || report.apps.some((app) =>
        !app || typeof app.package !== 'string' || app.package.length > 255 || !ANDROID_PACKAGE.test(app.package) ||
        !validLabel(app.label) || !nonnegative(app.seconds) || app.seconds === 0 || app.seconds > 90_000) ||
      new Set(report.apps.map((app) => app.package)).size !== report.apps.length) {
    throw new Error('同步服务返回了无效的安卓用量')
  }
  return report
}

type AndroidUsageCache = Record<string, Record<string, CampusAndroidUsageReport>>

/** Only the sync service owns shared state. This client projects and imports it. */
export class CampusFocusClient {
  private status: CampusFocusStatus = { endpoint: '', state: 'unconfigured', pending: false, message: '' }
  private link?: Link
  private snapshot?: CampusSnapshot
  private receivedAt = 0
  private displayTimer?: NodeJS.Timeout
  private configuring = false

  constructor(
    private readonly storage: Storage,
    private readonly stats: Storage,
    private readonly vault: CampusVault,
    private readonly hooks: CampusHooks,
    private readonly request: typeof fetch = fetch
  ) {}

  getStatus(): CampusFocusStatus { return this.status }

  get configured(): boolean { return this.status.endpoint !== '' }

  get checkingCredentials(): boolean { return this.configuring }

  restore(): void {
    const endpoint = this.storage.get('endpoint')
    const encrypted = this.storage.get('secret')
    if (typeof endpoint !== 'string' || !endpoint || typeof encrypted !== 'string') return
    try {
      const token = this.vault.decryptString(Buffer.from(encrypted, 'base64'))
      this.open(validateCredentials({ endpoint, token }))
    } catch {
      this.setStatus({ endpoint, state: 'offline', message: '无法读取同步令牌，请在设置重新连接' })
    }
  }

  async configure(input: unknown): Promise<CampusFocusStatus> {
    if (this.configuring) throw new Error('正在验证同步连接')
    const credentials = validateCredentials(input)
    if (!this.vault.isEncryptionAvailable()) throw new Error('系统凭据保护不可用，无法保存同步令牌')
    this.configuring = true
    const controller = new AbortController()
    try {
      const response = await this.fetch(credentials, '/v1/focus', controller.signal)
      const snapshot = parseSnapshot(await response.json())
      const secret = this.vault.encryptString(credentials.token).toString('base64')
      if (!this.storage.tryReplace({ endpoint: credentials.endpoint, secret })) throw new Error('无法保存同步设置')
      this.open(credentials, snapshot)
      return this.status
    } finally {
      this.configuring = false
    }
  }

  disconnect(): CampusFocusStatus {
    if (this.configuring) throw new Error('正在验证同步连接')
    if (!this.storage.tryReplace({})) throw new Error('无法清除同步设置')
    this.stop()
    this.setStatus({ endpoint: '', state: 'unconfigured', pending: false, message: '' })
    this.hooks.onTimerChange()
    return this.status
  }

  stop(): void {
    this.link?.controller.abort()
    this.link = undefined
    this.snapshot = undefined
    this.clearTimer()
  }

  async getAndroidUsage(date: string, cache: Storage): Promise<CampusAndroidUsageDay> {
    if (!isValidDateKey(date)) throw new Error('无效日期')
    const link = this.link
    const unavailable = (): CampusAndroidUsageDay => this.configured
      ? { state: 'offline', report: null, message: this.status.message || '校园同步连接已更改，请刷新' }
      : { state: 'unconfigured', report: null, message: '' }
    if (!link) return unavailable()
    const cachedReports = () => (cache.get('campusAndroidUsage') as AndroidUsageCache | undefined) ?? {}
    try {
      const response = await this.fetch(link.credentials, `/v1/android-usage/${date}`, link.controller.signal, undefined, 5000)
      const report = await readAndroidUsage(response)
      if (this.link !== link) return unavailable()

      const reports = cachedReports()
      const saved = reports[link.source]?.[date]
      if (report && saved && saved.capturedAt > report.capturedAt) {
        return { state: 'live', report: saved, message: '' }
      }
      if (report ? !saved || saved.capturedAt !== report.capturedAt || saved.deviceId !== report.deviceId : !!saved) {
        const days = { ...reports[link.source] }
        if (report) days[date] = report
        else delete days[date]
        const result = cache.tryReplace({ ...cache.all, campusAndroidUsage: { ...reports, [link.source]: days } })
        if (!result) return { state: 'live', report, message: '本机未能缓存安卓用量' }
      }
      return { state: 'live', report, message: '' }
    } catch (error) {
      if (this.link !== link) return unavailable()
      return { state: 'offline', report: cachedReports()[link.source]?.[date] ?? null, message: describeError(error) }
    }
  }

  activeTimer(): (CampusSession & { remaining: number; elapsed: number; running: boolean }) | null {
    const session = this.snapshot?.session
    if (!session || (session.status !== 'running' && session.status !== 'paused')) return null
    const running = session.status === 'running'
    const remainingMs = Math.max(0, session.remainingMs - (running ? performance.now() - this.receivedAt : 0))
    return {
      ...session,
      remaining: Math.ceil(remainingMs / 1000),
      elapsed: Math.floor((session.plannedMs - remainingMs) / 1000),
      running
    }
  }

  async command(action: CampusAction, start?: CampusStart): Promise<void> {
    const link = this.link
    const snapshot = this.snapshot
    if (this.status.pending) return
    if (!link || !snapshot || this.status.state !== 'connected') {
      this.setStatus({ message: '等校园网同步连接恢复后再操作' })
      return
    }
    const session = this.activeTimer()
    if (action === 'start' ? session : !session) return
    this.setStatus({ pending: true, message: '' })
    try {
      const response = await this.fetch(link.credentials, '/v1/focus/commands', link.controller.signal, {
        id: randomUUID(), revision: snapshot.revision, action, sessionId: session?.id, ...start
      })
      const result = parseSnapshot(await response.json())
      if (!this.accept(link, result)) return
      if (response.status === 409) this.setStatus({ message: '另一台设备刚更新了计时，请查看当前状态后再操作' })
    } catch (error) {
      if (this.link === link) this.setStatus({ state: 'offline', message: describeError(error) })
    } finally {
      if (this.link === link) this.setStatus({ pending: false })
    }
  }

  private open(credentials: CampusFocusCredentials, snapshot?: CampusSnapshot): void {
    this.stop()
    const source = createHash('sha256').update(credentials.endpoint).update('\0').update(credentials.token).digest('hex')
    const link: Link = { credentials, source, controller: new AbortController() }
    this.link = link
    this.setStatus({ endpoint: credentials.endpoint, state: 'connecting', pending: false, message: '' })
    if (snapshot) this.accept(link, snapshot)
    else this.hooks.onTimerChange()
    void this.watch(link)
  }

  private accept(link: Link, snapshot: CampusSnapshot): boolean {
    if (this.link !== link) return false
    const prior = this.snapshot
    if (prior && (snapshot.revision < prior.revision ||
        (snapshot.revision === prior.revision && snapshot.serverNow < prior.serverNow))) return true
    this.snapshot = snapshot
    this.receivedAt = performance.now()
    if (this.status.state !== 'connected') this.setStatus({ state: 'connected', message: '' })
    if (snapshot.session?.status === 'running') {
      this.displayTimer ??= setInterval(() => this.hooks.onTimerChange(), 250)
    } else this.clearTimer()
    this.hooks.onTimerChange()
    return true
  }

  private async watch(link: Link): Promise<void> {
    const signal = link.controller.signal
    let first = true
    while (!signal.aborted) {
      try {
        const after = !first && this.status.state === 'connected' ? this.snapshot?.revision : undefined
        first = false
        const query = after === undefined ? '' : `?afterRevision=${after}&waitMs=${LONG_POLL_MS}`
        const response = await this.fetch(link.credentials, `/v1/focus${query}`, signal, undefined,
          after === undefined ? REQUEST_TIMEOUT : LONG_POLL_MS + REQUEST_TIMEOUT)
        const snapshot = parseSnapshot(await response.json())
        if (!this.accept(link, snapshot)) return
        await this.pullCompletions(link)
      } catch (error) {
        if (signal.aborted || this.link !== link) return
        this.setStatus({ state: 'offline', message: describeError(error) })
        try { await delay(1500, undefined, { signal }) } catch { return }
      }
    }
  }

  private async pullCompletions(link: Link): Promise<void> {
    let count = 0
    do {
      const after = campusCompletionCursor(this.stats, link.source)
      const response = await this.fetch(link.credentials, `/v1/focus/completions?after=${after}`, link.controller.signal)
      const page = parseCompletions(await response.json(), after)
      if (this.link !== link) return
      const added = importCampusCompletions(this.stats, link.source, page.cursor, page.completions)
      if (added) this.hooks.onStatsChange()
      count = page.completions.length
    } while (count === 100)
  }

  private async fetch(
    config: CampusFocusCredentials,
    path: string,
    signal: AbortSignal,
    command?: object,
    timeout = REQUEST_TIMEOUT
  ): Promise<Response> {
    let response: Response
    try {
      response = await this.request(`${config.endpoint}${path}`, {
        method: command ? 'POST' : 'GET',
        body: command ? JSON.stringify(command) : undefined,
        headers: {
          Authorization: `Bearer ${config.token}`,
          ...(command ? { 'Content-Type': 'application/json' } : {})
        },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)])
      })
    } catch {
      throw new Error('无法连接校园网同步服务')
    }
    if (response.status === 401 || response.status === 403) throw new Error('同步令牌无效或设备未获准访问')
    if (!response.ok && (!command || response.status !== 409)) throw new Error('校园网同步服务暂时无法处理请求')
    return response
  }

  private clearTimer(): void {
    if (this.displayTimer) clearInterval(this.displayTimer)
    this.displayTimer = undefined
  }

  private setStatus(patch: Partial<CampusFocusStatus>): void {
    const status = { ...this.status, ...patch }
    if (status.endpoint === this.status.endpoint && status.state === this.status.state &&
        status.pending === this.status.pending && status.message === this.status.message) return
    this.status = status
    this.hooks.onStatus(status)
  }
}

function describeError(error: unknown): string {
  return error instanceof Error && !(error instanceof SyntaxError) ? error.message : '同步服务返回了无效的响应'
}
