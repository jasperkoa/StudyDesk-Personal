export interface ArchivedSharedTasks {
  id: string
  savedAt: number | null
  tasks: Array<{ id: string; title: string; done: boolean }>
}
