<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import UrlPromptModal from '@/components/UrlPromptModal.vue'
import OnlineSearchModal from '@/components/OnlineSearchModal.vue'
import CampusFocusConnection from '@/components/CampusFocusConnection.vue'
import { CHIME_PRESETS, playChime } from '@/lib/audio'
import type { HotkeyFailure, OnlineTrack, ThemeMode } from '@/types'

const settings = useSettingsStore()
const ui = useUiStore()
const route = useRoute()
const reminderSettings = ref<HTMLElement>()

const themes: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
]
const accents = ['#4fae98', '#77b5e8', '#f28b82', '#e2a33e', '#a88ad8', '#e887b0']

const version = ref('')
let unsubHotkeys: (() => void) | null = null

onMounted(async () => {
  if (route.query.section === 'reminders') reminderSettings.value?.scrollIntoView()
  version.value = await window.api.app.getVersion()
  // 保存设置后主进程会重新注册并推结果过来，这里只负责拿首屏状态
  hotkeyFailures.value = await window.api.shortcuts.status()
  unsubHotkeys = window.api.shortcuts.onStatus((list) => (hotkeyFailures.value = list))
})
onUnmounted(() => {
  unsubHotkeys?.()
})

function setTheme(t: ThemeMode): void {
  settings.s.theme = t
  settings.save()
}
function setAccent(c: string): void {
  settings.setActiveAccent(c)
}
const isCustomAccent = computed(() => !accents.includes(settings.activeAccent))
function onCustomAccent(e: Event): void {
  setAccent((e.target as HTMLInputElement).value)
}
function save(): void {
  settings.save()
}

/* ---- 全局热键 ---- */

const hotkeyFailures = ref<HotkeyFailure[]>([])

function hotkeyError(action: HotkeyFailure['action']): string {
  const failure = hotkeyFailures.value.find((item) => item.action === action)
  if (!failure) return ''
  return failure.reason === 'taken'
    ? `${failure.accelerator} 已被其它程序占用，换一个组合试试`
    : `${failure.accelerator} 不是合法的组合键`
}

function saveWater(): void {
  const w = settings.s.water
  w.intervalMin = Math.max(5, Math.floor(w.intervalMin || 60))
  w.goalCups = Math.max(1, Math.floor(w.goalCups || 8))
  settings.save()
}
function saveHealth(): void {
  const h = settings.s.health
  h.sitIntervalMin = Math.max(5, Math.floor(h.sitIntervalMin || 45))
  h.eyeIntervalMin = Math.max(5, Math.floor(h.eyeIntervalMin || 20))
  settings.save()
}
async function doBackupExport(): Promise<void> {
  try {
    const res = await window.api.backup.export()
    if (res.canceled) return
    if (res.ok) ui.success('备份已导出')
    else ui.error(res.error || '导出失败了')
  } catch (err) {
    console.error('[backup] 导出异常', err)
    ui.error('导出失败了，稍后再试')
  }
}
async function doBackupImport(): Promise<void> {
  const confirmed = await ui.confirm({
    title: '导入备份并覆盖当前数据？',
    message: '导入会用备份文件替换现有的设置、日程、待办、书架、花园等全部数据。',
    confirmText: '导入'
  })
  if (!confirmed) return
  try {
    const res = await window.api.backup.import()
    if (res.canceled) return
    if (res.ok) ui.success('备份已恢复')
    else ui.error(res.error || '恢复失败了')
  } catch (err) {
    console.error('[backup] 导入异常', err)
    ui.error('恢复失败了，稍后再试')
  }
}

const showAppBgUrl = ref(false)
async function pickAppBgLocal(): Promise<void> {
  const p = await window.api.dialog.openFile([
    { name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }
  ])
  if (p) {
    settings.s.appBg = p
    settings.save()
  }
}
async function pickAppBgOnline(): Promise<void> {
  const p = await window.api.media.download(`https://picsum.photos/1920/1080?random=${Date.now()}`)
  if (p) {
    settings.s.appBg = p
    settings.save()
  }
}
async function onAppBgUrl(url: string): Promise<void> {
  const p = await window.api.media.download(url)
  showAppBgUrl.value = false
  if (p) {
    settings.s.appBg = p
    settings.save()
  }
}
function clearAppBg(): void {
  settings.s.appBg = ''
  settings.save()
}
function onAppBgOpacity(e: Event): void {
  settings.s.appBgOpacity = (e.target as HTMLInputElement).valueAsNumber
  settings.save()
}

