<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { screenTimeSourceLabel } from '@/lib/screenTimeLabels'
import { useUiStore } from '@/stores/ui'
import { parseScreenTimeText, type CampusAndroidUsageReport, type ScreenDevice, type ScreenTimeDay } from '../../../shared/screenTime'

const props = defineProps<{ date: string; campusReport: CampusAndroidUsageReport | null }>()
const emit = defineEmits<{ loaded: [date: string, day: ScreenTimeDay] }>()
const ui = useUiStore()
const devices = [
  { id: 'iphone', name: 'iPhone' },
  { id: 'android', name: 'Android' }
] as const

interface DurationInput {
  hours: number | ''
  minutes: number | ''
}

const fields = reactive<Record<ScreenDevice, DurationInput>>({
  iphone: { hours: '', minutes: '' },
  android: { hours: '', minutes: '' }
})
const day = shallowRef<ScreenTimeDay>({})
const loadedDate = ref('')
const hasCurrentDay = computed(() => loadedDate.value === props.date)
const loading = ref(true)
const loadFailed = ref(false)
const reload = ref(0)
const saving = ref<ScreenDevice | null>(null)
const manualOpen = ref(false)

function updateManualOpen(event: Event): void {
  manualOpen.value = (event.currentTarget as HTMLDetailsElement).open
}

function savedInput(device: ScreenDevice): DurationInput {
  const entry = day.value[device]
  return entry
    ? { hours: Math.floor(entry.minutes / 60), minutes: entry.minutes % 60 }
    : { hours: '', minutes: '' }
}

function applyRecord(device: ScreenDevice): void {
  fields[device] = savedInput(device)
}

function hasDraft(device: ScreenDevice): boolean {
  const saved = savedInput(device)
  return fields[device].hours !== saved.hours || fields[device].minutes !== saved.minutes
}

function valueOf(device: ScreenDevice): number | undefined {
  const { hours, minutes } = fields[device]
  if (hours === '' && minutes === '') return
  const h = hours === '' ? 0 : hours
  const m = minutes === '' ? 0 : minutes
  const total = h * 60 + m
  if (Number.isInteger(h) && Number.isInteger(m) && h >= 0 && m >= 0 && m < 60 && total <= 1500) {
    return total
  }
}

function currentLabel(device: ScreenDevice): string {
  const entry = day.value[device]
  if (!entry) return '未录入'
  return `${formatMinutes(entry.minutes)} · ${screenTimeSourceLabel(entry.source)}`
}

function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return hours ? `${hours} 小时 ${minutes} 分钟` : `${minutes} 分钟`
}

watch([() => props.date, reload], async ([date], _previous, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  loading.value = !hasCurrentDay.value
  loadFailed.value = false
  try {
    const data = await window.api.screenTime.getDay(date)
    if (stale) return
    const refresh = devices.filter(({ id }) => !hasCurrentDay.value || !hasDraft(id))
    day.value = data
    loadedDate.value = date
    for (const device of refresh) applyRecord(device.id)
    emit('loaded', date, data)
  } catch (err) {
    if (stale) return
    console.error('[screen-time] 无法读取屏幕使用时间', err)
    loadFailed.value = true
  } finally {
    if (!stale) loading.value = false
  }
}, { immediate: true })

async function save(device: ScreenDevice): Promise<void> {
  if (!hasCurrentDay.value || saving.value) return
  const minutes = valueOf(device)
  if (minutes === undefined) return
  const date = props.date
  saving.value = device
  try {
    const data = await window.api.screenTime.save(date, device, minutes)
    if (props.date === date) {
      day.value = data
      applyRecord(device)
      emit('loaded', date, data)
    }
    ui.success('已保存屏幕使用时间')
  } catch (err) {
    console.error('[screen-time] 无法保存屏幕使用时间', err)
    ui.error('屏幕使用时间未保存')
  } finally {
    saving.value = null
  }
}

function pasteDuration(event: ClipboardEvent, device: ScreenDevice): void {
  const total = parseScreenTimeText(event.clipboardData?.getData('text') ?? '')
  if (total === undefined) return
  event.preventDefault()
  fields[device].hours = Math.floor(total / 60)
  fields[device].minutes = total % 60
}

</script>

<template>
  <section class="card screen-time-card" aria-labelledby="screen-time-title">
    <h2 id="screen-time-title">手机屏幕使用时间</h2>
    <div v-if="campusReport" class="screen-time-row campus-android-total">
      <div class="screen-time-device">
        <strong>Android · {{ formatMinutes(campusReport.totalMinutes) }}</strong>
        <span>{{ campusReport.deviceName }} · 校园同步</span>
      </div>
    </div>
    <p v-else class="screen-time-hint">暂无同步的手机用量。</p>
    <details class="screen-time-local" @toggle="updateManualOpen">
      <summary>手动补记</summary>
      <p v-if="manualOpen && loading" class="screen-time-hint" role="status">正在读取本机记录…</p>
      <div v-if="manualOpen && loadFailed" class="screen-time-error" role="alert">
        屏幕使用时间读取失败
        <button type="button" class="btn-link" @click="reload++">重试</button>
      </div>
      <template v-if="manualOpen && hasCurrentDay">
        <form
          v-for="device in devices"
          :key="device.id"
          class="screen-time-row"
          :aria-label="`${device.name} 屏幕使用时间`"
          @submit.prevent="save(device.id)"
        >
          <div class="screen-time-device">
            <strong>{{ device.id === 'android' && campusReport ? 'Android 本机记录' : device.name }}</strong>
            <span>{{ currentLabel(device.id) }}</span>
          </div>
          <div class="screen-time-fields">
            <label>
              <input
                v-model="fields[device.id].hours"
                type="number"
                inputmode="numeric"
                class="input input-sm screen-time-amount"
                :aria-label="`${device.name} 小时`"
                :disabled="saving !== null"
                min="0"
                max="25"
                step="1"
                @paste="pasteDuration($event, device.id)"
              />
              小时
            </label>
            <label>
              <input
                v-model="fields[device.id].minutes"
                type="number"
                inputmode="numeric"
                class="input input-sm screen-time-amount"
                :aria-label="`${device.name} 分钟`"
                :disabled="saving !== null"
                min="0"
                max="59"
                step="1"
                @paste="pasteDuration($event, device.id)"
              />
              分钟
            </label>
            <button
              class="btn btn-secondary btn-sm"
              type="submit"
              :disabled="saving !== null || valueOf(device.id) === undefined"
            >
              {{ saving === device.id ? '保存中…' : '保存' }}
            </button>
          </div>
        </form>
      </template>
    </details>
  </section>
</template>

<style scoped>
.screen-time-card h2 {
  font-size: 15px;
  margin: 0;
}
.screen-time-hint,
.screen-time-device span,
.screen-time-fields label {
  color: var(--text-secondary);
  font-size: 12.5px;
}
.screen-time-hint,
.screen-time-error {
  margin-top: 8px;
}
.screen-time-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--separator);
}
.screen-time-device {
  display: grid;
  gap: 4px;
}
.screen-time-fields,
.screen-time-fields label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.input.screen-time-amount {
  width: 62px;
  padding-inline: 8px;
}
.screen-time-error {
  color: var(--status-danger);
}
.screen-time-local {
  margin-top: 12px;
}
.screen-time-local summary {
  width: fit-content;
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
}
</style>
