<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import ScreenTimeCard from '@/components/ScreenTimeCard.vue'
import { screenTimeSourceLabel } from '@/lib/screenTimeLabels'
import { useClock } from '@/composables/useClock'
import { useCampusFocusStore } from '@/stores/campusFocus'
import { dayKeyOf, useStatsStore } from '@/stores/stats'
import { useWaterStore } from '@/stores/water'
import { useUiStore } from '@/stores/ui'
import { WELLNESS_KINDS as kinds, type WellnessAction, type WellnessDay, type WellnessKind } from '../../../shared/wellness'
import type { CampusAndroidUsageDay, ScreenTimeDay } from '../../../shared/screenTime'
import type { DailyReportAnalysisResult, DailyReportRequest } from '../../../shared/dailyReport'

const route = useRoute()
const stats = useStatsStore()
const water = useWaterStore()
const ui = useUiStore()
const campus = useCampusFocusStore()
const { now } = useClock()
const today = computed(() => dayKeyOf(now.value))
const historyDate = ref('')
const date = computed(() => historyDate.value || today.value)
const isToday = computed(() => date.value === today.value)
const reportDays = ref<DailyReportRequest['days']>(1)
const reportAction = ref<'export' | 'analyze' | null>(null)
const reportAnalysis = shallowRef<Extract<DailyReportAnalysisResult, { status: 'complete' }>>()
const analysisError = ref('')
const cancellingAnalysis = ref(false)
let summaryOpen = true

const reminders = {
  water: { title: '喝水', message: '喝完后记一杯。', done: '喝了一杯' },
  sit: { title: '起身活动', message: '起来走走，活动一下。', done: '已起身' },
  eye: { title: '护眼', message: '看向远处，休息 20 秒。', done: '已远眺' }
} satisfies Record<WellnessKind, { title: string; message: string; done: string }>

const focus = computed(() => stats.daily[date.value] ?? { focusMinutes: 0, pomodoros: 0 })
const cups = computed(() => water.days[date.value] ?? 0)
const taskTotals = computed(() => {
  const list = new Map<string, { name: string; minutes: number }>()
  for (const session of stats.sessions) {
    if (dayKeyOf(new Date(session.startAt)) !== date.value) continue
    const key = session.targetId ? `id:${session.targetId}` : `name:${session.targetName}`
    const minutes = (list.get(key)?.minutes ?? 0) + session.minutes
    list.set(key, { name: session.targetName || '未绑定任务', minutes })
  }
  return [...list].sort(([, a], [, b]) => b.minutes - a.minutes)
})
const unassignedMinutes = computed(() =>
  Math.max(0, focus.value.focusMinutes - taskTotals.value.reduce((sum, [, row]) => sum + row.minutes, 0))
)

const snapshot = shallowRef<{ date: string; day: WellnessDay | null; pending: WellnessKind[] }>()
const activity = computed(() => (snapshot.value?.date === date.value ? snapshot.value.day : null))
const pending = computed(() => (snapshot.value?.date === date.value ? snapshot.value.pending : []))
const revision = ref(0)
const busy = ref(false)
const readError = ref('')
const screenTime = shallowRef<{ date: string; day: ScreenTimeDay }>()
const androidFocus = computed(() => screenTime.value?.date === date.value ? screenTime.value.day.androidFocus : undefined)
const campusConfigured = computed(() => !!campus.status.endpoint)
const campusUsageResult = shallowRef<{ date: string; endpoint: string; usage: CampusAndroidUsageDay }>()
const campusUsage = computed(() => campusUsageResult.value?.date === date.value &&
  campusUsageResult.value.endpoint === campus.status.endpoint ? campusUsageResult.value.usage : undefined)
const campusReport = computed(() => campusUsage.value?.report ?? null)
const androidApps = computed(() => campusReport.value?.apps ??
  (screenTime.value?.date === date.value ? screenTime.value.day.androidApps : undefined))