function fileName(p: string): string {
  return p ? (p.split(/[\\/]/).pop() ?? p) : '未选择'
}
async function pickBellSound(which: 'onSound' | 'offSound'): Promise<void> {
  const p = await window.api.dialog.openFile([
    { name: '音频', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'] }
  ])
  if (p) {
    settings.s.bell[which] = p
    settings.save()
  }
}

const showBellUrl = ref(false)
const showBellSearch = ref(false)
const bellTarget = ref<'onSound' | 'offSound'>('onSound')
function openBellUrl(which: 'onSound' | 'offSound'): void {
  bellTarget.value = which
  showBellUrl.value = true
}
async function onBellUrl(url: string): Promise<void> {
  const p = await window.api.media.download(url)
  showBellUrl.value = false
  if (p) {
    settings.s.bell[bellTarget.value] = p
    settings.save()
  }
}
function openBellSearch(which: 'onSound' | 'offSound'): void {
  bellTarget.value = which
  showBellSearch.value = true
}
async function onPickBell(t: OnlineTrack): Promise<boolean> {
  const p = await window.api.media.download(t.url)
  if (!p) return false
  settings.s.bell[bellTarget.value] = p
  settings.save()
  return true
}
function soundLabel(v: string): string {
  if (v.startsWith('chime:')) {
    return '预设 · ' + (CHIME_PRESETS.find((p) => 'chime:' + p.id === v)?.label ?? '')
  }
  if (v) return v.split(/[\\/]/).pop() ?? v
  return '默认（清脆双音）'
}
function bellPresetVal(which: 'onSound' | 'offSound'): string {
  const v = settings.s.bell[which]
  return v.startsWith('chime:') ? v.slice(6) : v ? '__file__' : ''
}
function onBellPreset(which: 'onSound' | 'offSound', e: Event): void {
  const id = (e.target as HTMLSelectElement).value
  if (id === '__file__') return
  settings.s.bell[which] = id ? `chime:${id}` : ''
  settings.save()
}
function testSound(v: string): void {
  if (v.startsWith('chime:')) playChime(v.slice(6), settings.s.bell.volume)
  else if (v) {
    const a = new Audio(window.api.media.url(v))
    a.volume = settings.s.bell.volume
    void a.play().catch(() => playChime('ding', settings.s.bell.volume))
  } else playChime('ding', settings.s.bell.volume)
}
function onBellVolume(e: Event): void {
  settings.s.bell.volume = (e.target as HTMLInputElement).valueAsNumber
  settings.save()
}

</script>

<template>
  <div class="page">
    <h3 class="section-title">外观</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">主题</p>
          <p class="s-sub">选择浅色、深色，或跟随系统</p>
        </div>
        <div class="seg">
          <button
            v-for="t in themes"
            :key="t.value"
            class="seg-btn"
            :class="{ active: settings.s.theme === t.value }"
            @click="setTheme(t.value)"
          >
            {{ t.label }}
          </button>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">强调色</p>
          <p class="s-sub">
            用于高亮、按钮与选中态；最右侧可自选任意颜色。现在改的是<strong>{{
              settings.resolvedTheme === 'dark' ? '深色' : '浅色'
            }}</strong>主题这一套，另一套主题单独保存。
          </p>
        </div>
        <div class="swatches">
          <button
            v-for="c in accents"
            :key="c"
            class="swatch"
            :class="{ active: settings.activeAccent === c }"
            :style="{ background: c }"
            :aria-label="c"
            @click="setAccent(c)"
          />
          <label class="swatch custom" :class="{ active: isCustomAccent }" :style="isCustomAccent ? { background: settings.activeAccent } : {}" title="自定义颜色">
            <span v-if="!isCustomAccent">+</span>
            <input type="color" :value="settings.activeAccent" @input="onCustomAccent" />
          </label>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">应用背景图</p>
          <p class="s-sub">{{ settings.s.appBg ? '已设置（透明玻璃叠加于界面）' : '未设置' }}</p>
        </div>
        <div class="row wrap">
          <button class="btn btn-secondary btn-sm" @click="pickAppBgOnline">随机在线</button>
          <button class="btn btn-secondary btn-sm" @click="showAppBgUrl = true">从链接</button>
          <button class="btn btn-secondary btn-sm" @click="pickAppBgLocal">本地</button>
          <button class="btn btn-secondary btn-sm" @click="clearAppBg">清除</button>
        </div>
      </div>
      <div v-if="settings.s.appBg" class="setting-row">
        <div>
          <p class="s-title">界面透明度</p>
          <p class="s-sub">
            {{ Math.round(settings.s.appBgOpacity * 100) }}% · 100% 时侧边栏与内容底板完全透明
          </p>
        </div>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          :value="settings.s.appBgOpacity"
          @input="onAppBgOpacity"
        />
      </div>
    </div>

    <h3 class="section-title" style="margin-top: 22px">日程提示音</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">启用铃声</p>
          <p class="s-sub">有开始和结束时间的日程到点响铃</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.bell.enabled" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">开始提示音</p>
          <p class="s-sub">{{ soundLabel(settings.s.bell.onSound) }}</p>
        </div>
        <div class="row wrap">
          <select
            class="input input-sm select"
            :value="bellPresetVal('onSound')"
            @change="onBellPreset('onSound', $event)"
          >
            <option value="">默认</option>
            <option v-for="p in CHIME_PRESETS" :key="p.id" :value="p.id">{{ p.label }}</option>
            <option value="__file__" disabled>自定义文件</option>
          </select>
          <button class="btn btn-secondary btn-sm" @click="testSound(settings.s.bell.onSound)">试听</button>
          <button class="btn btn-secondary btn-sm" @click="openBellSearch('onSound')">在线</button>
          <button class="btn btn-secondary btn-sm" @click="openBellUrl('onSound')">链接</button>
          <button class="btn btn-secondary btn-sm" @click="pickBellSound('onSound')">本地</button>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">结束提示音</p>
          <p class="s-sub">{{ soundLabel(settings.s.bell.offSound) }}</p>
        </div>
        <div class="row wrap">
          <select
            class="input input-sm select"
            :value="bellPresetVal('offSound')"
            @change="onBellPreset('offSound', $event)"
          >
            <option value="">默认</option>
            <option v-for="p in CHIME_PRESETS" :key="p.id" :value="p.id">{{ p.label }}</option>
            <option value="__file__" disabled>自定义文件</option>
          </select>
          <button class="btn btn-secondary btn-sm" @click="testSound(settings.s.bell.offSound)">试听</button>
          <button class="btn btn-secondary btn-sm" @click="openBellSearch('offSound')">在线</button>
          <button class="btn btn-secondary btn-sm" @click="openBellUrl('offSound')">链接</button>
          <button class="btn btn-secondary btn-sm" @click="pickBellSound('offSound')">本地</button>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">铃声音量</p>
          <p class="s-sub">{{ Math.round(settings.s.bell.volume * 100) }}%</p>
        </div>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          :value="settings.s.bell.volume"
          @input="onBellVolume"
        />
      </div>
    </div>

    <h3 ref="reminderSettings" class="section-title" style="margin-top: 22px">喝水提醒</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">启用提醒</p>
          <p class="s-sub">按间隔弹出系统通知，记得补水</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.water.enabled" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">提醒间隔</p>
          <p class="s-sub">每隔多少分钟提醒一次</p>
        </div>
        <div class="row">
          <input
            v-model.number="settings.s.water.intervalMin"
            class="input input-sm num"
            type="number"
            min="5"
            @change="saveWater"
          />
          <span class="unit">分</span>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">每日目标</p>
          <p class="s-sub">仪表盘据此计算饮水进度</p>
        </div>
        <div class="row">
          <input
            v-model.number="settings.s.water.goalCups"
            class="input input-sm num"
            type="number"
            min="1"
            @change="saveWater"
          />
          <span class="unit">杯</span>
        </div>
      </div>
    </div>

    <h3 class="section-title" style="margin-top: 22px">健康提醒</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">久坐提醒</p>
          <p class="s-sub">久坐后提醒起身活动</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.health.sitEnabled" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">久坐间隔</p>
          <p class="s-sub">每隔多少分钟提醒</p>
        </div>
        <div class="row">
          <input
            v-model.number="settings.s.health.sitIntervalMin"
            class="input input-sm num"
            type="number"
            min="5"
            @change="saveHealth"
          />
          <span class="unit">分</span>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">护眼提醒</p>
          <p class="s-sub">20-20-20，定时远眺放松眼睛</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.health.eyeEnabled" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">护眼间隔</p>
          <p class="s-sub">每隔多少分钟提醒</p>
        </div>
        <div class="row">
          <input
            v-model.number="settings.s.health.eyeIntervalMin"
            class="input input-sm num"
            type="number"
            min="5"
            @change="saveHealth"
          />
          <span class="unit">分</span>
        </div>
      </div>
    </div>

    <h3 class="section-title" style="margin-top: 22px">通用</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">开机自启动</p>
          <p class="s-sub">登录系统后自动运行</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.autostart" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">桌面浮窗</p>
          <p class="s-sub">常驻置顶窗口显示时钟、日程和番茄计时，也可从托盘切换</p>
        </div>
        <label class="switch">
          <input v-model="settings.s.widget" type="checkbox" @change="save" />
          <span class="slider" />
        </label>
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">番茄钟开始/暂停热键</p>
          <p class="s-sub">全局快捷键，如 CommandOrControl+Alt+P</p>
          <p v-if="hotkeyError('toggleTimer')" class="s-error">{{ hotkeyError('toggleTimer') }}</p>
        </div>
        <input
          v-model="settings.s.hotkeys.toggleTimer"
          class="input input-sm hk"
          :class="{ invalid: hotkeyError('toggleTimer') }"
          @change="save"
        />
      </div>
      <div class="setting-row">
        <div>
          <p class="s-title">显示/隐藏窗口热键</p>
          <p class="s-sub">全局快捷键，如 CommandOrControl+Alt+S</p>
          <p v-if="hotkeyError('toggleWindow')" class="s-error">{{ hotkeyError('toggleWindow') }}</p>
        </div>
        <input
          v-model="settings.s.hotkeys.toggleWindow"
          class="input input-sm hk"
          :class="{ invalid: hotkeyError('toggleWindow') }"
          @change="save"
        />
      </div>
    </div>

    <CampusFocusConnection />

    <h3 class="section-title" style="margin-top: 22px">数据备份</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">备份 / 恢复全部数据</p>
          <p class="s-sub">将设置、日程、待办、统计、音乐、书架和倒数日等导出为单个 JSON 文件</p>
        </div>
        <div class="row">
          <button class="btn btn-secondary btn-sm" @click="doBackupImport">导入恢复</button>
          <button class="btn btn-secondary btn-sm" @click="doBackupExport">导出备份</button>
        </div>
      </div>
    </div>

    <h3 class="section-title" style="margin-top: 22px">音乐接口</h3>
    <div class="card">
      <div class="setting-row">
        <div class="update-info">
          <p class="s-title">歌单解析接口</p>
          <p class="s-sub">
            用于「导入网易云/QQ 歌单」与在线搜索。留空使用内置默认；公共接口可能不稳定，建议自建
            Meting-API / NeteaseCloudMusicApi 后填自己的地址（如 https://你的域名/api）。
          </p>
        </div>
        <input
          v-model="settings.s.musicApi"
          class="input input-sm"
          style="width: 240px"
          placeholder="留空用默认"
          @change="save"
        />
      </div>
    </div>

    <h3 class="section-title" style="margin-top: 22px">关于</h3>
    <div class="card">
      <div class="setting-row">
        <div>
          <p class="s-title">学习桌面 · 个人版</p>
          <p class="s-sub">版本 {{ version }}</p>
        </div>
      </div>
    </div>

    <UrlPromptModal
      v-if="showBellUrl"
      title="在线铃声链接"
      placeholder="音频直链 (mp3 / ogg / wav)…"
      @confirm="onBellUrl"
      @close="showBellUrl = false"
    />
    <OnlineSearchModal
      v-if="showBellSearch"
      :title="bellTarget === 'onSound' ? '在线搜索上课铃' : '在线搜索下课铃'"
      placeholder="输入关键词，如「上课铃」「下课铃」「校园铃声」…"
      :default-keyword="bellTarget === 'onSound' ? '上课铃声' : '下课铃声'"
      action-label="设为铃声"
      :close-after-pick="true"
      :on-pick="onPickBell"
      @close="showBellSearch = false"
    />
    <UrlPromptModal
      v-if="showAppBgUrl"
      title="应用背景图链接"
      placeholder="图片直链 (jpg / png / webp)…"
      @confirm="onAppBgUrl"
      @close="showAppBgUrl = false"
    />
  </div>
</template>

<style scoped>
.swatches {
  display: flex;
  gap: 10px;
}
.swatch {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid transparent;
  box-shadow: 0 0 0 1px var(--separator);
  transition: transform 0.12s var(--ease);
}
.swatch:hover {
  transform: scale(1.12);
}
.swatch.active {
  box-shadow: 0 0 0 2px var(--accent);
}
.swatch.custom {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 15px;
  font-weight: 800;
  position: relative;
  overflow: hidden;
}
.swatch.custom input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}
.hk {
  width: 240px;
  text-align: center;
}
.hk.invalid {
  border-color: var(--status-danger);
}
.s-error {
  margin-top: 4px;
  color: var(--status-danger);
  font-size: 12px;
  font-weight: 600;
}
.num {
  width: 64px;
  text-align: center;
}
.unit {
  font-size: 12.5px;
  color: var(--text-secondary);
}
.row.wrap {
  flex-wrap: wrap;
  justify-content: flex-end;
}
.update-info {
  flex: 1;
  min-width: 0;
}
</style>
