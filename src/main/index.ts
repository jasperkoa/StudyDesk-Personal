import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  protocol,
  net,
  Notification,
  powerMonitor,
  dialog,
  globalShortcut,
  nativeImage,
  safeStorage,
  screen,
  type NativeImage,
  type WebContents
} from 'electron'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { writeFile } from 'fs/promises'
import { createStores, JsonStore, type AppStores } from './store'
import { isServableMediaPath } from './mediaPath'
import { PomodoroEngine, type PomodoroMode } from './pomodoro'
import { nonCampusDayTotals } from './focusStats'
import { CampusFocusClient } from './campusFocus'
import { buildDailyReport } from './dailyReport'
import { analyzeDailyReportWithCodex, MAX_CODEX_REPORT_BYTES } from './dailyReportCodex'
import { CampusPomodoro } from './campusPomodoro'
import { BellScheduler } from './scheduler'
import { WellnessReminder } from './wellness'
import { WELLNESS_KINDS, type WellnessAction, type WellnessKind } from '../shared/wellness'
import { getScreenTimeDay, saveScreenTime } from './screenTime'
import { readArchivedSharedTasks } from './archivedSharedTasks'
import type { ScreenDevice } from '../shared/screenTime'
import type { DailyReportAnalysisResult } from '../shared/dailyReport'
import { TodoReminder } from './reminders'
import { ReviewReminder } from './reviewReminder'
import { localDateKey } from './time'
import { openLock, closeLock } from './lockscreen'
import { resolveWindowBounds } from './windowBounds'
import { closePetWidget, hidePetWidget, setPetWidgetVisible } from './petWidget'
import {
  openWidget,
  closeWidget,
  toggleWidget,
  toggleClockWidget,
  syncDesktopWidgets,
  closeDesktopWidgets,
  setDesktopWidgetPointerInteractive,
  beginDesktopWidgetDrag,
  moveDesktopWidget,
  endDesktopWidgetDrag,
  resizeDesktopWidget,
  getDesktopWidgetBounds,
  type DesktopWidgetConfig
} from './widget'
import { setupTray, setupTrayFromDataUrl, type TrayHandlers } from './tray'
import { StudyRoomService } from './studyRoom/service'
import type { StudyRoomFocusReport } from './studyRoom/protocol'
import { buildSchedulePdfHtml, getDaySchedules, isValidDateKey } from './schedulePdf'
import { repeatMode, repeatInterval, repeatDuration, repeatStepMinutes, isValidScheduleTime } from '../shared/scheduleRange'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'studymedia',
    privileges: { secure: true, standard: true, stream: true, supportFetchAPI: true }
  }
])

// 默认歌单解析聚合接口（Meting-API 格式）；可在「设置 → 音乐接口」替换为自建地址以提升稳定性
const DEFAULT_MUSIC_API = 'https://metingapi.nanorocky.top'
app.setName('学习桌面个人版')
if (process.platform === 'win32') app.setAppUserModelId('com.studydesk.personal')

// 同一用户会话只允许一个主进程；第二次启动只负责把已有窗口带到前台。
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()

let mainWindow: BrowserWindow | null = null
let isQuitting = false
let trayHintShown = false
let stores: AppStores
let engine: CampusPomodoro
let campusFocus: CampusFocusClient
let activeDailyAnalysis: { sender: WebContents; controller: AbortController } | undefined
let scheduler: BellScheduler
let wellness: WellnessReminder
let todoReminder: TodoReminder
let reviewReminder: ReviewReminder
let studyRoom: StudyRoomService

function setAutostart(openAtLogin: boolean): void {
  // Development runs use Electron's executable directly. Registering it without
  // the packaged app would create a stray "electron.app.Electron" startup item.
  app.setLoginItemSettings({ openAtLogin: app.isPackaged && openAtLogin })
}

function getAutostart(): boolean {
  return app.isPackaged && app.getLoginItemSettings().openAtLogin
}

function desktopWidgetItems(): DesktopWidgetConfig[] {
  const value = stores.desktopWidgets.get('items')
  return Array.isArray(value) ? (value as unknown as DesktopWidgetConfig[]) : []
}

function syncAutostart(): void {
  const widgetAutostart = desktopWidgetItems().some(
    (item) => item.enabled !== false && Boolean(item.launchOnStartup)
  )
  setAutostart(Boolean(stores.settings.get('autostart')) || widgetAutostart)
}

function persistDesktopWidgetBounds(
  id: string,
  bounds: { x: number; y: number; width: number; height: number }
): void {
  const items = desktopWidgetItems()
  const index = items.findIndex((item) => item.id === id)
  if (index < 0) return
  items[index] = { ...items[index], ...bounds }
  stores.desktopWidgets.set('items', items)
}

function sendToAll(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) {
    w.webContents.send(channel, ...args)
  }
}

function guessExt(url: string, contentType: string): string {
  const m = url.split('?')[0].match(/\.([a-zA-Z0-9]{2,5})$/)
  if (m) return '.' + m[1].toLowerCase()
  if (contentType.includes('jpeg')) return '.jpg'
  if (contentType.includes('png')) return '.png'
  if (contentType.includes('webp')) return '.webp'
  if (contentType.includes('gif')) return '.gif'
  if (contentType.includes('mpeg')) return '.mp3'
  if (contentType.includes('wav')) return '.wav'
  if (contentType.includes('ogg')) return '.ogg'
  if (contentType.includes('mp4') || contentType.includes('m4a') || contentType.includes('aac'))
    return '.m4a'
  return '.bin'
}

