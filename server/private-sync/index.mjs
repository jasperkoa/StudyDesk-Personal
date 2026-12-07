import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openFocusStore } from './focus-store.mjs'

const MAX_COMMAND_BYTES = 16 * 1024
const MAX_ANDROID_USAGE_BYTES = 192 * 1024
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000
const MAX_CIVIL_OFFSET_MS = 14 * 60 * 60 * 1000
const MAX_WAIT_MS = 20_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/
const ACTIONS = new Set(['start', 'pause', 'resume', 'complete', 'cancel'])

class ClientError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(response, status, value, extraHeaders) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  response.end(body)
}

function readUnsignedInteger(value, name, fallback) {
  if (value === null) return fallback
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new ClientError(400, `Invalid ${name}`)
  }
  return Number(value)
}

async function readJson(request, maxBytes, kind) {
  const chunks = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > maxBytes) throw new ClientError(413, `${kind} is too large`)
    chunks.push(chunk)
  }

  try {
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
  } catch {
    throw new ClientError(400, `Invalid ${kind.toLowerCase()} JSON`)
  }
}

async function readCommand(request) {
  const body = await readJson(request, MAX_COMMAND_BYTES, 'Command')
  if (!body || !isUuid(body.id) || !Number.isSafeInteger(body.revision) || body.revision < 0 || !ACTIONS.has(body.action)) {
    throw new ClientError(400, 'Invalid command id, revision or action')
  }

  const command = { id: body.id.toLowerCase(), revision: body.revision, action: body.action }
  if (command.action === 'start') {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title || title.length > 512) throw new ClientError(400, 'Invalid focus title')
    if (!Number.isSafeInteger(body.plannedMs) || body.plannedMs < 1000 || body.plannedMs > 86_400_000) {
      throw new ClientError(400, 'Invalid focus duration')
    }
    if (body.taskId != null && (typeof body.taskId !== 'string' || !body.taskId.trim() || body.taskId.length > 256)) {
      throw new ClientError(400, 'Invalid task id')
    }
    return { ...command, title, plannedMs: body.plannedMs, taskId: body.taskId ?? null }
  }

  if (!isUuid(body.sessionId)) throw new ClientError(400, 'Invalid focus session id')
  return { ...command, sessionId: body.sessionId.toLowerCase() }
}

