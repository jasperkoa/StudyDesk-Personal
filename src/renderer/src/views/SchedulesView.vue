<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import AppModal from '@/components/AppModal.vue'
import { useSchedulesStore } from '@/stores/schedules'
import { useUiStore } from '@/stores/ui'
import { scheduleDayEntries } from '@/lib/scheduleStatus'
import { uid, type ScheduleItem } from '@/types'
import {
  isValidDateKey, isValidScheduleTime, repeatDuration, repeatStepMinutes, scheduleEndDate, scheduleOccursOn,
  SCHEDULE_REPEATS
} from '../../../shared/scheduleRange'

const schedules = useSchedulesStore()
const ui = useUiStore()
const route = useRoute()
const cursor = shallowRef(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
const selectedDate = shallowRef(formatDate(new Date()))
const showEditor = shallowRef(false)
const editingId = shallowRef('')
const exportingPdf = shallowRef(false)
const draft = reactive<ScheduleItem>(emptyDraft(selectedDate.value))
const timeEdited = shallowRef(false)

function pad(value: number): string { return String(value).padStart(2, '0') }
function formatDate(date: Date): string { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
function parseDate(value: string): Date { const [y, m, d] = value.split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1) }

watch(() => route.query.date, (key) => {
  if (!isValidDateKey(key)) return
  const day = parseDate(key)
  cursor.value = new Date(day.getFullYear(), day.getMonth(), 1)
  selectedDate.value = key
}, { immediate: true })

function emptyDraft(date: string): ScheduleItem {
  const now = Date.now()
  return { id: uid(), date, endDate: date, start: '09:00', end: '10:00', title: '', location: '', note: '', color: '#4f8fd8', allDay: false, repeat: 'none', repeatInterval: 1, repeatForever: false, createdAt: now, updatedAt: now }
}

const monthLabel = computed(() => cursor.value.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' }))
const monthDays = computed(() => {
  const first = new Date(cursor.value.getFullYear(), cursor.value.getMonth(), 1)
  const start = new Date(first)
  start.setDate(first.getDate() - first.getDay())
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    const key = formatDate(date)
    return { key, day: date.getDate(), outside: date.getMonth() !== cursor.value.getMonth(), events: schedules.items.filter((item) => scheduleOccursOn(item, key)) }
  })
})
const selectedEvents = computed(() => scheduleDayEntries(schedules.items, selectedDate.value))
const selectedLabel = computed(() => parseDate(selectedDate.value).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }))
const repeating = computed(() => draft.repeat !== 'none')
const editingSeries = computed(() => {
  const original = schedules.items.find((item) => item.id === editingId.value)
  return Boolean(original?.repeat && original.repeat !== 'none')
})
const repeatOptions = computed(() => SCHEDULE_REPEATS.filter((option) => !draft.allDay || !repeatStepMinutes(option.value)))
const repeatStep = computed(() => repeatStepMinutes(draft.repeat, draft.repeatInterval))

function changeRepeat(): void {
  if (!editingId.value && !timeEdited.value) {
    draft.end = draft.repeat === 'minutely' ? '09:01' : '10:00'
  }
  if (!repeating.value) {
    draft.repeatInterval = 1
    draft.repeatForever = false
    draft.endDate = draft.date
  } else if (draft.endDate === draft.date) {
    draft.repeatForever = true
  }
}

function repeatLabel(item: ScheduleItem): string {
  const option = SCHEDULE_REPEATS.find((entry) => entry.value === item.repeat)
  if (!option?.unit) return ''
  return item.repeatInterval && item.repeatInterval > 1 ? `每 ${item.repeatInterval} ${option.unit}` : option.label
}

const rangeError = computed(() => {
  if (!isValidDateKey(draft.date)) return '请选择开始日期。'
  if (!draft.repeatForever) {
    if (!isValidDateKey(draft.endDate)) return '请选择结束日期。'
    if (draft.endDate < draft.date) return '结束日期不能早于开始日期。'
  }
  if (repeating.value && (!Number.isSafeInteger(draft.repeatInterval) || !draft.repeatInterval || draft.repeatInterval < 1)) {
    return '重复间隔请填写正整数。'
  }
  if (draft.allDay) return ''
  if (!isValidScheduleTime(draft.start) || !isValidScheduleTime(draft.end)) return '请选择开始和结束时间。'
  if (repeating.value) {
    if (draft.start === draft.end) return '每次的开始和结束时间不能相同。'
    if (repeatStep.value && repeatDuration(draft) > repeatStep.value) {
      return '单次时长超过了重复间隔，请缩短时长或增大间隔。'
    }
    return ''
  }
  return draft.endDate === draft.date && draft.end <= draft.start ? '同一天的结束时间须晚于开始时间。' : ''
})