const androidAppsExpanded = ref(true)
const campusUsageLoading = ref(false)
const usageRevision = ref(0)
const campusUsageSource = computed(() => {
  if (!campusReport.value) return ''
  const { deviceName, capturedAt } = campusReport.value
  const timestamp = new Date(capturedAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
  return `${deviceName} · ${campusUsage.value?.state === 'offline' ? '最近一次同步' : '校园同步'} · ${timestamp}`
})
let stopWellness: (() => void) | undefined
let usageTimer: ReturnType<typeof setInterval> | undefined

watch(() => route.query.today, () => {
  historyDate.value = ''
})

watch([date, revision], async ([key], _previous, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  try {
    const [day, due] = await Promise.all([
      window.api.wellness.getDay(key),
      key === today.value ? window.api.wellness.getPending() : Promise.resolve([])
    ])
    if (!stale) {
      snapshot.value = { date: key, day, pending: due }
      readError.value = ''
    }
  } catch (err) {
    if (!stale) {
      console.error('[daily-summary] 无法读取提醒记录', err)
      readError.value = '提醒记录读取失败'
    }
  }
}, { immediate: true })

watch([date, () => campus.status.endpoint, usageRevision], async ([key, endpoint], _previous, onCleanup) => {
  campusUsageLoading.value = false
  if (!endpoint) return
  let stale = false
  onCleanup(() => { stale = true })
  campusUsageLoading.value = true
  try {
    const usage = await window.api.campusFocus.getAndroidUsage(key)
    if (!stale) campusUsageResult.value = { date: key, endpoint, usage }
  } catch {
    if (!stale) campusUsageResult.value = {
      date: key, endpoint, usage: { state: 'offline', report: campusReport.value, message: '暂时无法读取校园同步的安卓用量' }
    }
  } finally {
    if (!stale) campusUsageLoading.value = false
  }
}, { immediate: true })

function refreshUsageWhileVisible(): void {
  if (campusConfigured.value && !campusUsageLoading.value && document.visibilityState === 'visible') usageRevision.value++
}

onMounted(() => {
  stopWellness = window.api.wellness.onChanged(() => { revision.value++ })
  void campus.init()
  usageTimer = setInterval(refreshUsageWhileVisible, 45_000)
  document.addEventListener('visibilitychange', refreshUsageWhileVisible)
})
onUnmounted(() => {
  summaryOpen = false
  if (reportAction.value === 'analyze') void cancelReportAnalysis()
  stopWellness?.()
  clearInterval(usageTimer)
  document.removeEventListener('visibilitychange', refreshUsageWhileVisible)
})

function selectDate(key: string): void {
  historyDate.value = key && key < today.value ? key : ''
}

function shiftDate(days: number): void {
  const selected = new Date(`${date.value}T00:00:00`)
  selected.setDate(selected.getDate() + days)
  selectDate(dayKeyOf(selected))
}

async function exportReport(): Promise<void> {
  if (reportAction.value) return
  reportAction.value = 'export'
  try {
    const saved = await window.api.dailyReport.export({ endDate: date.value, days: reportDays.value })
    if (saved) ui.success('已导出日报数据')
  } catch {
    ui.error('导出失败，请检查所选日期和保存位置。')
  } finally {
    reportAction.value = null
  }
}

async function analyzeReport(): Promise<void> {
  if (reportAction.value) return
  const request = { endDate: date.value, days: reportDays.value }
  const period = request.days === 1 ? request.endDate : `${request.endDate} 及之前共 ${request.days} 天`
  const confirmed = await ui.confirm({
    title: '用本机 Codex 分析日报',
    message: `将 ${period} 的专注、设备用量和提醒统计交给已登录的 Codex 分析。`,
    confirmText: '开始分析'
  })
  if (!confirmed || !summaryOpen || reportAction.value) return
  reportAction.value = 'analyze'
  analysisError.value = ''
  reportAnalysis.value = undefined
  try {
    const result = await window.api.dailyReport.analyze(request)
    if (result.status === 'complete') reportAnalysis.value = result
  } catch (error) {
    analysisError.value = error instanceof Error
      ? error.message.replace(/^Error invoking remote method 'daily-report:analyze': (?:Error: )?/, '')
      : '未能分析日报，请重试。'
  } finally {
    reportAction.value = null
    cancellingAnalysis.value = false
  }
}

async function cancelReportAnalysis(): Promise<void> {
  if (cancellingAnalysis.value) return
  cancellingAnalysis.value = true
  try {
    await window.api.dailyReport.cancelAnalysis()
  } catch {
    cancellingAnalysis.value = false
    if (summaryOpen) ui.error('未能取消分析，请重试。')
  }
}

function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} 小时${rest ? ` ${rest} 分钟` : ''}`
}

function appDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`
  const minutes = duration(Math.floor(seconds / 60))
  return seconds % 60 ? `${minutes} ${seconds % 60} 秒` : minutes
}