async function fetchWithRetry(url: string, attempts = 3): Promise<Response> {
  let lastResponse: Response | null = null
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await net.fetch(url)
      if (response.ok || (response.status >= 400 && response.status < 500)) return response
      lastResponse = response
    } catch {
      // 网络抖动时短暂等待后重试，最终仍由调用方处理失败。
    }
    if (attempt < attempts - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 450 * (attempt + 1)))
    }
  }
  return lastResponse ?? new Response(null, { status: 599, statusText: 'network retry exhausted' })
}

/** 从任意文本/链接中识别歌单来源与 ID（网易云 / QQ 音乐） */
function detectPlaylist(s: string): { server: string; id: string } | null {
  if (!s) return null
  let server = ''
  if (/163\.com|163cn\.tv/.test(s)) server = 'netease'
  else if (/qq\.com/.test(s)) server = 'tencent'
  const m =
    s.match(/[?&]id=([A-Za-z0-9]+)/) ||
    s.match(/playlist[/_]?([A-Za-z0-9]{6,})/) ||
    s.match(/(\d{6,})/)
  const id = m ? m[1] : ''
  if (!server || !id) return null
  return { server, id }
}

/** 解析歌单链接（支持分享文案、短链跳转）为 {server,id} */
async function resolvePlaylist(input: string): Promise<{ server: string; id: string } | null> {
  let url = String(input || '').trim()
  const urlMatch = url.match(/https?:\/\/[^\s，,、]+/)
  if (urlMatch) url = urlMatch[0]
  let r = detectPlaylist(input) || detectPlaylist(url)
  if (r) return r
  if (/^https?:\/\//.test(url)) {
    try {
      const res = await fetchWithRetry(url)
      r = detectPlaylist(res.url)
      if (!r) r = detectPlaylist(await res.text())
      if (r) return r
    } catch {
      /* 忽略短链解析失败 */
    }
  }
  return null
}

function resolveAppIcon(): NativeImage | undefined {
  const candidates = [
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), 'build', 'icon.png'),
    join(__dirname, '../../build/icon.png')
  ]
  const p = candidates.find((c) => existsSync(c))
  if (!p) return undefined
  const img = nativeImage.createFromPath(p)
  return img.isEmpty() ? undefined : img
}

const MAIN_WINDOW_SIZE = { width: 1180, height: 760, minWidth: 940, minHeight: 620 }

/** 尺寸位置每次变动都写盘太吵，攒一下再落 */
let boundsSaveTimer: NodeJS.Timeout | null = null

function persistMainWindowBounds(): void {
  const win = mainWindow
  if (!win || win.isDestroyed() || win.isMinimized()) return
  // 最大化时 getBounds 返回的是铺满屏幕的尺寸，存下来会让「还原」失去意义
  const maximized = win.isMaximized()
  const bounds = maximized ? win.getNormalBounds() : win.getBounds()
  stores.windowState.set('main', { bounds, maximized })
}

function scheduleBoundsSave(): void {
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer)
  boundsSaveTimer = setTimeout(() => {
    boundsSaveTimer = null
    persistMainWindowBounds()
  }, 500)
}

