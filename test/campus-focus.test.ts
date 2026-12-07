import { expect, it, vi } from 'vitest'
import { CampusFocusClient } from '../src/main/campusFocus'

function memoryStore(initial: Record<string, unknown> = {}) {
  let data = initial
  return {
    get all() { return data },
    get: (key: string) => data[key],
    tryReplace: (next: Record<string, unknown>) => {
      data = next
      return true
    }
  }
}

it('接受另一台设备的暂停，并在 Windows 重启后自动收取一次完成记录', async () => {
  const credentials = { endpoint: 'https://sync.example.test/studydesk-sync', token: 'test-token-for-campus-focus-only-32' }
  const startedAt = Date.now()
  const id = 'c3a040df-719b-4885-ba1e-45a8e3581476'
  const session = {
    id, title: '阅读', taskId: null, plannedMs: 60_000, startedAt, deadlineAt: (startedAt + 60_000) as number | null,
    remainingMs: 60_000, elapsedMs: 0, status: 'running', completedAt: null as number | null
  }
  const paused = { ...session, status: 'paused', deadlineAt: null, remainingMs: 45_000, elapsedMs: 15_000 }
  const completed = { ...paused, status: 'completed', completedAt: startedAt + 60_000, remainingMs: 0, elapsedMs: 60_000 }
  const completion = { id, title: '阅读', taskId: null, startedAt, completedAt: completed.completedAt, durationMs: 60_000 }
  let snapshot = { revision: 1, serverNow: startedAt, session }
  const pushes = new Set<() => void>()
  function broadcast(next: typeof snapshot): void {
    snapshot = next
    for (const poll of pushes) poll()
  }
  const request = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input))
    expect(url.protocol).toBe('https:')
    expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${credentials.token}`)
    if (url.pathname.endsWith('/completions')) {
      return Response.json({ cursor: snapshot.revision === 3 ? 1 : 0,
        completions: snapshot.revision === 3 && url.searchParams.get('after') === '0' ? [completion] : [] })
    }
    if (url.pathname.endsWith('/commands')) {
      expect(JSON.parse(String(options?.body))).toMatchObject({ action: 'pause', revision: 1, sessionId: id })
      broadcast({ revision: 2, serverNow: startedAt + 15_000, session: paused })
      return Response.json(snapshot, { status: 409 })
    }
    if (Number(url.searchParams.get('afterRevision')) === snapshot.revision) {
      return new Promise<Response>((resolve, reject) => {
        const signal = options?.signal
        const unsubscribe = () => {
          pushes.delete(finish)
          signal?.removeEventListener('abort', abort)
        }
        const finish = () => { unsubscribe(); resolve(Response.json(snapshot)) }
        const abort = () => { unsubscribe(); reject(signal?.reason) }
        if (signal?.aborted) return abort()
        pushes.add(finish)
        signal?.addEventListener('abort', abort)
      })
    }
    return Response.json(snapshot)
  })
  const storage = memoryStore()
  const stats = memoryStore()
  const vault = {
    isEncryptionAvailable: () => true,
    encryptString: () => Buffer.from('fake-ciphertext'),
    decryptString: () => credentials.token
  }
  const hooks = { onStatus: vi.fn(), onTimerChange: vi.fn(), onStatsChange: vi.fn() }
  const first = new CampusFocusClient(storage, stats, vault, hooks, request)
  const second = new CampusFocusClient(storage, stats, vault, hooks, request)
  try {
    await first.configure(credentials)
    expect(JSON.stringify(storage.all)).not.toContain(credentials.token)
    expect(first.activeTimer()?.running).toBe(true)
    await first.command('pause')
    expect(first.activeTimer()).toMatchObject({ id, running: false, remaining: 45 })
    expect(first.getStatus().message).toMatch('另一台设备')
    first.stop()

    broadcast({ revision: 3, serverNow: completed.completedAt, session: completed })
    second.restore()
    await vi.waitFor(() => expect(hooks.onStatsChange).toHaveBeenCalledTimes(1))
    expect(stats.all.sessions).toEqual([expect.objectContaining({ id, minutes: 1 })])

    second.stop()
    second.restore()
    await vi.waitFor(() => expect(pushes.size).toBe(1))
    expect(hooks.onStatsChange).toHaveBeenCalledTimes(1)
    expect(stats.all.sessions).toHaveLength(1)
  } finally {
    first.stop()
    second.stop()
  }
})

it('读取所选日期的安卓总量和应用明细，离线保留该日期缓存且不改动本机历史', async () => {
  const day = '2026-12-06'
  const endpoint = 'https://sync.example.test/studydesk-sync'
  const token = 'test-token-for-campus-usage-only-32'
  const report = {
    deviceId: '6dc673ca-81c1-47a7-a641-4d763ea06434', deviceName: '测试安卓', capturedAt: Date.now(), totalMinutes: 51,
    apps: [{ package: 'com.example.reader', label: '阅读', seconds: 413 }, { package: 'com.example.chat', label: '聊天', seconds: 82 }]
  }
  let serveUsage = () => Response.json({ report })
  const request = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname.includes('/android-usage/')) {
      expect(options?.method).toBe('GET')
      expect(url.pathname).toBe(`/studydesk-sync/v1/android-usage/${day}`)
      expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${token}`)
      return serveUsage()
    }
    if (url.pathname.endsWith('/completions')) return Response.json({ cursor: 0, completions: [] })
    if (url.searchParams.has('afterRevision')) {
      return new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })
      })
    }
    return Response.json({ revision: 0, serverNow: Date.now(), session: null })
  })
  const old = { [day]: { iphone: { minutes: 9, recordedAt: 42, source: 'manual' } } }
  const usageCache = memoryStore({ days: old })
  const storage = memoryStore()
  const client = new CampusFocusClient(storage, memoryStore(), {
    isEncryptionAvailable: () => true, encryptString: () => Buffer.from('fixture'), decryptString: () => token
  }, { onStatus: vi.fn(), onTimerChange: vi.fn(), onStatsChange: vi.fn() }, request)

  try {
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'unconfigured', report: null })
    await client.configure({ endpoint, token })
    await expect(client.getAndroidUsage('2026-02-29', usageCache)).rejects.toThrow('无效日期')
    expect(await client.getAndroidUsage(day, usageCache)).toEqual({ state: 'live', report, message: '' })
    expect(usageCache.get('days')).toEqual(old)

    serveUsage = () => new Response(null, { status: 403 })
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'offline', report, message: expect.stringContaining('同步令牌') })
    serveUsage = () => Response.json({ report: { ...report, apps: [...report.apps, report.apps[0]] } })
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'offline', report })
    serveUsage = () => new Response(' '.repeat(257 * 1024))
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'offline', report, message: expect.stringContaining('大小限制') })

    serveUsage = () => Response.json({ report: null })
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'live', report: null })
    serveUsage = () => new Response(null, { status: 503 })
    expect(await client.getAndroidUsage(day, usageCache)).toMatchObject({ state: 'offline', report: null })
    expect(usageCache.get('days')).toEqual(old)
  } finally {
    client.stop()
  }
})