function activeDuration(seconds: number | undefined): string {
  if (seconds === undefined) return '暂无记录'
  return seconds > 0 && seconds < 60 ? '不足 1 分钟' : duration(Math.floor(seconds / 60))
}

const longest = computed(() => activeDuration(activity.value?.longestActiveSeconds))
const totalActive = computed(() => activeDuration(activity.value?.totalActiveSeconds))

async function record(write: () => Promise<void>, message: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await write()
    revision.value++
    ui.success(message)
  } catch (err) {
    console.error('[daily-summary] 保存记录失败', err)
    ui.error('记录未保存')
  } finally {
    busy.value = false
  }
}

function act(kind: WellnessKind, action: WellnessAction): void {
  const message = action === 'done' ? reminders[kind].done : action === 'snooze' ? '5 分钟后再提醒' : '已跳过本次提醒'
  void record(async () => {
    await window.api.wellness.act(kind, action)
    if (kind === 'water' && action === 'done') await water.load()
  }, message)
}

function acceptScreenTime(date: string, day: ScreenTimeDay): void {
  screenTime.value = { date, day }
}

async function copySummary(): Promise<void> {
  const lines = [
    `${date.value} 每日总结`,
    `专注 ${duration(focus.value.focusMinutes)} · 完成 ${focus.value.pomodoros} 段`,
    ...taskTotals.value.map(([, item]) => `- ${item.name} · ${duration(item.minutes)}`),
    ...(unassignedMinutes.value ? [`- 早期记录 · ${duration(unassignedMinutes.value)}`] : []),
    `饮水 ${cups.value} 杯`,
    `电脑活跃用时（估算） ${totalActive.value}`,
    `最长连续用电脑（估算） ${longest.value}`
  ]
  if (androidFocus.value) {
    lines.push(`安卓本地专注 ${duration(androidFocus.value.minutes)} · 完成 ${androidFocus.value.sessions} 段`)
  }
  if (activity.value) {
    for (const kind of kinds) {
      const row = activity.value.reminders[kind]
      lines.push(`${reminders[kind].title} · 提醒 ${row.prompted} 次 · 已记录 ${row.done} 次 · 跳过 ${row.skipped} 次`)
    }
  }
  const selectedScreenTime = screenTime.value?.date === date.value ? screenTime.value.day : undefined
  const describeScreenTime = (entry: NonNullable<ScreenTimeDay['android']>): string =>
    `${duration(entry.minutes)}（${screenTimeSourceLabel(entry.source)}）`
  if (selectedScreenTime?.iphone) {
    lines.push(`iPhone 屏幕使用时间 · ${describeScreenTime(selectedScreenTime.iphone)}`)
  }
  if (campusReport.value) {
    lines.push(`Android 屏幕使用时间 · ${duration(campusReport.value.totalMinutes)}（${campusUsageSource.value}）`)
  } else if (selectedScreenTime?.android) {
    lines.push(`Android 屏幕使用时间 · ${describeScreenTime(selectedScreenTime.android)}`)
  }
  if (androidApps.value?.length) {
    lines.push('安卓应用使用时长', ...androidApps.value.map(app => `- ${app.label} · ${appDuration(app.seconds)}`))
  } else if (androidApps.value) {
    lines.push('安卓应用使用时长 · 当天没有记录到应用前台使用')
  }
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    ui.success('已复制总结')
  } catch {
    ui.error('无法写入剪贴板')
  }
}
</script>