const repeatHint = computed(() => {
  if (!repeating.value || rangeError.value) return ''
  const pieces = [repeatLabel(draft)]
  if (draft.repeat === 'weekly') pieces.push(parseDate(draft.date).toLocaleDateString('zh-CN', { weekday: 'long' }))
  if (draft.repeat === 'monthly') pieces.push(`${parseDate(draft.date).getDate()} 日，缺少该日期的月份跳过`)
  if (repeatStep.value) pieces.push('从首次开始时间起连续重复，包含夜间')
  if (!draft.allDay && draft.end < draft.start) pieces.push('结束时间在次日')
  pieces.push(draft.repeatForever ? '长期重复' : `截至 ${draft.endDate}（含当天）`)
  return pieces.join(' · ')
})

function scheduleLabel(item: ScheduleItem): string {
  const endDate = scheduleEndDate(item)
  const repeat = repeatLabel(item)
  const time = item.allDay ? '全天' : `${item.start} - ${item.end}`
  if (repeat) return `${time}${endDate !== item.date ? '（次日结束）' : ''} · ${repeat}`
  if (endDate === item.date) return time
  return item.allDay ? `${item.date} 至 ${endDate} · 全天` : `${item.date} ${item.start} 至 ${endDate} ${item.end}`
}

function titleColors(value: string): { backgroundColor: string; color: string } {
  const hex = /^#[\da-f]{3}$/i.test(value) ? `#${value.slice(1).replace(/./g, '$&$&')}` : value
  const backgroundColor = /^#[\da-f]{6}$/i.test(hex) ? hex : '#4f8fd8'
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(backgroundColor.slice(offset, offset + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  return { backgroundColor, color: luminance > 0.179 ? '#000' : '#fff' }
}

function changeMonth(delta: number): void { cursor.value = new Date(cursor.value.getFullYear(), cursor.value.getMonth() + delta, 1) }
function selectDate(key: string): void { selectedDate.value = key }
function openCreate(date = selectedDate.value): void {
  timeEdited.value = false
  Object.assign(draft, emptyDraft(date))
  editingId.value = ''
  showEditor.value = true
}
function openEdit(occurrence: ScheduleItem): void {
  const item = schedules.items.find((entry) => entry.id === occurrence.id)!
  Object.assign(draft, item, { endDate: scheduleEndDate(item) })
  editingId.value = item.id
  showEditor.value = true
}
function setStartDate(date: string): void {
  if (!draft.endDate || draft.endDate === draft.date || (date && date > draft.endDate)) draft.endDate = date
  draft.date = date
}
function save(): void {
  if (!draft.title.trim() || rangeError.value) return
  const edited = Boolean(editingId.value)
  if (draft.repeatForever) draft.endDate = draft.date
  draft.title = draft.title.trim()
  if (edited) schedules.upsert(draft)
  else {
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...input } = draft
    schedules.add(input)
  }
  if (!edited || !scheduleOccursOn(draft, selectedDate.value)) selectedDate.value = draft.date
  const visibleDate = parseDate(selectedDate.value)
  cursor.value = new Date(visibleDate.getFullYear(), visibleDate.getMonth(), 1)
  showEditor.value = false
}
function remove(): void { if (editingId.value) schedules.remove(editingId.value); showEditor.value = false }
async function importTemplate(): Promise<void> {
  try {
    const data = await window.api.schedules.import()
    if (data) schedules.replaceAll(data as { items: ScheduleItem[] })
  } catch (error) {
    console.error('[schedules] 日程模板导入失败', error)
    ui.error('导入失败，请检查模板的日期、重复间隔和起止时间。')
  }
}
async function exportTemplate(): Promise<void> { await window.api.schedules.export() }
async function exportDayPdf(): Promise<void> {
  if (exportingPdf.value) return
  exportingPdf.value = true
  try {
    const saved = await window.api.schedules.exportDayPdf(selectedDate.value)
    if (saved) ui.success('当天计划表 PDF 已保存')
  } catch (error) {
    console.error('[schedules] 导出当天计划表失败', error)
    ui.error('PDF 导出失败，请稍后重试')
  } finally {
    exportingPdf.value = false
  }
}
</script>

<template>
  <div class="page schedule-page">
    <header class="schedule-head">
      <h2>日历</h2>
      <div class="schedule-actions"><button class="btn btn-secondary btn-sm" @click="importTemplate"><AppIcon name="download" :size="14" />导入模板</button><button class="btn btn-secondary btn-sm" @click="exportTemplate"><AppIcon name="upload" :size="14" />导出模板</button><button class="btn btn-secondary btn-sm" :disabled="exportingPdf" @click="exportDayPdf"><AppIcon name="download" :size="14" />{{ exportingPdf ? '生成中...' : '导出当天 PDF' }}</button><button class="btn btn-sm" @click="openCreate()"><AppIcon name="plus" :size="14" />新建日程</button></div>
    </header>
    <details class="template-guide"><summary>模板字段怎么填</summary><div class="guide-grid"><span><strong>date</strong> 开始日期，YYYY-MM-DD</span><span><strong>endDate</strong> 结束日期，单日可省略</span><span><strong>repeat</strong> none / minutely / hourly / daily / weekly / monthly</span><span><strong>repeatInterval</strong> 间隔，默认 1</span><span><strong>repeatForever</strong> true 为长期重复，false 时以 endDate 为截止日期</span><span><strong>start / end</strong> 时间，HH:mm</span><span><strong>title</strong> 主题，必填</span><span><strong>location</strong> 地点，可留空</span><span><strong>note</strong> 备注，可留空</span><span><strong>color</strong> 十六进制颜色</span><span><strong>allDay</strong> 全天填写 true/false</span></div><code>{ "items": [{ "date": "2026-09-01", "endDate": "2026-09-30", "repeat": "weekly", "start": "09:00", "end": "10:30", "title": "项目评审", "location": "会议室 A", "note": "", "color": "#4f8fd8", "allDay": false }] }</code></details>
    <div class="schedule-layout">
      <section class="calendar-panel">
        <div class="calendar-toolbar"><button class="icon-action" title="上个月" @click="changeMonth(-1)"><AppIcon name="chevron-left" :size="17" /></button><strong>{{ monthLabel }}</strong><button class="icon-action" title="下个月" @click="changeMonth(1)"><AppIcon name="chevron-right" :size="17" /></button><button class="today-btn" @click="cursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1); selectedDate = formatDate(new Date())">今天</button></div>
        <div class="week-labels"><span v-for="label in ['日','一','二','三','四','五','六']" :key="label">{{ label }}</span></div>
        <div class="month-grid">
          <button v-for="cell in monthDays" :key="cell.key" class="day-cell" :class="{ outside: cell.outside, selected: cell.key === selectedDate, today: cell.key === formatDate(new Date()) }" @click="selectDate(cell.key)">
            <time :datetime="cell.key" class="day-number">{{ cell.day }}</time>
            <span v-for="event in cell.events.slice(0, 3)" :key="event.id" class="day-event schedule-title" :style="titleColors(event.color)">{{ event.title }}</span>
            <span v-if="cell.events.length > 3" class="more-events">+{{ cell.events.length - 3 }}</span>
          </button>
        </div>
      </section>
      <aside class="agenda-panel">
        <div class="agenda-head"><div><p class="eyebrow">选中日期</p><h3>{{ selectedLabel }}</h3></div><button class="icon-action" title="在此日期新建" @click="openCreate()"><AppIcon name="plus" :size="17" /></button></div>
        <div v-if="selectedEvents.length" class="agenda-list">
          <button v-for="{ item: event, key } in selectedEvents" :key="key" class="agenda-item" @click="openEdit(event)">
            <span class="agenda-main">
              <strong class="schedule-title" :style="titleColors(event.color)">{{ event.title }}</strong>
              <small>{{ scheduleLabel(event) }}{{ event.location ? ` · ${event.location}` : '' }}</small>
              <small v-if="event.note">{{ event.note }}</small>
            </span>
            <AppIcon name="chevron-right" :size="15" />
          </button>
        </div>
        <div v-else class="agenda-empty"><AppIcon name="calendar" :size="24" /><p>这一天还没有安排</p><button class="btn btn-secondary btn-sm" @click="openCreate()">添加第一条日程</button></div>
      </aside>
    </div>
    <AppModal v-if="showEditor" :title="editingId ? '编辑日程' : '新建日程'" @close="showEditor = false">
      <div class="schedule-form">
        <label class="field"><span>主题</span><input v-model="draft.title" class="input" placeholder="例如：项目评审" /></label>
        <div class="field-row">
          <label class="field">
            <span>重复</span>
            <select v-model="draft.repeat" class="input" @change="changeRepeat">
              <option v-for="option in repeatOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label v-if="repeating" class="field">
            <span>重复间隔</span>
            <div class="interval-input">
              <input v-model.number="draft.repeatInterval" class="input" type="number" min="1" step="1"
                :list="draft.repeat === 'minutely' ? 'minute-intervals' : undefined" />
              <datalist v-if="draft.repeat === 'minutely'" id="minute-intervals">
                <option v-for="value in [1, 5, 10, 15, 20, 30, 45, 60]" :key="value" :value="value" />
              </datalist>
              <span>{{ repeatOptions.find((option) => option.value === draft.repeat)?.unit }}</span>
            </div>
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            <span>开始日期</span>
            <input :value="draft.date" class="input" type="date" @input="setStartDate(($event.target as HTMLInputElement).value)" />
          </label>
          <label v-if="!draft.repeatForever" class="field">
            <span>{{ repeating ? '重复截止日期' : '结束日期' }}</span>
            <input v-model="draft.endDate" :min="draft.date" class="input" type="date" />
          </label>
          <label v-else class="field">
            <span>重复截止日期</span>
            <button class="btn btn-secondary" @click="draft.repeatForever = false">设置截止日期</button>
          </label>
        </div>
        <div class="field-row">
          <label class="check-field"><input v-model="draft.allDay" :disabled="Boolean(repeatStep)" type="checkbox" /><span>全天</span></label>
          <label v-if="repeating" class="check-field"><input v-model="draft.repeatForever" type="checkbox" /><span>长期重复</span></label>
        </div>
        <div v-if="!draft.allDay" class="field-row" @input="timeEdited = true">
          <label class="field"><span>开始时间</span><input v-model="draft.start" class="input" type="time" /></label>
          <label class="field"><span>结束时间</span><input v-model="draft.end" class="input" type="time" /></label>
        </div>
        <p v-if="repeatHint" class="repeat-hint">{{ repeatHint }}</p>
        <p v-if="editingSeries" class="repeat-hint">保存或删除将应用到整个重复系列。</p>
        <p v-if="rangeError" class="range-error" role="alert">{{ rangeError }}</p>
        <label class="field"><span>地点</span><input v-model="draft.location" class="input" placeholder="选填" /></label>
        <label class="field"><span>备注</span><textarea v-model="draft.note" class="input" rows="3" placeholder="补充说明、链接或准备事项" /></label>
        <label class="field"><span>颜色</span><input v-model="draft.color" type="color" /></label>
      </div>
      <template #footer>
        <button v-if="editingId" class="btn btn-danger btn-sm" @click="remove">{{ editingSeries ? '删除整个系列' : '删除' }}</button>
        <button class="btn btn-secondary btn-sm" @click="showEditor = false">取消</button>
        <button class="btn btn-sm" :disabled="!draft.title.trim() || Boolean(rangeError)" @click="save">保存</button>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.schedule-page { max-width: 1180px; }
.schedule-head { display:flex; align-items:flex-end; justify-content:space-between; gap:24px; padding:10px 4px 20px; border-bottom:1px solid var(--separator); }
.schedule-head h2 { font-size:24px; line-height:1.25; }.schedule-head p:last-child { margin-top:7px; color:var(--text-secondary); font-size:13px; }.schedule-actions { display:flex; gap:8px; flex-wrap:wrap; }
.template-guide { margin-top:12px; padding:10px 12px; border:1px solid var(--border-subtle); border-radius:7px; background:var(--surface-muted); color:var(--text-secondary); font-size:12px; }.template-guide summary { cursor:pointer; color:var(--accent-strong); font-weight:700; }.guide-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 18px; margin-top:10px; }.guide-grid strong { color:var(--text-primary); font-family:monospace; }.template-guide code { display:block; margin-top:10px; overflow:auto; color:var(--text-tertiary); font-size:10px; white-space:pre-wrap; }
.schedule-layout { display:grid; grid-template-columns:minmax(0, 1fr) 330px; gap:18px; margin-top:18px; }.calendar-panel,.agenda-panel { border:1px solid var(--border-subtle); border-radius:8px; background:var(--surface-card); }.calendar-panel { padding:16px; }.calendar-toolbar { display:flex; align-items:center; gap:10px; margin-bottom:14px; }.calendar-toolbar strong { min-width:130px; text-align:center; font-size:16px; }.today-btn { margin-left:auto; padding:6px 10px; border:1px solid var(--border-subtle); border-radius:6px; background:var(--surface-muted); color:var(--text-secondary); font-size:12px; }.week-labels,.month-grid { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:5px; }.week-labels { margin-bottom:5px; color:var(--text-tertiary); font-size:11px; text-align:center; }.day-cell { min-height:88px; padding:7px; overflow:hidden; border:1px solid transparent; border-radius:6px; background:var(--surface-muted); text-align:left; }.day-cell:hover,.day-cell.selected { border-color:var(--accent); }.day-cell.outside { opacity:.48; }.day-cell.today .day-number { color:var(--accent); font-weight:800; }.day-number { display:block; margin-bottom:5px; color:var(--text-secondary); font-size:12px; }.day-event { margin-top:3px; padding:3px 5px; font-size:10px; }.more-events { display:block; margin-top:3px; color:var(--text-tertiary); font-size:10px; }
.agenda-panel { padding:16px; }.agenda-head { display:flex; align-items:flex-start; justify-content:space-between; padding-bottom:14px; border-bottom:1px solid var(--separator); }.agenda-head h3 { margin-top:5px; font-size:17px; }.agenda-list { display:flex; flex-direction:column; max-height: max(420px, 70vh); overflow-y: auto; }.agenda-item { display:flex; align-items:flex-start; gap:10px; width:100%; padding:13px 2px; border:0; border-bottom:1px solid var(--separator); background:transparent; color:var(--text-primary); text-align:left; }.agenda-main { display:flex; flex-direction:column; gap:4px; min-width:0; flex:1; }.agenda-main strong { padding:4px 7px; font-size:13px; }.agenda-main small { color:var(--text-secondary); font-size:11px; }.agenda-empty { display:flex; flex-direction:column; align-items:center; gap:10px; padding:48px 10px; color:var(--text-tertiary); text-align:center; }.agenda-empty p { font-size:12px; }.schedule-form { display:flex; flex-direction:column; gap:13px; }.field { display:flex; flex-direction:column; gap:6px; }.field > span { color:var(--text-secondary); font-size:12px; font-weight:700; }.field-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }.check-field { display:flex; align-items:center; gap:8px; color:var(--text-secondary); font-size:12px; font-weight:700; }.check-field input { width:18px; height:18px; }.schedule-form textarea { resize:vertical; }.schedule-form input[type='color'] { width:46px; height:30px; padding:2px; border:1px solid var(--border-subtle); border-radius:5px; background:var(--surface-muted); }
@media (max-width:900px) { .schedule-layout { grid-template-columns:1fr; } .agenda-panel { min-height:220px; } }.icon-action { width:30px; height:30px; display:inline-flex; align-items:center; justify-content:center; border:1px solid var(--border-subtle); border-radius:6px; background:var(--surface-muted); color:var(--text-secondary); }
.interval-input { display: flex; align-items: center; gap: 8px; white-space: nowrap; font-size: 13px; }
.interval-input input, .field { min-width: 0; }
.repeat-hint { font-size: 12px; line-height: 1.6; color: var(--text-secondary); }
.range-error { color: var(--status-danger); font-size: 12px; }
.schedule-title { display: block; overflow: hidden; border-radius: 4px; text-overflow: ellipsis; white-space: nowrap; }
</style>