function validateReportDay(day) {
  const dayStart = Date.parse(`${day}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(dayStart) || new Date(dayStart).toISOString().slice(0, 10) !== day) {
    throw new ClientError(400, 'Invalid Android usage date')
  }
  return dayStart
}

function validUsageName(value) {
  return typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value, 'utf8') <= 120
}

function validateAndroidUsage(body, dayStart, at) {
  if (!body || !isUuid(body.deviceId) || !validUsageName(body.deviceName) ||
      !Number.isSafeInteger(body.capturedAt) || body.capturedAt <= 0 || body.capturedAt > at + MAX_CLOCK_SKEW_MS ||
      body.capturedAt < dayStart - MAX_CIVIL_OFFSET_MS ||
      !Number.isInteger(body.totalMinutes) || body.totalMinutes < 0 || body.totalMinutes > 1500 ||
      !Array.isArray(body.apps) || body.apps.length > 500) {
    throw new ClientError(400, 'Invalid Android usage report')
  }

  const packages = new Set()
  const apps = body.apps.map((app) => {
    if (!app || typeof app.package !== 'string' || app.package.length > 255 || !ANDROID_PACKAGE.test(app.package) ||
        packages.has(app.package) || !validUsageName(app.label) || !Number.isInteger(app.seconds) ||
        app.seconds <= 0 || app.seconds > 90_000) {
      throw new ClientError(400, 'Invalid Android app usage')
    }
    packages.add(app.package)
    return { package: app.package, label: app.label, seconds: app.seconds }
  })

  return { deviceId: body.deviceId, deviceName: body.deviceName, capturedAt: body.capturedAt, totalMinutes: body.totalMinutes, apps }
}

function isUuid(value) {
  return typeof value === 'string' && UUID.test(value)
}

function sha256(value) {
  return createHash('sha256').update(value).digest()
}

export function createPrivateSyncServer({ dbPath, token, now = Date.now }) {
  if (typeof token !== 'string' || !/^[!-~]+$/.test(token)) throw new Error('Invalid STUDYDESK_SYNC_TOKEN')
  const tokenHash = sha256(token)
  const store = openFocusStore(dbPath, now)
  const waiters = new Set()
  let latestRevision = -1
  let expiryTimer

  function publish(state) {
    const changed = state.revision !== latestRevision
    if (changed) {
      latestRevision = state.revision
      clearTimeout(expiryTimer)
      expiryTimer = undefined
    }

    if (!expiryTimer && state.session?.status === 'running') {
      expiryTimer = setTimeout(() => {
        expiryTimer = undefined
        publish(store.getSnapshot())
      }, Math.max(1, state.session.deadlineAt - now())).unref()
    }

    if (changed) {
      for (const finish of waiters) finish()
    }
    return state
  }

  function waitForChange(response, waitMs) {
    return new Promise((done) => {
      function finish() {
        clearTimeout(timer)
        waiters.delete(finish)
        response.off('close', finish)
        done()
      }

      const timer = setTimeout(finish, waitMs)
      waiters.add(finish)
      response.once('close', finish)
    })
  }

  function authenticated(request) {
    const credential = /^Bearer ([!-~]+)$/i.exec(request.headers.authorization ?? '')?.[1]
    return credential !== undefined && timingSafeEqual(tokenHash, sha256(credential))
  }

  async function handle(request, response) {
    const url = new URL(request.url, 'http://127.0.0.1')
    if (url.pathname === '/health' && request.method === 'GET') {
      sendJson(response, 200, { ok: true })
      return
    }

    if (!authenticated(request)) {
      sendJson(response, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' })
      return
    }

    const usageDay = /^\/v1\/android-usage\/([^/]+)$/.exec(url.pathname)?.[1]
    if (usageDay && (request.method === 'GET' || request.method === 'PUT')) {
      const dayStart = validateReportDay(usageDay)
      if (request.method === 'GET') {
        sendJson(response, 200, { report: store.getAndroidUsage(usageDay) })
      } else {
        const body = await readJson(request, MAX_ANDROID_USAGE_BYTES, 'Android usage report')
        const report = validateAndroidUsage(body, dayStart, now())
        sendJson(response, 200, { report: store.putAndroidUsage(usageDay, report) })
      }
      return
    }

    if (url.pathname === '/v1/focus' && request.method === 'GET') {
      const after = readUnsignedInteger(url.searchParams.get('afterRevision'), 'afterRevision', -1)
      const waitMs = Math.min(readUnsignedInteger(url.searchParams.get('waitMs'), 'waitMs', 0), MAX_WAIT_MS)
      let current = publish(store.getSnapshot())
      if (current.revision === after && waitMs > 0) {
        await waitForChange(response, waitMs)
        if (response.destroyed) return
        current = publish(store.getSnapshot())
      }
      sendJson(response, 200, current)
      return
    }

    if (url.pathname === '/v1/focus/commands' && request.method === 'POST') {
      const command = await readCommand(request)
      const result = store.applyCommand(command)
      sendJson(response, result.accepted ? 200 : 409, publish(result.snapshot))
      return
    }

    if (url.pathname === '/v1/focus/completions' && request.method === 'GET') {
      const after = readUnsignedInteger(url.searchParams.get('after'), 'after', 0)
      publish(store.getSnapshot())
      sendJson(response, 200, store.getCompletions(after))
      return
    }

    sendJson(response, 404, { error: 'Not found' })
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 10_000 }, (request, response) => {
    handle(request, response).catch((error) => {
      if (response.destroyed) return
      if (error instanceof ClientError) {
        sendJson(response, error.status, { error: error.message }, { Connection: 'close' })
        return
      }
      console.error('StudyDesk private sync request failed', error)
      sendJson(response, 500, { error: 'Internal error' })
    })
  })
  server.on('close', () => {
    clearTimeout(expiryTimer)
    store.close()
  })
  publish(store.getSnapshot())
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const address = process.env.STUDYDESK_SYNC_ADDR ?? '127.0.0.1'
  const port = Number(process.env.STUDYDESK_SYNC_PORT ?? '18766')
  const dbPath = process.env.STUDYDESK_SYNC_DB
  if (address !== '127.0.0.1' && address !== '::1') throw new Error('StudyDesk sync must bind to loopback')
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Invalid STUDYDESK_SYNC_PORT')
  if (!dbPath || !isAbsolute(dbPath)) throw new Error('STUDYDESK_SYNC_DB must be an absolute path')

  const server = createPrivateSyncServer({ dbPath, token: process.env.STUDYDESK_SYNC_TOKEN })
  server.listen(port, address, () => console.log(`StudyDesk private sync listening on ${address}:${port}`))
}