<template>
  <div class="page summary-page">
    <div class="summary-toolbar">
      <div class="date-controls">
        <button type="button" class="btn-icon" aria-label="前一天" @click="shiftDate(-1)">
          <AppIcon name="chevron-left" />
        </button>
        <input
          aria-label="总结日期"
          class="input summary-date"
          type="date"
          :value="date"
          :max="today"
          @change="selectDate(($event.target as HTMLInputElement).value)"
        />
        <button type="button" class="btn-icon" aria-label="后一天" :disabled="isToday" @click="shiftDate(1)">
          <AppIcon name="chevron-right" />
        </button>
        <button v-if="!isToday" type="button" class="btn btn-secondary btn-sm" @click="selectDate(today)">回到今天</button>
      </div>
      <div class="row-actions">
        <select v-model.number="reportDays" aria-label="导出和分析范围" class="input input-sm report-period" :disabled="reportAction !== null">
          <option :value="1">当天</option>
          <option :value="7">近 7 天</option>
          <option :value="30">近 30 天</option>
        </select>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="reportAction !== null" @click="exportReport">
          {{ reportAction === 'export' ? '正在准备…' : '导出数据' }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="reportAction !== null" @click="analyzeReport">
          用本机 Codex 分析
        </button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!stats.loaded || !!stats.error || !!readError" @click="copySummary">
          复制总结
        </button>
      </div>
    </div>

    <section v-if="reportAction === 'analyze' || reportAnalysis || analysisError" class="card detail-card" aria-labelledby="report-analysis-title">
      <div class="detail-heading">
        <h2 id="report-analysis-title">Codex 日报分析</h2>
        <button v-if="reportAction === 'analyze'" type="button" class="btn btn-secondary btn-sm" :disabled="cancellingAnalysis" @click="cancelReportAnalysis">
          {{ cancellingAnalysis ? '正在取消…' : '取消分析' }}
        </button>
      </div>
      <p v-if="reportAction === 'analyze'" class="summary-note" role="status">正在整理数据并等待 Codex 返回结果…</p>
      <p v-else-if="analysisError" class="summary-note" role="alert">{{ analysisError }}</p>
      <template v-else-if="reportAnalysis">
        <p class="summary-note">{{ reportAnalysis.startDate === reportAnalysis.endDate ? reportAnalysis.endDate : `${reportAnalysis.startDate} 至 ${reportAnalysis.endDate}` }}</p>
        <div class="report-analysis-text" aria-live="polite">{{ reportAnalysis.text }}</div>
      </template>
    </section>

    <section v-if="isToday && pending.length" class="card reminder-card" aria-label="待处理提醒">
      <h2>待处理提醒</h2>
      <div v-for="kind in pending" :key="kind" class="reminder-row">
        <div>
          <strong>{{ reminders[kind].title }}</strong>
          <p>{{ reminders[kind].message }}</p>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-sm" :disabled="busy" @click="act(kind, 'done')">{{ reminders[kind].done }}</button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="act(kind, 'snooze')">5 分钟后</button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="act(kind, 'skip')">跳过</button>
        </div>
      </div>
    </section>

    <div class="summary-metrics">
      <section class="card metric">
        <p><AppIcon name="timer" /> 专注用时</p>
        <strong>{{ stats.error ? '读取失败' : duration(focus.focusMinutes) }}</strong>
        <small v-if="!stats.error">完成 {{ focus.pomodoros }} 段</small>
        <small v-if="androidFocus">
          安卓本地专注 {{ duration(androidFocus.minutes) }} · 完成 {{ androidFocus.sessions }} 段
        </small>
      </section>
      <section class="card metric">
        <p><AppIcon name="drop" /> 饮水记录</p>
        <strong>{{ cups }} 杯</strong>
        <div v-if="isToday" class="row-actions">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="record(water.addCup, '已记一杯')">＋记一杯</button>
          <button type="button" class="btn-link" :disabled="busy || cups === 0" @click="record(water.removeCup, '已减一杯')">撤销一杯</button>
        </div>
      </section>
      <section class="card metric">
        <p><AppIcon name="monitor" /> 电脑活跃用时</p>
        <strong>{{ totalActive }}</strong>
        <small>最长连续用电脑 {{ longest }}，按键鼠活动估算</small>
      </section>
    </div>

    <ScreenTimeCard :date="date" :campus-report="campusReport" @loaded="acceptScreenTime" />

    <section class="card detail-card" aria-labelledby="android-app-time-title">
      <div class="detail-heading">
        <h2 id="android-app-time-title">安卓应用使用时长</h2>
        <div v-if="campusConfigured || androidApps?.length" class="row-actions">
          <button v-if="campusConfigured" type="button" class="btn btn-secondary btn-sm"
            :disabled="campusUsageLoading" @click="usageRevision++">
            {{ campusUsageLoading ? '正在刷新…' : '刷新安卓用量' }}
          </button>
          <button v-if="androidApps?.length" type="button" class="btn btn-secondary btn-sm"
            :aria-expanded="androidAppsExpanded" aria-controls="android-app-time-table"
            @click="androidAppsExpanded = !androidAppsExpanded">
            {{ androidAppsExpanded ? '收起详情' : '展开详情' }}
          </button>
        </div>
      </div>
      <p v-if="campusUsageSource" class="summary-note campus-usage-source">{{ campusUsageSource }}</p>
      <p v-else-if="campusConfigured && androidApps" class="summary-note">显示本机已有的安卓应用记录。</p>
      <p v-if="campusUsage?.message" class="summary-note" role="status">{{ campusUsage.message }}</p>
      <table v-if="androidApps?.length" v-show="androidAppsExpanded" id="android-app-time-table" class="summary-table android-app-time">
        <thead><tr><th scope="col">应用</th><th scope="col">前台用时</th></tr></thead>
        <tbody>
          <tr v-for="app in androidApps" :key="app.package">
            <th scope="row" :title="app.package">{{ app.label }}</th>
            <td>{{ appDuration(app.seconds) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="summary-note">
        <template v-if="androidApps">这一天没有应用前台使用记录。</template>
        <template v-else-if="campusUsageLoading">正在读取安卓用量…</template>
        <template v-else-if="campusUsage?.state === 'offline'">这一天还没有缓存的应用明细。</template>
        <template v-else-if="campusConfigured">这一天还没有校园同步记录。请在安卓系统中为学习桌面开启「使用情况访问权限」，再回到应用同步用量。</template>
        <template v-else>这一天没有应用明细。可在设置中连接校园同步。</template>
      </p>
    </section>

    <div class="summary-details">
      <section class="card detail-card">
        <h2>任务用时</h2>
        <table v-if="taskTotals.length" class="summary-table">
          <thead><tr><th scope="col">任务</th><th scope="col">用时</th></tr></thead>
          <tbody>
            <tr v-for="[key, item] in taskTotals" :key="key">
              <th scope="row">{{ item.name }}</th>
              <td>{{ duration(item.minutes) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else-if="!unassignedMinutes" class="summary-note">{{ stats.error || '这一天没有专注明细。' }}</p>
        <p v-if="unassignedMinutes" class="summary-note">另有 {{ duration(unassignedMinutes) }} 的早期记录，未保存任务明细。</p>
      </section>

      <section class="card detail-card">
        <div class="detail-heading">
          <h2>健康提醒</h2>
          <RouterLink :to="{ name: 'settings', query: { section: 'reminders' } }" class="btn-link">提醒设置</RouterLink>
        </div>
        <p v-if="readError" class="summary-note" role="alert">{{ readError }}</p>
        <table v-if="activity" class="summary-table">
          <thead>
            <tr><th scope="col">类别</th><th scope="col">已提醒</th><th scope="col">已记录</th><th scope="col">已跳过</th></tr>
          </thead>
          <tbody>
            <tr v-for="kind in kinds" :key="kind">
              <th scope="row">{{ reminders[kind].title }}</th>
              <td>{{ activity.reminders[kind].prompted }}</td>
              <td>{{ activity.reminders[kind].done }}</td>
              <td>{{ activity.reminders[kind].skipped }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else-if="!readError" class="summary-note">这一天没有健康提醒记录。</p>
        <div v-if="isToday" class="row-actions manual-actions">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="act('sit', 'done')">记录起身</button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="act('eye', 'done')">记录远眺</button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.summary-page {
  display: grid;
  gap: 16px;
}
.summary-toolbar,
.reminder-row,
.detail-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.date-controls,
.row-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.summary-date {
  width: auto;
  min-height: 34px;
}
.report-period {
  width: auto;
}
.report-analysis-text {
  margin-top: 10px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.summary-metrics,
.summary-details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 16px;
}
.summary-details {
  grid-template-columns: repeat(auto-fit, minmax(255px, 1fr));
}
.metric {
  display: grid;
  align-content: start;
  gap: 8px;
}
.metric p,
.summary-note,
.reminder-row p,
.metric small {
  color: var(--text-secondary);
}
.metric strong {
  font-size: 22px;
}
.detail-card h2,
.reminder-card h2 {
  font-size: 15px;
  margin: 0;
}
.reminder-row,
.manual-actions {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--separator);
}
.reminder-row p {
  margin-top: 3px;
}
.summary-table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 10px;
}
.summary-table th,
.summary-table td {
  padding: 8px 4px;
  text-align: right;
  border-bottom: 1px solid var(--separator);
}
.summary-table th:first-child {
  text-align: left;
  overflow-wrap: anywhere;
}
.summary-table tbody th {
  font-weight: 500;
}
.summary-table thead th {
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.summary-note {
  margin-top: 10px;
}
</style>
