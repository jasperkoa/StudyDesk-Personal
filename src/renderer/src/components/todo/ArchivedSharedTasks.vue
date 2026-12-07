<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import type { ArchivedSharedTasks } from '../../../../shared/sharedTasks'

const archives = shallowRef<ArchivedSharedTasks[]>([])
const failed = shallowRef(false)
onMounted(async () => {
  try {
    archives.value = await window.api.todos.sharedArchive()
  } catch {
    failed.value = true
  }
})
</script>

<template>
  <details v-if="archives.length || failed" class="card shared-task-archive">
    <summary>历史共享任务</summary>
    <p v-if="failed" role="alert">读取历史共享任务失败。</p>
    <section v-for="archive in archives" :key="archive.id">
      <p v-if="archive.savedAt">保存于 {{ new Date(archive.savedAt).toLocaleString('zh-CN') }}</p>
      <ul>
        <li v-for="task in archive.tasks" :key="task.id">
          <span>{{ task.title }}</span>
          <span>{{ task.done ? '已完成' : '未完成' }}</span>
        </li>
      </ul>
    </section>
  </details>
</template>

<style scoped>
.shared-task-archive { padding: 12px 16px; }
.shared-task-archive summary { cursor: pointer; font-weight: 600; }
.shared-task-archive p { margin: 8px 0; color: var(--text-secondary); }
.shared-task-archive ul { list-style: none; padding: 0; }
.shared-task-archive li { display: flex; justify-content: space-between; gap: 12px; margin-top: 6px; }
.shared-task-archive li span:first-child { overflow-wrap: anywhere; }
.shared-task-archive li span:last-child { color: var(--text-secondary); white-space: nowrap; }
</style>
