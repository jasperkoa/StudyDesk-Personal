import { readFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { readArchivedSharedTasks } from '../src/main/archivedSharedTasks'

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }))

it('只读取历史任务快照，保留各次配对历史并跳过空组', async () => {
  vi.mocked(readFile).mockResolvedValue(JSON.stringify({ inboxes: {
    older: { lastSyncAt: 10, tasks: [{ id: 'a', title: '阅读', done: true, revision: 2 }] },
    recent: { lastSyncAt: 20, tasks: [{ id: 'b', title: '整理', done: false, revision: 1 }] },
    empty: { lastSyncAt: 30, tasks: [] }
  } }))
  expect(await readArchivedSharedTasks('fixture.json')).toEqual([
    { id: 'recent', savedAt: 20, tasks: [{ id: 'b', title: '整理', done: false }] },
    { id: 'older', savedAt: 10, tasks: [{ id: 'a', title: '阅读', done: true }] }
  ])
  expect(readFile).toHaveBeenCalledWith('fixture.json', 'utf8')
})

it('没有旧缓存时返回空结果', async () => {
  vi.mocked(readFile).mockRejectedValue(Object.assign(new Error('fixture'), { code: 'ENOENT' }))
  expect(await readArchivedSharedTasks('missing-fixture.json')).toEqual([])
})
