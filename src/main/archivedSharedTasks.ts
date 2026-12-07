import { readFile } from 'node:fs/promises'
import type { ArchivedSharedTasks } from '../shared/sharedTasks'

/** Read the previous local cache without opening its retired connection or modifying the file. */
export async function readArchivedSharedTasks(file: string): Promise<ArchivedSharedTasks[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const { inboxes } = JSON.parse(text) as { inboxes: Record<string, { tasks: unknown; lastSyncAt?: number }> }
  return Object.entries(inboxes).flatMap(([id, snapshot]) => {
    if (!Array.isArray(snapshot?.tasks)) return []
    const tasks = snapshot.tasks.flatMap((row) =>
      row && typeof row.id === 'string' && typeof row.title === 'string' && typeof row.done === 'boolean'
        ? [{ id: row.id, title: row.title, done: row.done }]
        : []
    )
    const savedAt = snapshot.lastSyncAt
    return tasks.length ? [{ id, savedAt: typeof savedAt === 'number' && savedAt > 0 && savedAt <= 8.64e15 ? savedAt : null, tasks }] : []
  }).sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
}
