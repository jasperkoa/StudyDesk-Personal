import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPrivateSyncServer } from './index.mjs'

const TOKEN = 'test-private-sync-token'

async function listen(options) {
  const server = createPrivateSyncServer({ dbPath: ':memory:', token: TOKEN, ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`

  async function request(path, { token = TOKEN, body, method = body === undefined ? 'GET' : 'POST', signal = AbortSignal.timeout(5000) } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
    return { status: response.status, json: await response.json() }
  }

  function stop() {
    return new Promise((done, fail) => {
      server.close((error) => error ? fail(error) : done())
      server.closeAllConnections()
    })
  }

  return {
    server,
    request,
    stop,
    command: (body) => request('/v1/focus/commands', { body }),
  }
}

function newStart(overrides = {}) {
  return {
    id: randomUUID(), revision: 0, action: 'start', title: '校内同步验收',
    taskId: 'task-one', plannedMs: 300_000, ...overrides,
  }
}

function act(sessionId, revision, action) {
  return { id: randomUUID(), revision, action, sessionId }
}

test('requires a bearer token for account data and rejects malformed commands', async (t) => {
  const service = await listen({ now: () => 1000 })
  t.after(service.stop)

  assert.deepEqual(await service.request('/health', { token: 'wrong' }), { status: 200, json: { ok: true } })
  assert.equal((await service.request('/v1/focus', { token: 'wrong' })).status, 401)
  assert.equal((await service.request('/v1/focus/completions', { token: 'wrong' })).status, 401)
  assert.equal((await service.command(newStart({ plannedMs: 999 }))).status, 400)
  assert.equal((await service.command(newStart({ title: '' }))).status, 400)
  assert.equal((await service.request('/v1/focus?afterRevision=-1')).status, 400)
  assert.deepEqual((await service.request('/v1/focus')).json, { revision: 0, serverNow: 1000, session: null })
})

test('long-poll delivers pause and resume across devices without changing the countdown identity', async (t) => {
  let clock = 1000
  const service = await listen({ now: () => clock })
  t.after(service.stop)

  const start = newStart()
  const started = await service.command(start)
  assert.equal(started.status, 200)
  assert.equal(started.json.revision, 1)
  assert.equal(started.json.session.id, start.id)
  assert.equal(started.json.session.deadlineAt, 301_000)

  clock += 12_000
  const pauseRequestReceived = once(service.server, 'request')
  const observedPause = service.request('/v1/focus?afterRevision=1&waitMs=15000')
  await pauseRequestReceived
  const paused = await service.command(act(start.id, 1, 'pause'))
  assert.deepEqual((await observedPause).json, paused.json)
  assert.equal(paused.json.session.remainingMs, 288_000)
  assert.equal(paused.json.session.elapsedMs, 12_000)
  assert.equal(paused.json.session.deadlineAt, null)

  clock += 87_000
  assert.equal((await service.request('/v1/focus')).json.session.remainingMs, 288_000)
  const resumeRequestReceived = once(service.server, 'request')
  const observedResume = service.request('/v1/focus?afterRevision=2&waitMs=15000')
  await resumeRequestReceived
  const resumed = await service.command(act(start.id, 2, 'resume'))
  assert.deepEqual((await observedResume).json, resumed.json)
  assert.equal(resumed.json.session.deadlineAt, 388_000)
  assert.equal(resumed.json.session.startedAt, started.json.session.startedAt)

  clock += 18_000
  const finished = await service.command(act(start.id, 3, 'complete'))
  assert.equal(finished.json.session.elapsedMs, 30_000)
  assert.equal(finished.json.session.completedAt, clock)
  assert.deepEqual((await service.request('/v1/focus/completions')).json, {
    cursor: 1,
    completions: [{
      id: start.id, title: start.title, taskId: start.taskId, startedAt: 1000, completedAt: clock, durationMs: 30_000,
    }],
  })
})

test('rejects conflicting transitions and cannot replace a live or paused countdown', async (t) => {
  const service = await listen({ now: () => 1000 })
  t.after(service.stop)

  const starts = [newStart(), newStart()]
  const outcomes = await Promise.all(starts.map(service.command))
  assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409])
  const winner = outcomes.find(({ status }) => status === 200).json.session.id
  const result = await service.command(act(winner, 0, 'pause'))
  assert.equal(result.status, 409)
  assert.equal(result.json.session.status, 'running')
  assert.equal((await service.command(act(winner, 1, 'pause'))).status, 200)
  assert.equal((await service.command(newStart({ revision: 2 }))).status, 409)
  assert.equal((await service.command(act(randomUUID(), 2, 'resume'))).status, 409)
  assert.equal((await service.command(act(winner, 2, 'cancel'))).json.session.status, 'canceled')
  assert.deepEqual((await service.request('/v1/focus/completions')).json, { cursor: 0, completions: [] })
  assert.equal((await service.command(newStart({ revision: 3 }))).status, 200)
})

test('expires automatically with no command from either client', async (t) => {
  const service = await listen()
  t.after(service.stop)

  const command = newStart({ plannedMs: 1000 })
  const started = (await service.command(command)).json
  const elapsed = await service.request('/v1/focus?afterRevision=1&waitMs=15000')
  assert.equal(elapsed.json.revision, 2)
  assert.equal(elapsed.json.session.completedAt, started.session.deadlineAt)
  assert.equal(elapsed.json.session.status, 'completed')
  assert.equal(elapsed.json.session.elapsedMs, 1000)
  assert.equal((await service.request('/v1/focus/completions')).json.completions.length, 1)
})

test('recovers a missed deadline and idempotent results after server restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studydesk-private-sync-'))
  const dbPath = join(dir, 'focus.sqlite')
  let clock = 1000
  let service = await listen({ dbPath, now: () => clock })
  t.after(async () => {
    if (service.server.listening) await service.stop()
    await unlink(dbPath)
    await rmdir(dir)
  })

  const start = newStart()
  await service.command(start)
  await service.stop()

  clock = 1_000_000
  service = await listen({ dbPath, now: () => clock })
  const reopened = (await service.request('/v1/focus')).json
  assert.equal(reopened.revision, 2)
  assert.equal(reopened.session.id, start.id)
  assert.equal(reopened.session.completedAt, 301_000)
  assert.equal(reopened.session.status, 'completed')

  assert.deepEqual(await service.command(start), { status: 200, json: reopened })
  assert.deepEqual(await service.command(act(start.id, 1, 'complete')), { status: 200, json: reopened })
  assert.deepEqual(await service.command(act(start.id, 2, 'complete')), { status: 200, json: reopened })
  assert.equal((await service.command({ ...start, title: '不同的指令' })).status, 409)

  const history = (await service.request('/v1/focus/completions')).json
  assert.equal(history.cursor, 1)
  assert.equal(history.completions.length, 1)
  assert.equal(history.completions[0].id, start.id)
  assert.equal(history.completions[0].durationMs, start.plannedMs)
  assert.deepEqual((await service.request('/v1/focus/completions?after=1')).json, { cursor: 1, completions: [] })
})

const USAGE_DAY = '2026-12-06'
const USAGE_PATH = `/v1/android-usage/${USAGE_DAY}`
const USAGE_NOW = Date.parse('2026-12-07T00:00:00Z')

function usageReport(overrides = {}) {
  return {
    deviceId: randomUUID(),
    deviceName: '测试手机',
    capturedAt: USAGE_NOW - 60_000,
    totalMinutes: 51,
    apps: [{ package: 'com.example.notes', label: '笔记', seconds: 2173 }],
    ...overrides,
  }
}

function putUsage(service, body, options = {}) {
  return service.request(USAGE_PATH, { method: 'PUT', body, ...options })
}

test('authenticates daily Android usage and validates dates, fields and payload bounds', async (t) => {
  const service = await listen({ now: () => USAGE_NOW })
  t.after(service.stop)

  assert.equal((await service.request(USAGE_PATH, { token: 'wrong' })).status, 401)
  assert.equal((await putUsage(service, usageReport(), { token: 'wrong' })).status, 401)
  assert.deepEqual(await service.request(USAGE_PATH), { status: 200, json: { report: null } })

  for (const day of ['2026-02-29', '2026-04-31', '2026-12-6', '2026-13-01']) {
    const invalidPath = `/v1/android-usage/${day}`
    assert.equal((await service.request(invalidPath)).status, 400)
    assert.equal((await service.request(invalidPath, { method: 'PUT', body: usageReport() })).status, 400)
  }
  const wrongDay = '/v1/android-usage/2026-12-09'
  assert.equal((await service.request(wrongDay, { method: 'PUT', body: usageReport() })).status, 400)
  assert.deepEqual((await service.request(wrongDay)).json, { report: null })

  const validReport = usageReport()
  const invalidReports = [
    usageReport({ deviceId: 'not-a-uuid' }),
    usageReport({ deviceName: '测'.repeat(41) }),
    usageReport({ capturedAt: USAGE_NOW + 300_001 }),
    usageReport({ totalMinutes: 1501 }),
    usageReport({ apps: [{ package: 'com.example.app', label: '测'.repeat(41), seconds: 1 }] }),
    usageReport({ apps: [{ package: 'a'.repeat(256), label: '测试', seconds: 1 }] }),
    usageReport({ apps: [{ package: 'com.example.app', label: '测试', seconds: 90_001 }] }),
    usageReport({ apps: [...validReport.apps, ...validReport.apps] }),
    usageReport({ apps: Array.from({ length: 501 }, (_, i) => ({ package: `com.example.app${i}`, label: '测试', seconds: 1 })) }),
  ]
  for (const report of invalidReports) assert.equal((await putUsage(service, report)).status, 400)
  assert.equal((await putUsage(service, { ...validReport, padding: 'x'.repeat(192 * 1024) })).status, 413)
  assert.deepEqual((await service.request(USAGE_PATH)).json, { report: null })
})

test('keeps exactly the newest report per day without mixing phones or date keys', async (t) => {
  const service = await listen({ now: () => USAGE_NOW })
  t.after(service.stop)

  const previousDay = '/v1/android-usage/2026-12-05'
  const previous = usageReport({ totalMinutes: 87, apps: [] })
  assert.deepEqual((await service.request(previousDay, { method: 'PUT', body: previous })).json, { report: previous })

  const first = usageReport({ capturedAt: USAGE_NOW - 200_000 })
  const newest = usageReport({
    deviceName: '另一台测试手机',
    totalMinutes: 9,
    apps: [{ package: 'android', label: '系统界面', seconds: 180 }],
  })
  assert.deepEqual(await putUsage(service, first), { status: 200, json: { report: first } })
  assert.deepEqual(await putUsage(service, newest), { status: 200, json: { report: newest } })
  const tied = usageReport({ capturedAt: newest.capturedAt, totalMinutes: 120 })
  for (const retry of [first, newest, tied]) {
    assert.deepEqual(await putUsage(service, retry), { status: 200, json: { report: newest } })
  }

  assert.deepEqual((await service.request(USAGE_PATH)).json, { report: newest })
  assert.deepEqual((await service.request(previousDay)).json, { report: previous })
  assert.deepEqual((await service.request('/v1/focus')).json, { revision: 0, serverNow: USAGE_NOW, session: null })
})

test('recovers the selected Android usage report and still rejects stale reports after restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studydesk-android-usage-'))
  const dbPath = join(dir, 'focus.sqlite')
  let service = await listen({ dbPath, now: () => USAGE_NOW })
  t.after(async () => {
    if (service.server.listening) await service.stop()
    await unlink(dbPath)
    await rmdir(dir)
  })

  const record = usageReport()
  assert.equal((await putUsage(service, record)).status, 200)
  await service.stop()

  service = await listen({ dbPath, now: () => USAGE_NOW })
  assert.deepEqual((await service.request(USAGE_PATH)).json, { report: record })
  const lateRetry = usageReport({ capturedAt: record.capturedAt - 1 })
  assert.deepEqual((await putUsage(service, lateRetry)).json, { report: record })
})
