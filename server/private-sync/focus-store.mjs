import { DatabaseSync } from 'node:sqlite'

function parseSession(value) {
  return value === null ? null : JSON.parse(value)
}

function project(session, now) {
  if (!session || session.status !== 'running') return session

  const remainingMs = Math.min(session.remainingMs, Math.max(0, session.deadlineAt - now))
  return { ...session, remainingMs, elapsedMs: session.plannedMs - remainingMs }
}

function signature(command) {
  return JSON.stringify({
    action: command.action,
    sessionId: command.sessionId,
    title: command.title,
    taskId: command.taskId,
    plannedMs: command.plannedMs,
  })
}

export function openFocusStore(path, now = Date.now) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;

    CREATE TABLE IF NOT EXISTS focus_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      revision INTEGER NOT NULL,
      session TEXT
    ) STRICT;
    INSERT OR IGNORE INTO focus_state (singleton, revision, session) VALUES (1, 0, NULL);

    CREATE TABLE IF NOT EXISTS focus_commands (
      id TEXT PRIMARY KEY,
      signature TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS focus_completions (
      sequence INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      task_id TEXT,
      started_at INTEGER NOT NULL,
      completed_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS android_usage (
      day TEXT PRIMARY KEY,
      captured_at INTEGER NOT NULL,
      report TEXT NOT NULL
    ) STRICT;
  `)

  const readState = db.prepare('SELECT revision, session FROM focus_state WHERE singleton = 1')
  const writeState = db.prepare('UPDATE focus_state SET revision = ?, session = ? WHERE singleton = 1')
  const readCommand = db.prepare('SELECT signature FROM focus_commands WHERE id = ?')
  const writeCommand = db.prepare('INSERT INTO focus_commands (id, signature) VALUES (?, ?)')
  const writeCompletion = db.prepare(`
    INSERT INTO focus_completions (id, title, task_id, started_at, completed_at, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const readCompletions = db.prepare(`
    SELECT sequence, id, title, task_id AS taskId, started_at AS startedAt,
           completed_at AS completedAt, duration_ms AS durationMs
    FROM focus_completions WHERE sequence > ? ORDER BY sequence LIMIT 100
  `)
  const readAndroidUsage = db.prepare('SELECT report FROM android_usage WHERE day = ?')
  const saveAndroidUsage = db.prepare(`
    INSERT INTO android_usage (day, captured_at, report) VALUES (?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET captured_at = excluded.captured_at, report = excluded.report
    WHERE excluded.captured_at > android_usage.captured_at
    RETURNING report
  `)

  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function load() {
    const row = readState.get()
    return { revision: row.revision, session: parseSession(row.session) }
  }

  function save(previous, session) {
    const state = { revision: previous.revision + 1, session }
    writeState.run(state.revision, JSON.stringify(session))
    return state
  }

  function snapshot(state, at) {
    return { revision: state.revision, serverNow: at, session: project(state.session, at) }
  }

  function complete(state, completedAt) {
    const current = project(state.session, completedAt)
    const session = { ...current, status: 'completed', deadlineAt: null, remainingMs: 0, completedAt }
    writeCompletion.run(
      session.id, session.title, session.taskId, session.startedAt, completedAt, session.elapsedMs,
    )
    return save(state, session)
  }

  function expire(state, at) {
    const session = state.session
    return session?.status === 'running' && session.deadlineAt <= at
      ? complete(state, session.deadlineAt)
      : state
  }

  function getSnapshot() {
    const at = now()
    const state = load()
    if (state.session?.status === 'running' && state.session.deadlineAt <= at) {
      return transaction(() => snapshot(expire(load(), at), at))
    }
    return snapshot(state, at)
  }

  function applyCommand(command) {
    return transaction(() => {
      const at = now()
      const state = expire(load(), at)
      const commandSignature = signature(command)
      const previous = readCommand.get(command.id)
      if (previous) {
        return { accepted: previous.signature === commandSignature, snapshot: snapshot(state, at) }
      }

      const current = state.session
      // The Android alarm may report the same completion after the server has advanced it.
      if (command.action === 'complete' && current?.id === command.sessionId && current.status === 'completed') {
        writeCommand.run(command.id, commandSignature)
        return { accepted: true, snapshot: snapshot(state, at) }
      }

      const result = command.revision === state.revision ? transition(state, command, at) : null
      if (!result) return { accepted: false, snapshot: snapshot(state, at) }

      writeCommand.run(command.id, commandSignature)
      return { accepted: true, snapshot: snapshot(result, at) }
    })
  }

  function transition(state, command, at) {
    const session = project(state.session, at)
    if (command.action === 'start') {
      if (session?.status === 'running' || session?.status === 'paused') return null

      return save(state, {
        id: command.id,
        title: command.title,
        taskId: command.taskId,
        plannedMs: command.plannedMs,
        startedAt: at,
        deadlineAt: at + command.plannedMs,
        remainingMs: command.plannedMs,
        elapsedMs: 0,
        status: 'running',
        completedAt: null,
      })
    }

    if (session?.id !== command.sessionId) return null
    switch (command.action) {
      case 'pause':
        return session.status === 'running'
          ? save(state, { ...session, status: 'paused', deadlineAt: null })
          : null
      case 'resume':
        return session.status === 'paused'
          ? save(state, { ...session, status: 'running', deadlineAt: at + session.remainingMs })
          : null
      case 'complete':
        return session.status === 'running' || session.status === 'paused' ? complete(state, at) : null
      case 'cancel':
        return session.status === 'running' || session.status === 'paused'
          ? save(state, { ...session, status: 'canceled', deadlineAt: null, remainingMs: 0 })
          : null
      default:
        return null
    }
  }

  function getCompletions(after) {
    const rows = readCompletions.all(after)
    return {
      cursor: rows.at(-1)?.sequence ?? after,
      completions: rows.map(({ sequence, ...completion }) => completion),
    }
  }

  function getAndroidUsage(day) {
    const row = readAndroidUsage.get(day)
    return row ? JSON.parse(row.report) : null
  }

  function putAndroidUsage(day, report) {
    const saved = saveAndroidUsage.get(day, report.capturedAt, JSON.stringify(report))
    return saved ? JSON.parse(saved.report) : getAndroidUsage(day)
  }

  return { getSnapshot, applyCommand, getCompletions, getAndroidUsage, putAndroidUsage, close: () => db.close() }
}