function createWindow(): void {
  const icon = resolveAppIcon()
  const restored = resolveWindowBounds(
    stores.windowState.get('main'),
    screen.getAllDisplays(),
    MAIN_WINDOW_SIZE
  )
  mainWindow = new BrowserWindow({
    width: MAIN_WINDOW_SIZE.width,
    height: MAIN_WINDOW_SIZE.height,
    ...(restored.bounds ?? {}),
    minWidth: MAIN_WINDOW_SIZE.minWidth,
    minHeight: MAIN_WINDOW_SIZE.minHeight,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202925' : '#f5f5ef',
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  if (restored.maximized) mainWindow.maximize()

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('resized', scheduleBoundsSave)
  mainWindow.on('moved', scheduleBoundsSave)
  mainWindow.on('maximize', scheduleBoundsSave)
  mainWindow.on('unmaximize', scheduleBoundsSave)
  // 关闭按钮：默认隐藏到托盘后台常驻，仅在托盘「退出」或应用真正退出时才销毁窗口
  mainWindow.on('close', (e) => {
    // 隐藏之后就取不到有效尺寸了，先把当前位置落盘
    persistMainWindowBounds()
    if (!isQuitting) {
      e.preventDefault()
      mainWindow?.hide()
      if (!trayHintShown) {
        trayHintShown = true
        notify('学习桌面仍在后台运行', '已最小化到系统托盘，点击托盘图标可重新打开；右键托盘可退出。')
      }
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function trayHandlers(): TrayHandlers {
  return {
    onToggleWindow: () => toggleMainWindow(),
    onToggleTimer: () => engine.toggle(),
    onToggleWidget: () => {
      const open = toggleWidget()
      stores.settings.set('widget', open)
    },
    onQuit: () => app.quit()
  }
}

/** 启动即用内置图标创建托盘，保证关闭窗口隐藏到托盘后一定能恢复；找不到图标则回退到渲染层创建。 */
function initTray(): void {
  const img = resolveAppIcon()
  if (!img) return
  setupTray(img.resize({ width: 16, height: 16 }), trayHandlers())
}

function toggleMainWindow(): void {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.hide()
  else {
    mainWindow.show()
    mainWindow.focus()
  }
}

export interface HotkeyFailure {
  action: 'toggleTimer' | 'toggleWindow'
  accelerator: string
  /** taken：被别的程序占了；invalid：写法不合法 */
  reason: 'taken' | 'invalid'
}

let hotkeyFailures: HotkeyFailure[] = []

/**
 * 注册全局热键，并把失败的那些报给渲染层。
 *
 * 以前这里 catch 了就算完，用户改完热键按下去没反应，也不知道是被别的
 * 程序占了还是自己写错了——这种沉默比功能缺失更让人怀疑应用坏了。
 */
function registerShortcuts(): HotkeyFailure[] {
  globalShortcut.unregisterAll()
  const hk = stores.settings.get('hotkeys') as { toggleTimer: string; toggleWindow: string }
  const failures: HotkeyFailure[] = []

  const bind = (
    action: HotkeyFailure['action'],
    accelerator: string | undefined,
    handler: () => void
  ): void => {
    if (!accelerator) return
    try {
      // 被占用时 register 返回 false 而不抛异常，两种失败都要接住
      if (!globalShortcut.register(accelerator, handler)) {
        failures.push({ action, accelerator, reason: 'taken' })
      }
    } catch {
      failures.push({ action, accelerator, reason: 'invalid' })
    }
  }

  bind('toggleTimer', hk?.toggleTimer, () => engine.toggle())
  bind('toggleWindow', hk?.toggleWindow, () => toggleMainWindow())

  hotkeyFailures = failures
  sendToAll('hotkeys:status', failures)
  return failures
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show()
}

function notifyWellness(title: string, body: string): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body })
  notification.on('click', () => {
    const window = mainWindow
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    window.webContents.send('wellness:open')
  })
  notification.show()
}

/** 自习室对外展示的专注画像：番茄钟当前状态 + 今日统计 */
function studyRoomFocus(): StudyRoomFocusReport {
  const state = engine.getLocalState()
  const today = nonCampusDayTotals(stores.stats)
  return {
    phase: state.phase,
    running: state.running,
    remaining: state.remaining,
    todayFocusMinutes: today.focusMinutes,
    todayPomodoros: today.pomodoros,
    // 占位：真实值由 StudyRoomService 用自己按日累计的本地计时覆盖
    todayRoomFocusSeconds: 0
  }
}

function registerIpc(): void {
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false)
  ipcMain.handle('pet-widget:sync', (_e, visible: boolean) => setPetWidgetVisible(Boolean(visible)))
  ipcMain.handle('pet-widget:hide', () => hidePetWidget())

  ipcMain.handle('store:get', (_e, name: keyof AppStores) => stores[name]?.all)
  ipcMain.handle('water:adjust', (_e, delta: unknown) => {
    if (delta !== 1 && delta !== -1) throw new Error('Invalid water adjustment')
    return wellness.adjustWater(delta)
  })
  ipcMain.handle('wellness:get-day', (_e, date: unknown) => {
    if (typeof date !== 'string' || !isValidDateKey(date)) throw new Error('Invalid date')
    return wellness.getDay(date)
  })
  ipcMain.handle('wellness:get-pending', () => wellness.getPending())
  ipcMain.handle('wellness:act', (_e, kind: WellnessKind, action: WellnessAction) => {
    if (!WELLNESS_KINDS.includes(kind) || !['done', 'snooze', 'skip'].includes(action)) {
      throw new Error('Invalid reminder action')
    }
    wellness.act(kind, action)
  })
  ipcMain.handle('screen-time:get-day', (_e, date: string) => getScreenTimeDay(stores.screenTime, date))
  ipcMain.handle('screen-time:save', (_e, date: string, device: ScreenDevice, minutes: number) =>
    saveScreenTime(stores.screenTime, date, device, minutes)
  )
  ipcMain.handle('daily-report:export', async (event, request: unknown): Promise<boolean> => {
    const report = await buildDailyReport(request, stores, wellness, campusFocus)
    const name = report.startDate === report.endDate ? report.endDate : `${report.startDate}_${report.endDate}`
    const options = { defaultPath: `学习桌面日报-${name}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const choice = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (choice.canceled || !choice.filePath) return false
    await writeFile(choice.filePath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    return true
  })
  ipcMain.handle('daily-report:analyze', async ({ sender }, request: unknown): Promise<DailyReportAnalysisResult> => {
    if (activeDailyAnalysis) throw new Error('已有日报分析正在运行。')
    const controller = new AbortController()
    const { signal } = controller
    const cancel = () => controller.abort()
    activeDailyAnalysis = { sender, controller }
    sender.once('destroyed', cancel)
    try {
      const report = await buildDailyReport(request, stores, wellness, campusFocus, signal)
      signal.throwIfAborted()
      const fullReport = JSON.stringify(report)
      const input = Buffer.byteLength(fullReport) <= MAX_CODEX_REPORT_BYTES ? fullReport : JSON.stringify({
        ...report,
        days: report.days.map((day) => ({
          ...day,
          android: {
            ...day.android,
            apps: day.android.apps?.slice(0, 10) ?? null,
            omittedAppCount: Math.max(0, (day.android.apps?.length ?? 0) - 10)
          }
        }))
      })
      const text = await analyzeDailyReportWithCodex(input, signal)
      return signal.aborted ? { status: 'cancelled' } : {
        status: 'complete', startDate: report.startDate, endDate: report.endDate, text
      }
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' }
      throw error
    } finally {
      sender.removeListener('destroyed', cancel)
      activeDailyAnalysis = undefined
    }
  })
  ipcMain.handle('daily-report:cancel-analysis', ({ sender }) => {
    if (activeDailyAnalysis?.sender === sender) activeDailyAnalysis.controller.abort()
  })
  ipcMain.handle('todos:shared-archive', () => readArchivedSharedTasks(join(app.getPath('userData'), 'shared-tasks-cache.json')))
  ipcMain.handle('store:set', (e, name: keyof AppStores, value: Record<string, unknown>) => {
    const s = stores[name]
    if (!s) return false
    if (name === 'desktopWidgets' && Array.isArray(value.items)) {
      // 渲染层保存的是上次加载的配置，窗口实际调整后的 bounds 只在主进程里实时更新。
      // 合并几何字段，避免点击锁定时旧配置把用户刚调好的宽高覆盖成默认值。
      const current = desktopWidgetItems()
      const currentById = new Map(current.map((item) => [item.id, item]))
      value = {
        ...value,
        items: value.items.map((item) => {
          const incoming = item as DesktopWidgetConfig
          const previous = currentById.get(incoming.id)
          if (!previous || incoming.size !== previous.size) return item
          const liveBounds = getDesktopWidgetBounds(incoming.id)
          return {
            ...item,
            x: liveBounds?.x ?? previous.x,
            y: liveBounds?.y ?? previous.y,
            width: liveBounds?.width ?? previous.width,
            height: liveBounds?.height ?? previous.height
          }
        })
      }
    }
    s.replace(value)
    if (name === 'settings') {
      // 浮窗是常驻窗口，不通知它就会一直用旧设置；
      // 发起方自己不发，免得输入过程中被回灌打断
      for (const win of BrowserWindow.getAllWindows()) {
        if (win.webContents.id !== e.sender.id) win.webContents.send('settings:changed')
      }
      nativeTheme.themeSource = (value.theme as 'system' | 'light' | 'dark') ?? 'system'
      wellness.reload()
      registerShortcuts()
      syncAutostart()
      const pcfg = value.pomodoro as { lockscreen?: boolean } | undefined
      if (!pcfg?.lockscreen) closeLock()
      if (value.widget) openWidget()
      else closeWidget()
    }
    if (name === 'desktopWidgets') {
      syncDesktopWidgets(desktopWidgetItems(), persistDesktopWidgetBounds)
      syncAutostart()
    }
    if (name === 'schedules') scheduler.reload()
    if (name === 'todos') todoReminder.check()
    if (name === 'reviews') reviewReminder.check()
    if (
      name === 'desktopWidgets' ||
      name === 'countdowns' ||
      name === 'todos' ||
      name === 'schedules' ||
      name === 'reviews'
    ) {
      sendToAll('data:reloaded')
    }
    return true
  })

  ipcMain.handle('dialog:openFile', async (_e, filters?: Electron.FileFilter[]) => {
    const res = await dialog.showOpenDialog({ properties: ['openFile'], filters: filters || [] })
    return res.canceled ? '' : res.filePaths[0]
  })
  ipcMain.handle('dialog:openFiles', async (_e, filters?: Electron.FileFilter[]) => {
    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: filters || []
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('online:search', async (_e, keyword: string) => {
    const term = String(keyword ?? '').trim()
    if (!term) return []
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    try {
      const api = `https://itunes.apple.com/search?term=${encodeURIComponent(
        term
      )}&media=music&limit=25&country=CN`
      const res = await net.fetch(api, { signal: controller.signal })
      if (!res.ok) return []
      const data = (await res.json()) as { results?: Array<Record<string, unknown>> }
      return (data.results ?? [])
        .filter((r) => typeof r.previewUrl === 'string' && r.previewUrl)
        .map((r) => ({
          name: String(r.trackName ?? '未知曲目'),
          artist: String(r.artistName ?? ''),
          url: String(r.previewUrl),
          duration: Math.round(Number(r.trackTimeMillis ?? 30000) / 1000)
        }))
    } catch {
      return []
    } finally {
      clearTimeout(timer)
    }
  })

  ipcMain.handle('playlist:import', async (_e, rawUrl: string) => {
    const parsed = await resolvePlaylist(rawUrl)
    if (!parsed) {
      return { ok: false, error: '无法识别歌单链接，请粘贴网易云/QQ音乐的歌单分享链接' }
    }
    const endpoint = (stores.settings.get('musicApi') as string) || DEFAULT_MUSIC_API
    const api = `${endpoint}${endpoint.includes('?') ? '&' : '?'}server=${parsed.server}&type=playlist&id=${encodeURIComponent(parsed.id)}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const res = await net.fetch(api, { signal: controller.signal })
      if (!res.ok) return { ok: false, error: `歌单接口返回 ${res.status}，可在设置更换音乐接口` }
      const data = (await res.json()) as Array<Record<string, unknown>>
      if (!Array.isArray(data) || !data.length) {
        return { ok: false, error: '未解析到歌单曲目（可能私密/接口受限）' }
      }
      const tracks = data
        .map((x) => ({
          name: String(x.name ?? x.title ?? '未知曲目'),
          artist: String(x.artist ?? x.author ?? ''),
          url: String(x.url ?? ''),
          duration: 0
        }))
        .filter((t) => t.url)
      if (!tracks.length) return { ok: false, error: '歌单曲目均无可用播放地址（多为版权限制）' }
      return { ok: true, tracks, server: parsed.server }
    } catch (e) {
      return { ok: false, error: '歌单解析失败：' + String(e).slice(0, 60) }
    } finally {
      clearTimeout(timer)
    }
  })

  ipcMain.handle('media:download', async (_e, url: string) => {
    try {
      const res = await net.fetch(url)
      if (!res.ok) return ''
      const buf = Buffer.from(await res.arrayBuffer())
      const dir = join(app.getPath('userData'), 'media')
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      const ext = guessExt(url, res.headers.get('content-type') || '')
      const fp = join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`)
      writeFileSync(fp, buf)
      return fp
    } catch {
      return ''
    }
  })

  ipcMain.handle('pomodoro:start', (_e, options?: unknown) => {
    const raw = (options ?? {}) as Record<string, unknown>
    const mode = raw.mode
    return engine.start({
      mode: mode === 'countup' || mode === 'untimed' || mode === 'countdown' ? mode : undefined,
      minutes: Number(raw.minutes) > 0 ? Number(raw.minutes) : undefined,
      targetId: typeof raw.targetId === 'string' ? raw.targetId : '',
      targetName: typeof raw.targetName === 'string' ? raw.targetName : ''
    })
  })
  ipcMain.handle('pomodoro:finish', () => engine.finish())
  ipcMain.handle('pomodoro:pause', () => engine.pause())
  ipcMain.handle('pomodoro:toggle', () => engine.toggle())
  ipcMain.handle('pomodoro:reset', () => engine.reset())
  ipcMain.handle('pomodoro:skip', () => engine.skip())
  ipcMain.handle('pomodoro:getState', () => engine.getState())
  ipcMain.handle('campus-focus:get-status', () => campusFocus.getStatus())
  ipcMain.handle('campus-focus:get-android-usage', (_e, date: string) => campusFocus.getAndroidUsage(date, stores.screenTime))
  ipcMain.handle('campus-focus:configure', (_e, options: unknown) => {
    if (engine.getState().phase !== 'idle') throw new Error('请先结束当前计时，再变更同步连接')
    return campusFocus.configure(options)
  })
  ipcMain.handle('campus-focus:disconnect', () => campusFocus.disconnect())

  ipcMain.handle('study-room:get-state', () => studyRoom.getState())
  ipcMain.handle('study-room:get-cheers', () => studyRoom.getCheers())
  ipcMain.handle('study-room:validate-name', (_e, kind: 'nickname' | 'room', text: string) =>
    studyRoom.validateName(kind, String(text ?? ''))
  )
  ipcMain.handle('study-room:set-nickname', (_e, nickname: string) =>
    studyRoom.setNickname(String(nickname ?? ''))
  )
  ipcMain.handle('study-room:host', (_e, options: { name: string; goalMinutes: number }) =>
    studyRoom.host({
      name: String(options?.name ?? ''),
      goalMinutes: Number(options?.goalMinutes ?? 0)
    })
  )
  ipcMain.handle('study-room:join', (_e, target: { address?: string; port?: number; code?: string }) =>
    studyRoom.join(target ?? {})
  )
  ipcMain.handle('study-room:leave', () => studyRoom.leave())
  ipcMain.handle('study-room:set-goal', (_e, goalMinutes: number) =>
    studyRoom.setGoal(Number(goalMinutes))
  )
  ipcMain.handle('study-room:cheer', (_e, toId: string, cheerId: string) =>
    studyRoom.cheer(String(toId ?? ''), String(cheerId ?? ''))
  )
  ipcMain.handle('study-room:discover-start', () => studyRoom.startDiscovery())
  ipcMain.handle('study-room:discover-stop', () => studyRoom.stopDiscovery())

  // 公网自习室。注意「自习室」是成员关系，「房间」是今天来不来学，两组接口不要混用
  ipcMain.handle('study-room:online-connect', () => studyRoom.onlineConnect())
  ipcMain.handle('study-room:online-snapshot', () => studyRoom.getOnlineSnapshot())
  ipcMain.handle('study-room:watch-browse', (_e, on: boolean) => studyRoom.watchBrowse(Boolean(on)))
  ipcMain.handle('study-room:go-offline', () => studyRoom.goOffline())
  ipcMain.handle('study-room:set-intro', (_e, intro: string) =>
    studyRoom.setIntro(String(intro ?? ''))
  )
  ipcMain.handle('study-room:checkin', (_e, kind: unknown, time: string) =>
    studyRoom.checkIn(kind === 'sleep' ? 'sleep' : 'wake', String(time ?? ''))
  )
  ipcMain.handle(
    'study-room:create',
    (_e, options: { name: string; intro: string; goalMinutes: number }) =>
      studyRoom.createRoom(
        String(options?.name ?? ''),
        String(options?.intro ?? ''),
        Number(options?.goalMinutes ?? 0)
      )
  )
  ipcMain.handle('study-room:join-room', (_e, params: { roomId?: string; code?: string }) =>
    studyRoom.joinStudyRoom({ roomId: params?.roomId, code: params?.code })
  )
  ipcMain.handle('study-room:quit-room', (_e, roomId: string) =>
    studyRoom.quitStudyRoom(String(roomId ?? ''))
  )
  ipcMain.handle('study-room:dissolve', (_e, roomId: string) =>
    studyRoom.dissolveStudyRoom(String(roomId ?? ''))
  )
  ipcMain.handle(
    'study-room:update-room',
    (_e, roomId: string, patch: { name?: string; intro?: string; goalMinutes?: number }) =>
      studyRoom.updateStudyRoom(String(roomId ?? ''), patch ?? {})
  )
  ipcMain.handle('study-room:enter', (_e, roomId: string) =>
    studyRoom.enterRoom(String(roomId ?? ''))
  )
  ipcMain.handle('study-room:exit', () => studyRoom.exitRoom())
  ipcMain.handle('study-room:set-range', (_e, range: unknown) =>
    studyRoom.setRoomRange(range === 'week' || range === 'month' ? range : 'today')
  )
  ipcMain.handle('study-room:wish-add', (_e, text: string) => studyRoom.addWish(String(text ?? '')))
  ipcMain.handle('study-room:wish-report', (_e, id: number) => studyRoom.reportWish(Number(id)))
  ipcMain.handle('study-room:wish-delete', (_e, id: number) => studyRoom.deleteWish(Number(id)))
  ipcMain.handle('study-room:link-create', () => studyRoom.createLinkCode())
  ipcMain.handle('study-room:link-claim', (_e, code: string) =>
    studyRoom.claimLinkCode(String(code ?? ''))
  )
  ipcMain.handle('study-room:wish-pending', () => studyRoom.listPendingWishes())
  ipcMain.handle('study-room:wish-restore', (_e, id: number) => studyRoom.restoreWish(Number(id)))

  ipcMain.handle('lockscreen:close', () => closeLock())

  ipcMain.handle('window:show', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })
  ipcMain.handle('widget:toggle', () => {
    const open = toggleWidget()
    stores.settings.set('widget', open)
    return open
  })
  ipcMain.handle('widget:close', () => {
    closeWidget()
    stores.settings.set('widget', false)
  })
  ipcMain.handle('clockwidget:toggle', () => toggleClockWidget())
  ipcMain.handle('desktop-widget:close', (_e, id: string) => {
    const items = desktopWidgetItems()
    const index = items.findIndex((item) => item.id === id)
    if (index < 0) return false
    items[index] = { ...items[index], enabled: false }
    stores.desktopWidgets.set('items', items)
    syncDesktopWidgets(items, persistDesktopWidgetBounds)
    sendToAll('data:reloaded')
    return true
  })
  ipcMain.handle('desktop-widget:set-pointer-interactive', (_e, id: string, interactive: boolean) =>
    setDesktopWidgetPointerInteractive(id, Boolean(interactive))
  )
  ipcMain.handle('desktop-widget:begin-drag', (event, id: string) =>
    beginDesktopWidgetDrag(id, event.sender.id)
  )
  ipcMain.on('desktop-widget:move', (event, id: string, x: number, y: number) => {
    moveDesktopWidget(id, event.sender.id, Number(x), Number(y))
  })
  ipcMain.on('desktop-widget:resize', (event, id: string, width: number, height: number) => {
    resizeDesktopWidget(id, event.sender.id, Number(width), Number(height))
  })
  ipcMain.handle('desktop-widget:end-drag', (event, id: string, x: number, y: number) =>
    endDesktopWidgetDrag(id, event.sender.id, Number(x), Number(y))
  )

  ipcMain.handle('tray:setIcon', (_e, dataUrl: string) => {
    setupTrayFromDataUrl(dataUrl, trayHandlers())
  })

  ipcMain.handle('autostart:get', () => getAutostart())
  ipcMain.handle('autostart:set', (_e, v: boolean) => {
    setAutostart(v)
    return v
  })

  ipcMain.handle('shortcuts:update', () => registerShortcuts())
  ipcMain.handle('shortcuts:status', () => hotkeyFailures)
  ipcMain.handle('app:getVersion', () => app.getVersion())
  ipcMain.handle('notify:show', (_e, title: string, body: string) => notify(title, body))
  ipcMain.handle('shell:openPath', (_e, p: string) => shell.openPath(p))
  ipcMain.handle('fs:exists', (_e, p: string) => {
    try {
      return Boolean(p) && existsSync(p)
    } catch {
      return false
    }
  })

  ipcMain.handle('backup:export', async () => {
    const res = await dialog.showSaveDialog({
      defaultPath: `studydesk-backup-${localDateKey()}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (res.canceled) return { ok: true, canceled: true }
    if (!res.filePath) return { ok: false, error: '没有选择保存位置' }
    try {
      const all: Record<string, unknown> = {}
      for (const k of Object.keys(stores) as (keyof AppStores)[]) {
        // 通知去重游标属于运行状态，不该跟着备份搬到另一台设备后压掉当天提醒
        if (k !== 'reviewReminderState') all[k] = stores[k].all
      }
      // 备份是用户面对数据损坏时唯一的自救手段，写盘失败必须让他知道
      writeFileSync(res.filePath, JSON.stringify(all, null, 2), 'utf-8')
      return { ok: true, canceled: false }
    } catch (err) {
      console.error('[backup] 导出失败', err)
      return { ok: false, error: '写入备份文件失败，检查磁盘空间或换个位置' }
    }
  })
  ipcMain.handle('backup:import', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (res.canceled) return { ok: true, canceled: true }
    if (!res.filePaths[0]) return { ok: false, error: '没有选择备份文件' }
    try {
      const data = JSON.parse(readFileSync(res.filePaths[0], 'utf-8')) as Record<string, unknown>
      const known = (Object.keys(stores) as (keyof AppStores)[]).filter((k) => data[k])
      if (known.length === 0) {
        return { ok: false, error: '这个文件里没有可识别的数据，确认是 StudyDesk 的备份吗？' }
      }
      for (const k of known) {
        stores[k].replace(data[k] as Record<string, unknown>)
      }
      stores.reviewReminderState.replace({ notified: [] })
      const s = stores.settings.all
      nativeTheme.themeSource = (s.theme as 'system' | 'light' | 'dark') ?? 'system'
      scheduler.reload()
      wellness.reload()
      reviewReminder.check()
      registerShortcuts()
      syncAutostart()
      syncDesktopWidgets(desktopWidgetItems(), persistDesktopWidgetBounds)
      sendToAll('data:reloaded')
      return { ok: true, canceled: false }
    } catch (err) {
      console.error('[backup] 导入失败', err)
      return { ok: false, error: '备份文件损坏或格式不对，没能恢复' }
    }
  })

  ipcMain.handle('schedules:export', async () => {
    const res = await dialog.showSaveDialog({
      defaultPath: 'schedules-template.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return false
    writeFileSync(
      res.filePath,
      JSON.stringify(
        {
          version: 1,
          type: 'studydesk-schedule-template',
          description: '批量日程模板。保留 items 数组并按字段说明填写即可导入。',
          fields: {
            date: '开始日期，必填，格式 YYYY-MM-DD，例如 2026-09-01',
            endDate: '结束日期，格式 YYYY-MM-DD。重复时表示最后允许开始的日期（含当天）。',
            repeat: '可选 none、minutely、hourly、daily、weekly、monthly，默认 none。按分钟或小时重复仅适用于非全天事项。',
            repeatInterval: '重复间隔，正整数，默认 1。',
            repeatForever: '长期重复填 true，忽略 endDate。默认 false，省略 endDate 时仅限开始当天。',
            start: '开始时间，非全天日程必填，格式 HH:mm，例如 09:00',
            end: '结束时间，非全天日程必填，格式 HH:mm，例如 10:30',
            title: '主题，必填，例如 项目评审',
            location: '地点，可留空',
            note: '备注，可留空',
            color: '颜色，可选十六进制颜色，例如 #4f8fd8',
            allDay: '是否全天，填写 true 或 false'
          },
          example: {
            date: '2026-09-01', endDate: '2026-09-02', start: '23:00', end: '00:30', title: '跨日复习',
            location: '自习室', note: '整理笔记', color: '#4f8fd8', allDay: false
          },
          items: stores.schedules.all.items ?? []
        },
        null,
        2
      ),
      'utf-8'
    )
    return true
  })
  ipcMain.handle('schedules:export-day-pdf', async (_event, date: string) => {
    if (!isValidDateKey(date)) return false
    const res = await dialog.showSaveDialog({
      defaultPath: `studydesk-plan-${date}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return false

    let printWindow: BrowserWindow | null = null
    try {
      const rawItems = stores.schedules.get('items')
      const items = getDaySchedules(rawItems, date)
      const html = buildSchedulePdfHtml(date, items)
      printWindow = new BrowserWindow({
        show: false,
        width: 794,
        height: 1123,
        webPreferences: { sandbox: true }
      })
      await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      const pdf = await printWindow.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        margins: { marginType: 'custom', top: 0, right: 0, bottom: 0, left: 0 }
      })
      writeFileSync(res.filePath, pdf)
      return true
    } catch (err) {
      console.error('[schedules] 写入当天计划表 PDF 失败', err)
      return false
    } finally {
      if (printWindow && !printWindow.isDestroyed()) printWindow.destroy()
    }
  })
  ipcMain.handle('schedules:import', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePaths[0]) return null
    try {
      const data = JSON.parse(readFileSync(res.filePaths[0], 'utf-8')) as { items?: unknown }
      if (!data || !Array.isArray(data.items)) return null
      if (!data.items.every((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item) || !isValidDateKey(item.date)) return false
        if (item.endDate !== undefined && (!isValidDateKey(item.endDate) || item.endDate < item.date)) return false
        if (item.repeat === undefined || item.repeat === 'none') return true
        if (repeatMode(item.repeat) === 'none') return false
        if (item.repeatInterval !== undefined && repeatInterval(item.repeatInterval) !== item.repeatInterval) return false
        if (item.repeatForever !== undefined && typeof item.repeatForever !== 'boolean') return false
        const step = repeatStepMinutes(item.repeat, item.repeatInterval)
        if (item.allDay) return !step
        if (!isValidScheduleTime(item.start) || !isValidScheduleTime(item.end) || item.start === item.end) return false
        return !step || repeatDuration(item) <= step
      })) throw new Error('日程模板的日期、重复间隔或起止时间无效。')
      stores.schedules.replace({ items: data.items })
      scheduler.reload()
      sendToAll('data:reloaded')
      return { items: data.items }
    } catch (error) {
      console.error('[schedules] 日程模板导入失败', error)
      throw new Error('请检查模板的日期、重复间隔和起止时间。')
    }
  })
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return
  stores = createStores()
  nativeTheme.themeSource = (stores.settings.get('theme') as 'system' | 'light' | 'dark') ?? 'system'

  protocol.handle('studymedia', (request) => {
    try {
      const url = new URL(request.url)
      const p = url.searchParams.get('p')
      if (!p) return new Response('missing path', { status: 400 })
      if (!isServableMediaPath(p)) return new Response('forbidden', { status: 403 })
      return net.fetch(pathToFileURL(resolve(p)).toString())
    } catch {
      return new Response('error', { status: 500 })
    }
  })

  const localTimer = new PomodoroEngine(stores.settings, stores.stats, sendToAll, {
    onUpdate: (state) => {
      const cfg = stores.settings.get('pomodoro') as { lockscreen: boolean }
      if (cfg?.lockscreen && state.phase === 'work' && state.running) openLock()
      else closeLock()
      studyRoom?.reportFocus()
    },
    onEvent: (type) => {
      if (type === 'workComplete') notify('专注完成', '休息一下吧～')
      else if (type === 'breakComplete') notify('休息结束', '开始下一个番茄')
      if (type === 'workComplete') studyRoom?.notePomodoroComplete()
    }
  })
  const campusConnection = new JsonStore<Record<string, unknown>>('campus-focus-connection.json', {})
  campusFocus = new CampusFocusClient(campusConnection, stores.stats, safeStorage, {
    onStatus: (status) => sendToAll('campus-focus:status', status),
    onTimerChange: () => sendToAll('pomodoro:tick', engine.getState()),
    onStatsChange: () => sendToAll('stats:updated')
  })
  engine = new CampusPomodoro(localTimer, campusFocus, () =>
    stores.settings.get('pomodoro') as { mode?: PomodoroMode; workMin: number })
  campusFocus.restore()

  studyRoom = new StudyRoomService({
    store: stores.studyRoom,
    send: sendToAll,
    notify,
    getCatId: () => String(stores.petCompanion.get('catId') ?? 'mikan'),
    getFocus: studyRoomFocus
  })

  scheduler = new BellScheduler(stores.settings, stores.schedules, sendToAll, notify)
  scheduler.start()

  wellness = new WellnessReminder(
    stores.settings,
    stores.wellness,
    stores.water,
    () => powerMonitor.getSystemIdleTime(),
    notifyWellness,
    () => mainWindow?.webContents.send('wellness:changed')
  )
  wellness.start()
  powerMonitor.on('lock-screen', () => wellness.pause('lock'))
  powerMonitor.on('unlock-screen', () => wellness.resume('lock'))
  powerMonitor.on('suspend', () => wellness.pause('suspend'))
  powerMonitor.on('resume', () => wellness.resume('suspend'))

  todoReminder = new TodoReminder(stores.todos, notify, sendToAll)
  todoReminder.start()

  reviewReminder = new ReviewReminder(
    stores.reviews,
    stores.reviewReminderState,
    notify,
    sendToAll
  )
  reviewReminder.start()

  registerIpc()
  registerShortcuts()
  syncAutostart()
  createWindow()
  initTray()
  if (stores.settings.get('widget')) openWidget()
  syncDesktopWidgets(desktopWidgetItems(), persistDesktopWidgetBounds)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (!mainWindow) createWindow()
    else {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

app.on('before-quit', () => {
  isQuitting = true
  activeDailyAnalysis?.controller.abort()
  if (boundsSaveTimer) {
    clearTimeout(boundsSaveTimer)
    boundsSaveTimer = null
  }
  persistMainWindowBounds()
  studyRoom?.dispose()
  // 这几个模块各自都实现了 stop，但之前一直没人调；进程退出时定时器虽然会随进程消失，
  // 手写清理清单终究会漏，新增模块时记得一并加进来
  scheduler?.stop()
  wellness?.stop()
  todoReminder?.stop()
  reviewReminder?.stop()
  engine?.dispose()
  closeDesktopWidgets()
  closePetWidget()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  // 关闭窗口默认隐藏到托盘常驻，只有用户在托盘选择「退出」(isQuitting) 时才真正退出程序
  if (process.platform !== 'darwin' && isQuitting) app.quit()
})
