// 运行时冒烟验收：加载构建产物，逐路由校验渲染与控制台错误。
const { app, BrowserWindow, ipcMain, nativeTheme, protocol, net } = require('electron')
const { join } = require('path')
const { pathToFileURL } = require('url')
const { writeFileSync } = require('fs')

protocol.registerSchemesAsPrivileged([
  { scheme: 'studymedia', privileges: { secure: true, standard: true, stream: true, supportFetchAPI: true } }
])

const smokeImage = join(__dirname, '../src/renderer/src/assets/pet/cat-attentive.png')
const smokeFile = join(__dirname, '../package.json')
function dkey(offset) {
  const d = new Date()
  d.setDate(d.getDate() - offset)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const sample = {
  settings: {
    theme: 'light',
    accent: '#4fae98',
    bell: { enabled: true, onSound: '', offSound: '', volume: 0.8 },
    pomodoro: {
      workMin: 25,
      shortBreakMin: 5,
      longBreakMin: 15,
      longBreakEvery: 4,
      autoStart: false,
      lockscreen: false,
      wallpaper: '',
      sound: '',
      volume: 0.8
    },
    autostart: false,
    hotkeys: { toggleTimer: 'CommandOrControl+Alt+P', toggleWindow: 'CommandOrControl+Alt+S' }
  },
  timetable: {
    periods: [{ id: 'p1', name: '第 1 节', start: '08:00', end: '08:45' }],
    lessons: [
      { id: 'a', day: 1, periodId: 'p1', name: '高等数学', teacher: '王', location: 'A101', color: '#77b5e8' }
    ]
  },
  todos: {
    items: [
      { id: '1', text: '测试任务', done: false, pomodoros: 0, createdAt: Date.now(), kind: 'task' },
      {
        id: 'm1', text: '整理复习提纲', done: false, pomodoros: 0, createdAt: Date.now(), kind: 'memo',
        attachments: [
          { id: 'a-image', kind: 'image', name: '学习图片.png', path: smokeImage, addedAt: Date.now() },
          { id: 'a-file', kind: 'file', name: 'package.json', path: smokeFile, addedAt: Date.now() }
        ]
      },
      { id: 'm2', text: '尝试新的学习方法', done: false, pomodoros: 0, createdAt: Date.now() - 1, kind: 'idea' }
    ]
  },
  stats: { days: { [dkey(1)]: { pomodoros: 3, focusMinutes: 75 }, [dkey(0)]: { pomodoros: 2, focusMinutes: 50 } } },
  music: { tracks: [{ id: 'm1', name: '雨声', path: 'C:/fake/rain.mp3' }], volume: 0.6, loop: 'all' },
  water: { days: { [dkey(0)]: 3 } },
  books: {
    items: [
      { id: 'b1', name: '高等数学.pdf', path: 'C:/fake/math.pdf', category: '数学', addedAt: Date.now() },
      { id: 'b2', name: '英语语法.docx', path: 'C:/fake/eng.docx', category: '英语', addedAt: Date.now() }
    ]
  },
  countdowns: { items: [
    { id: 'c1', title: '期末考试', date: dkey(-30), color: '#ff453a', bg: '' },
    { id: 'c2', title: '英语六级', date: dkey(-60), color: '#77b5e8', bg: '' }
  ] },
  schedules: { items: [
    { id: 's1', date: dkey(0), start: '09:00', end: '10:30', title: '项目评审', location: '会议室 A', note: '', color: '#4f8fd8', allDay: false, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 's2', date: dkey(0), start: '14:00', end: '15:00', title: '专注阅读', location: '', note: '', color: '#e1b36a', allDay: false, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 's3', date: dkey(45), start: '09:00', end: '10:00', title: '历史日程验收', location: '', note: '', color: '#4f8fd8', allDay: false, createdAt: Date.now(), updatedAt: Date.now() },
    { id: 's4', date: dkey(0), start: '09:00', end: '10:00', title: '全天日程验收', location: '', note: '', color: '#4f8fd8', allDay: true, createdAt: Date.now(), updatedAt: Date.now() }
  ] },
  reviews: {
    reminder: { enabled: true, time: '09:00' },
    items: [
      {
        id: 'rv1', title: '高等数学 · 导数与微分', subject: '高等数学 · 第三章',
        note: '导数描述瞬时变化率，微分关注线性近似。', learnedOn: dkey(1),
        createdAt: Date.now() - 86400000, updatedAt: Date.now() - 86400000,
        round: 0, totalRounds: 6, nextReviewDate: dkey(0), lastReviewedOn: '',
        reviewLog: [], archived: false
      },
      {
        id: 'rv2', title: '英语 · 虚拟语气', subject: '英语语法',
        note: '', learnedOn: dkey(5), createdAt: Date.now() - 432000000,
        updatedAt: Date.now() - 172800000, round: 1, totalRounds: 6,
        nextReviewDate: dkey(1), lastReviewedOn: '',
        reviewLog: [{ round: 1, dueDate: dkey(4), completedOn: dkey(3) }], archived: false
      },
      {
        id: 'rv3', title: '数据结构 · 二叉搜索树', subject: '数据结构',
        note: '', learnedOn: dkey(40), createdAt: Date.now() - 3456000000,
        updatedAt: Date.now() - 86400000, round: 6, totalRounds: 6,
        nextReviewDate: '', lastReviewedOn: dkey(1),
        reviewLog: [1, 2, 3, 4, 5, 6].map((round) => ({
          round, dueDate: dkey(40 - round), completedOn: dkey(39 - round)
        })),
        archived: true
      }
    ]
  },
  desktopWidgets: {
    items: [
      {
        id: 'w1',
        kind: 'countdown',
        sourceId: 'c1',
        title: '期末考试',
        enabled: true,
        launchOnStartup: false,
        locked: false,
        alwaysOnTop: true,
        size: 'medium',
        background: '',
        backgroundColor: '#24312c',
        overlayOpacity: 0.42,
        surfaceOpacity: 1,
        font: 'system',
        fontColor: '#ffffff',
        accentColor: '#7ed4b5'
      },
      {
        id: 'w2', kind: 'memo', sourceId: '', title: '', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'medium', background: '',
        backgroundColor: '#3a3428', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'handwriting', fontColor: '#fffdf7', accentColor: '#e4bd68',
        memoDisplayMode: 'list', memoImageAttachmentId: ''
      },
      {
        id: 'w3', kind: 'memo', sourceId: '', title: '', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'medium', background: '',
        backgroundColor: '#3a3428', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'system', fontColor: '#ffffff', accentColor: '#e4bd68',
        memoDisplayMode: 'image', memoImageAttachmentId: 'a-image'
      },
      {
        id: 'w4', kind: 'timetable', sourceId: 'today', title: '今天的课程', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'large', timetableMode: 'week',
        background: '', backgroundColor: '#25343b', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'system', fontColor: '#ffffff', accentColor: '#77bdd4'
      },
      {
        id: 'w5', kind: 'schedules', sourceId: '', title: '', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'large', scheduleMode: 'month',
        background: '', backgroundColor: '#2d3b36', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'system', fontColor: '#ffffff', accentColor: '#e1b36a'
      },
      {
        id: 'w6', kind: 'schedules', sourceId: '', title: '', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'large', scheduleMode: 'week',
        background: '', backgroundColor: '#2d3b36', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'system', fontColor: '#ffffff', accentColor: '#e1b36a'
      },
      {
        id: 'w7', kind: 'schedules', sourceId: '', title: '', enabled: true,
        launchOnStartup: false, locked: false, alwaysOnTop: false, size: 'large', scheduleMode: 'day',
        background: '', backgroundColor: '#2d3b36', overlayOpacity: 0.4, surfaceOpacity: 1,
        font: 'system', fontColor: '#ffffff', accentColor: '#e1b36a'
      }
    ]
  },
  petCompanion: {
    coins: 120,
    catId: 'mikan',
    roomId: 'sunroom',
    furnitureId: 'oak-desk',
    unlockedCats: ['mikan'],
    unlockedRooms: ['sunroom'],
    unlockedFurniture: ['oak-desk'],
    keepsakes: [
      { id: 'gift-1', itemId: 'paper-star', kind: 'gift', source: 'pomodoro', at: Date.now() },
      { id: 'trash-1', itemId: 'pencil-shavings', kind: 'trash', source: 'pomodoro', at: Date.now() - 3600000 }
    ],
    completedSessions: 6,
    abandonedSessions: 1,
    activeClass: null,
    settledClasses: []
  }
}

ipcMain.handle('store:get', (_e, name) => sample[name] ?? {})
let lastSavedSchedules
ipcMain.handle('store:set', (_event, name, data) => {
  if (name === 'schedules') lastSavedSchedules = data.items
  return true
})
ipcMain.handle('water:adjust', (_e, delta) => {
  const today = dkey(0)
  sample.water.days[today] = Math.max(0, (sample.water.days[today] ?? 0) + delta)
  return sample.water.days
})
ipcMain.handle('wellness:get-day', (_e, day) => day === dkey(0) ? {
  longestActiveSeconds: 2630,
  reminders: {
    water: { prompted: 2, done: 3, skipped: 0 },
    sit: { prompted: 1, done: 1, skipped: 0 },
    eye: { prompted: 3, done: 2, skipped: 1 }
  }
} : null)
ipcMain.handle('wellness:get-pending', () => ['eye'])
ipcMain.handle('wellness:act', () => undefined)
ipcMain.handle('screen-time:get-day', () => ({
  iphone: { minutes: 135, source: 'manual', recordedAt: Date.now() },
  android: { minutes: 91, source: 'remote-system', recordedAt: Date.now() },
  androidApps: [{ package: 'com.example.archived', label: '旧版应用记录', seconds: 300 }]
}))
const reportExports = []
const reportAnalyses = []
ipcMain.handle('daily-report:export', (_e, request) => {
  reportExports.push(request)
  return true
})
ipcMain.handle('daily-report:analyze', (_e, request) => {
  reportAnalyses.push(request)
  return { status: 'complete', startDate: dkey(1 - request.days), endDate: request.endDate, text: '专注时长已有记录。' }
})
ipcMain.handle('daily-report:cancel-analysis', () => undefined)
ipcMain.handle('todos:shared-archive', () => [])
ipcMain.handle('fs:exists', () => true)
ipcMain.handle('online:search', () => [])
ipcMain.handle('media:download', () => '')
ipcMain.handle('shell:openPath', () => '')
ipcMain.handle('dialog:openFiles', () => [])
ipcMain.handle('pomodoro:getState', () => ({ phase: 'work', remaining: 1124, total: 1500, running: true, completed: 2 }))
ipcMain.handle('campus-focus:get-status', () => ({
  endpoint: 'https://campus.example.test/studydesk-sync', state: 'connected', pending: false, message: ''
}))
let campusUsageReads = 0
ipcMain.handle('campus-focus:get-android-usage', (_e, date) => {
  campusUsageReads++
  return {
    state: 'live', message: '', report: date === dkey(0) ? {
      deviceId: '9b99080f-cc69-4bd8-a509-aad3469834ba', deviceName: '校园测试安卓', capturedAt: Date.now(), totalMinutes: 51,
      apps: [{ package: 'com.example.reader', label: '阅读器', seconds: 303 }, { package: 'com.example.chat', label: '聊天', seconds: 61 }]
    } : null
  }
})
ipcMain.handle('app:getVersion', () => '0.1.0')
ipcMain.handle('autostart:get', () => false)
// 故意报一个占用失败，验证设置页真的会把热键冲突显示出来
ipcMain.handle('shortcuts:status', () => [
  { action: 'toggleTimer', accelerator: 'CommandOrControl+Alt+P', reason: 'taken' }
])
ipcMain.handle('shortcuts:update', () => [])
ipcMain.handle('tray:setIcon', () => undefined)
ipcMain.handle('window:minimize', () => undefined)
ipcMain.handle('window:maximize', () => false)
ipcMain.handle('window:close', () => undefined)
ipcMain.handle('window:isMaximized', () => false)
ipcMain.handle('pet-widget:sync', () => undefined)
ipcMain.handle('pet-widget:hide', () => undefined)
ipcMain.handle('desktop-widget:close', () => true)
ipcMain.handle('desktop-widget:begin-drag', () => ({ x: 10, y: 10, width: 340, height: 218 }))
ipcMain.handle('desktop-widget:end-drag', () => true)
ipcMain.on('desktop-widget:resize', () => undefined)
ipcMain.handle('desktop-widget:set-pointer-interactive', () => true)
ipcMain.handle('study-room:get-state', () => ({
  status: 'idle', selfId: '', nickname: '小桌', room: null, members: [], error: ''
}))
ipcMain.handle('study-room:get-cheers', () => [
  { id: 'fighting', emoji: '💪', label: '加油' },
  { id: 'clap', emoji: '👏', label: '鼓掌' },
  { id: 'star', emoji: '⭐', label: '点赞' },
  { id: 'flower', emoji: '🌸', label: '送花' },
  { id: 'tea', emoji: '🍵', label: '递杯茶' },
  { id: 'heart', emoji: '💗', label: '打气' },
  { id: 'sparkle', emoji: '✨', label: '厉害' },
  { id: 'rocket', emoji: '🚀', label: '冲刺' }
])
ipcMain.handle('study-room:validate-name', (_e, _kind, text) => ({ ok: true, value: String(text ?? ''), reason: '' }))
ipcMain.handle('study-room:set-nickname', (_e, text) => ({ ok: true, value: String(text ?? ''), reason: '' }))
ipcMain.handle('study-room:host', () => ({ ok: true }))
ipcMain.handle('study-room:join', () => ({ ok: true }))
ipcMain.handle('study-room:leave', () => undefined)
ipcMain.handle('study-room:set-goal', () => true)
ipcMain.handle('study-room:cheer', () => true)
ipcMain.handle('study-room:discover-start', () => undefined)
ipcMain.handle('study-room:discover-stop', () => undefined)
ipcMain.handle('study-room:online-snapshot', () => ({
  status: 'online',
  error: '',
  deviceId: 'smoke-device',
  intro: '一起上岸',
  checkin: { wakeAt: '07:20', sleepAt: '' },
  myRooms: [
    { id: 'r1', code: 'SMOKE001', name: '考研自习室', intro: '安静刷题', memberCount: 3, attendeeCount: 1, focusingCount: 1, isOwner: true }
  ],
  browse: [
    { id: 'r2', name: '早八自习室', intro: '', memberCount: 8, attendeeCount: 4, focusingCount: 2, isOwner: false }
  ],
  room: null,
  wishes: [],
  pendingWishes: [],
  linkCode: null
}))
ipcMain.handle('study-room:online-connect', () => undefined)
ipcMain.handle('study-room:watch-browse', () => undefined)
ipcMain.handle('study-room:go-offline', () => undefined)
ipcMain.handle('study-room:set-intro', () => undefined)
ipcMain.handle('study-room:checkin', () => undefined)
ipcMain.handle('study-room:create', () => undefined)
ipcMain.handle('study-room:join-room', () => undefined)
ipcMain.handle('study-room:quit-room', () => undefined)
ipcMain.handle('study-room:dissolve', () => undefined)
ipcMain.handle('study-room:update-room', () => undefined)
ipcMain.handle('study-room:enter', () => undefined)
ipcMain.handle('study-room:exit', () => undefined)
ipcMain.handle('study-room:set-range', () => undefined)
ipcMain.handle('study-room:wish-add', () => undefined)
ipcMain.handle('study-room:wish-report', () => undefined)
ipcMain.handle('study-room:wish-delete', () => undefined)
ipcMain.handle('study-room:wish-pending', () => undefined)
ipcMain.handle('study-room:wish-restore', () => undefined)
ipcMain.handle('study-room:link-create', () => undefined)
ipcMain.handle('study-room:link-claim', () => undefined)

// 猫咪动画自检：待机是逐帧视频，写字是立绘 + CSS 位移，两种都必须真的在动
const CAT_ANIMATION_PROBE = `(async (scope) => {
  const root = scope ? document.querySelector(scope) : document
  if (!root) return '找不到 ' + scope
  const video = root.querySelector('.pet-animation-video')
  if (video) {
    if (video.readyState < 2 || !video.videoWidth) return '猫咪待机视频未加载'
    await video.play()
    const frameHash = () => {
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 64
      const context = canvas.getContext('2d', { willReadFrequently: true })
      context.drawImage(video, 0, 0, 64, 64)
      return context.getImageData(0, 0, 64, 64).data.reduce((sum, value, index) => sum + value * ((index % 17) + 1), 0)
    }
    const first = frameHash()
    await new Promise((resolve) => setTimeout(resolve, 180))
    return frameHash() === first ? '猫咪待机动画未播放' : ''
  }
  const still = root.querySelector('.pet-animation-still')
  if (!still) return '猫咪贴图未渲染'
  if (!still.complete || !still.naturalWidth) return '猫咪立绘未加载'
  const running = [still, still.parentElement]
    .filter(Boolean)
    .flatMap((el) => el.getAnimations())
    .filter((a) => a.playState === 'running')
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return running.length ? '减少动态效果时猫咪立绘仍在播放动画' : ''
  }
  if (running.length < 2) return '猫咪立绘动画缺失（呼吸与笔触应各有一条）'
  const before = running.map((a) => Number(a.currentTime) || 0)
  await new Promise((resolve) => setTimeout(resolve, 180))
  const after = running.map((a) => Number(a.currentTime) || 0)
  return after.some((value, index) => value > before[index]) ? '' : '猫咪立绘动画时间未推进'
})`

const routes = [
  { hash: '', name: '仪表盘', sel: ['.app-shell', '.sidebar', '.hero', '.today-schedule-card'] },
  { hash: '/daily-summary', name: '每日总结', sel: ['.summary-page', '.summary-metrics', '.summary-details', '.screen-time-card'] },
  { hash: '/timetable', name: '旧课表链接跳转到日程', sel: ['.schedule-page', '.month-grid', '.agenda-panel'] },
  { hash: '/schedules', name: '日程', sel: ['.schedule-page', '.month-grid', '.agenda-panel'] },
  { hash: '/review', name: '记忆曲线', sel: ['.reviews-page', '.month-grid', '.review-side', '.library-panel'] },
  { hash: '/pomodoro', name: '番茄钟', sel: ['.ring', '.timer-card'] },
  { hash: '/music', name: '背景音乐', sel: ['.player'] },
  { hash: '/todo', name: '备忘录中心', sel: ['.memo-tabs', '.quick-card'] },
  { hash: '/bookshelf', name: '学习资料库', sel: ['.library-tools', '.library-stats'] },
  { hash: '/countdown', name: '倒数日', sel: ['.cd-head'] },
  { hash: '/widgets', name: '桌面摆件管理', sel: ['.widgets-page', '.widget-list', '.desktop-widget-card'] },
  { hash: '/study-room', name: '自习室', sel: ['.study-room-page', '.online-lobby', '.code-input'] },
  { hash: '/stats', name: '专注统计', sel: ['.chart'] },
  { hash: '/garden', name: '专注花园', sel: ['.garden-page', '.plot-grid', '.quest-card'] },
  { hash: '/pet', name: '猫咪伴学', sel: ['.pet-page', '.pet-room', '.wardrobe-grid', '.collection-grid'] },
  { hash: '/breathe', name: '深呼吸', sel: ['.breathe', '.orb'] },
  { hash: '/settings', name: '设置', sel: ['.seg', '.swatches', '.campus-connection'] },
  { hash: '/lock', name: '锁屏专注', sel: ['.lock', '.lock-time'] },
  { hash: '/widget', name: '桌面浮窗', sel: ['.widget', '.w-time', '.w-schedule'] },
  { hash: '/clockwidget', name: '时钟浮窗', sel: ['.cw', '.cw-clock'] },
  { hash: '/pet-widget', name: '猫咪伴学挂件', width: 230, height: 238, sel: ['.pet-widget-root', '.widget-cat', '.widget-bubble'] },
  { hash: '/desktop-widget/w1', name: '倒数日桌面摆件', width: 340, height: 218, assertOpaque: true, sel: ['.desktop-widget-root', '.desktop-widget-card', '.countdown-value'] },
  { hash: '/desktop-widget/w2', name: '备忘录桌面摆件', width: 340, height: 218, sel: ['.desktop-widget-root', '.memo-list', '.memo-item'] },
  { hash: '/desktop-widget/w3', name: '纯图片桌面摆件', width: 340, height: 218, sel: ['.desktop-widget-root', '.desktop-widget-card', '.memo-pure-image'] },
  { hash: '/desktop-widget/w4', name: '旧周课表摆件迁移到日程', width: 540, height: 400, sel: ['.desktop-widget-root', '.schedule-week'] }
]

// 防止销毁窗口后所有窗口关闭触发默认自动退出，中断验收循环
app.on('window-all-closed', () => undefined)

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function makeConsoleHandler(errors) {
  return (...args) => {
    let level
    let message
    if (args.length && args[0] && typeof args[0] === 'object' && 'level' in args[0]) {
      level = args[0].level
      message = args[0].message
    } else {
      level = args[1]
      message = args[2]
    }
    if (level === 3 || level === 'error') errors.push(String(message))
  }
}

async function checkRoute(route) {
  const errors = []
  const win = new BrowserWindow({
    width: route.width ?? 1180,
    height: route.height ?? 760,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../out/preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  win.webContents.on('console-message', makeConsoleHandler(errors))
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    if (code !== -3) errors.push(`did-fail-load(${code}) ${desc}`)
  })
  win.webContents.on('render-process-gone', (_e, d) => errors.push(`render-gone ${d.reason}`))

  const base = pathToFileURL(join(__dirname, '../out/renderer/index.html')).toString()
  try {
    await win.loadURL(route.hash ? `${base}#${route.hash}` : base)
  } catch (e) {
    errors.push('loadURL: ' + (e && e.message))
  }
  const verifiesVisibleAnimation = ['/pet', '/lock', '/pet-widget'].includes(route.hash)
  if (verifiesVisibleAnimation) win.showInactive()
  await wait(1300)

  let domOk = false
  try {
    domOk = await win.webContents.executeJavaScript(
      `(() => { const root = document.querySelector('#app'); if (!root || root.childElementCount === 0) return false; const sel = ${JSON.stringify(
        route.sel
      )}; return sel.every((s) => !!document.querySelector(s)) })()`
    )
  } catch (e) {
    errors.push('executeJavaScript: ' + (e && e.message))
  }
  if (route.assertOpaque) {
    const surfaceOpacity = await win.webContents.executeJavaScript(
      `getComputedStyle(document.querySelector('.widget-surface')).opacity`
    )
    const transparentShell = await win.webContents.executeJavaScript(
      `getComputedStyle(document.documentElement).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)'`
    )
    if (surfaceOpacity !== '1') {
      errors.push(`100% 不透明度未生效: ${surfaceOpacity}`)
    }
    if (!transparentShell) {
      errors.push('摆件窗口外层背景不透明')
    }
  }

  if (route.hash === '/daily-summary' && domOk) {
    const before = campusUsageReads
    const reportResult = await win.webContents.executeJavaScript(`(async () => {
      const button = (text, root = document) => [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === text)
      const period = document.querySelector('select[aria-label="导出和分析范围"]')
      if (!period || [...period.options].map((option) => option.value).join(',') !== '1,7,30') return '缺少日报的三个时间范围'
      const wait = () => new Promise((resolve) => setTimeout(resolve, 50))
      for (const days of ['1', '7', '30']) {
        period.value = days
        period.dispatchEvent(new Event('change', { bubbles: true }))
        const exportButton = button('导出数据')
        if (!exportButton || exportButton.disabled) return '不能导出日报'
        exportButton.click()
        await wait()
      }
      period.value = '7'
      period.dispatchEvent(new Event('change', { bubbles: true }))
      button('用本机 Codex 分析')?.click()
      await wait()
      const confirm = document.querySelector('.confirm-mask')
      if (!confirm?.textContent.includes('7 天')) return '分析前未显示要发送的范围'
      button('开始分析', confirm)?.click()
      await wait()
      if (!document.querySelector('.report-analysis-text')?.textContent.includes('专注时长已有记录。')) return '日报内未显示 Codex 结果'
      return ''
    })()`)
    if (reportResult) errors.push(reportResult)
    else if (reportExports.map(({ days, endDate }) => `${days}:${endDate}`).join(',') !== [1, 7, 30].map((days) => `${days}:${dkey(0)}`).join(',') ||
             reportAnalyses.length !== 1 || reportAnalyses[0].days !== 7 || reportAnalyses[0].endDate !== dkey(0)) {
      errors.push('日报导出或分析传入的时间范围错误')
    }
    const usageResult = await win.webContents.executeJavaScript(`(async () => {
      const text = (selector) => document.querySelector(selector)?.textContent ?? ''
      if (!text('.campus-android-total').includes('51 分钟')) return '没有显示校园安卓屏幕用量'
      if (!text('.campus-usage-source').includes('校园测试安卓')) return '没有显示校园设备来源'
      const rows = [...document.querySelectorAll('.android-app-time tbody tr')].map((row) => row.textContent)
      if (rows.length !== 2 || !rows[0].includes('阅读器') || !rows[0].includes('5 分钟 3 秒') ||
          !rows[1].includes('聊天') || !rows[1].includes('1 分钟 1 秒')) return '安卓应用明细内容错误'
      const localRecords = document.querySelector('.screen-time-local')
      if (!localRecords || localRecords.open || localRecords.querySelector('form')) {
        return '屏幕用量卡片默认显示了未同步的设备行'
      }
      const manualRecording = localRecords.querySelector('summary')
      manualRecording.click()
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (![...localRecords.querySelectorAll('form')].some((row) => row.textContent.includes('2 小时 15 分钟'))) {
        return '展开手动补记后未显示 iPhone 历史'
      }
      manualRecording.click()
      if (document.querySelector('.screen-sync')) return '仍显示旧版邮箱配置'
      const usageTable = document.querySelector('#android-app-time-table')
      const toggle = document.querySelector('button[aria-controls="android-app-time-table"]')
      if (!toggle || toggle.getAttribute('aria-expanded') !== 'true') return '缺少收起应用详情入口'
      toggle.click()
      await Promise.resolve()
      if (toggle.getAttribute('aria-expanded') !== 'false' || usageTable.getClientRects().length) return '应用详情没有收起'
      const refresh = [...document.querySelectorAll('button')].find((button) => button.textContent.includes('刷新安卓用量'))
      if (!refresh || refresh.disabled) return '不能刷新校园用量'
      refresh.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (usageTable.getClientRects().length) return '刷新使应用详情自动展开'
      toggle.click()
      await Promise.resolve()
      if (toggle.getAttribute('aria-expanded') !== 'true' || !usageTable.getClientRects().length) return '应用详情没有展开'
      document.querySelector('button[aria-label="前一天"]').click()
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (document.querySelector('.campus-android-total')) return '切换日期后显示了上一天以外的校园快照'
      if (!text('.android-app-time').includes('旧版应用记录')) return '校园没有记录时未保留历史应用明细'
      return ''
    })()`)
    if (usageResult) errors.push(usageResult)
    else if (campusUsageReads < before + 2) errors.push('刷新和切换日期没有分别读取用量')
  }

  if (route.hash === '/widgets' && domOk) {
    const modeResult = await win.webContents.executeJavaScript(`(() => {
      if (document.querySelector('.timetable-week')) return '仍渲染旧课表组件'
      if (!document.querySelector('.schedule-month')) return '日程月模式未渲染'
      if (!document.querySelector('.schedule-week')) return '日程周模式未渲染'
      if (!document.querySelector('.schedule-day')) return '日程日模式未渲染'
      const create = [...document.querySelectorAll('.create-actions button')].find((button) => button.textContent?.includes('日程'))
      if (!create) return '缺少日程摆件创建入口'
      create.click()
      return new Promise((resolve) => setTimeout(() => {
        const scheduleOption = [...document.querySelectorAll('.kind-segment button')].find((button) => button.textContent?.trim() === '日程')
        document.querySelector('.modal-foot .btn-secondary')?.click()
        resolve(scheduleOption?.textContent?.includes('日程') ? '' : '创建弹窗缺少日程选项')
      }, 80))
    })()`)
    if (modeResult) errors.push(modeResult)

    const editorResult = await win.webContents.executeJavaScript(`(async () => {
      const edit = document.querySelector('button[title="编辑外观"]')
      if (!edit) return '缺少编辑按钮'
      edit.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const slider = document.querySelector('input[aria-label="卡片不透明度"]')
      const surface = document.querySelector('.editor-preview .widget-surface')
      if (!slider || !surface) return '编辑弹窗未打开'
      slider.value = '0.37'
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 80))
      const fontSlider = document.querySelector('input[aria-label="摆件字号"]')
      if (!fontSlider) return '缺少摆件字号调节'
      fontSlider.value = '1.25'
      fontSlider.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 80))
      const card = document.querySelector('.editor-preview .desktop-widget-card')
      const scale = card ? getComputedStyle(card).getPropertyValue('--widget-font-scale').trim() : ''
      return getComputedStyle(surface).opacity === '0.37' && scale === '1.25' ? '' : '外观设置未实时预览'
    })()`)
    if (editorResult) errors.push(editorResult)

    const pureModeResult = await win.webContents.executeJavaScript(`(async () => {
      const memoRow = document.querySelectorAll('.widget-row')[1]
      const edit = memoRow?.querySelector('button[title="编辑外观"]')
      if (!edit) return '缺少备忘录外观编辑按钮'
      edit.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const pureImage = [...document.querySelectorAll('.memo-mode-segmented button')].find((button) => button.textContent?.includes('纯图片'))
      if (!pureImage || pureImage.disabled) return '纯图片模式不可选择'
      pureImage.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const thumbnail = document.querySelector('.memo-image-picker button')
      if (!thumbnail) return '缺少备忘录图片选择器'
      thumbnail.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      return document.querySelector('.editor-preview .memo-pure-image') ? '' : '纯图片预览未实时更新'
    })()`)
    if (pureModeResult) errors.push(pureModeResult)
  }

  if (route.hash === '/pet' && domOk) {
    const petResult = await win.webContents.executeJavaScript(`(async () => {
      const room = document.querySelector('.room-background')
      if (!room?.complete || !room.naturalWidth) return '房间背景未加载'
      const animationError = await (${CAT_ANIMATION_PROBE})('.cat-image')
      if (animationError) return animationError
      document.querySelector('.cat-button')?.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      if (!document.querySelector('.cat-bubble')) return '摸猫反馈未出现'
      const furnitureTab = [...document.querySelectorAll('.wardrobe-tabs button')].find((button) => button.textContent?.includes('家具'))
      furnitureTab?.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const lamp = [...document.querySelectorAll('.wardrobe-item')].find((button) => button.textContent?.includes('蘑菇台灯'))
      lamp?.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      return lamp?.textContent?.includes('使用中') ? '' : '购买并切换家具未生效'
    })()`)
    if (petResult) errors.push(petResult)
  }

  if (route.hash === '/todo' && domOk) {
    const attachmentResult = await win.webContents.executeJavaScript(`(async () => {
      const memoTab = [...document.querySelectorAll('.memo-tab')].find((button) => button.textContent?.includes('备忘录'))
      memoTab?.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const image = document.querySelector('.memo-attachments img')
      const file = document.querySelector('.memo-attachments .file-open')
      if (!image || !file) return '备忘录附件未渲染'
      if (!image.complete) await new Promise((resolve) => image.addEventListener('load', resolve, { once: true }))
      if (!image.naturalWidth) return '备忘录图片未直接展示'
      file.click()
      await new Promise((resolve) => setTimeout(resolve, 30))
      return ''
    })()`)
    if (attachmentResult) errors.push(attachmentResult)
  }

  if (route.hash === '/review' && domOk) {
    const reviewResult = await win.webContents.executeJavaScript(`(async () => {
      const overdueCount = document.querySelector('.day-cell.overdue .day-count')
      if (!overdueCount) return '日历没有显示逾期未复习数量'
      const dueBefore = document.querySelectorAll('.review-check').length
      const completedBefore = document.querySelectorAll('.completed-row').length
      if (dueBefore > 0) {
        document.querySelector('.review-check')?.click()
        await new Promise((resolve) => setTimeout(resolve, 350))
        if (document.querySelectorAll('.completed-row').length <= completedBefore) {
          return '勾选后复习行没有完成归档'
        }
      }
      const create = [...document.querySelectorAll('.reviews-head button')].find((button) => button.textContent?.includes('记下今天'))
      if (!create) return '缺少今日记录入口'
      create.click()
      await new Promise((resolve) => setTimeout(resolve, 80))
      const sheet = document.querySelector('.record-sheet')
      const inputs = [...(sheet?.querySelectorAll('.record-table input') ?? [])]
      if (!sheet || inputs.length < 5) return '多行记录表格未打开'
      const first = inputs[0]
      const second = inputs[1]
      first.value = '冒烟测试 · 记忆曲线'
      second.value = '冒烟测试 · 第二条'
      first.dispatchEvent(new Event('input', { bubbles: true }))
      second.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 60))
      const save = [...document.querySelectorAll('.modal-foot button')].find((button) => button.textContent?.includes('保存'))
      if (!save) return '缺少保存按钮'
      save.click()
      await new Promise((resolve) => setTimeout(resolve, 120))
      if (document.querySelector('.record-sheet')) return '保存后弹窗未关闭'
      const rows = [...document.querySelectorAll('.library-row')]
      const added = rows.filter((row) => row.textContent?.includes('冒烟测试')).length
      return added === 2
        ? ''
        : '批量记录没有全部进入记录列表: ' + added + ' / ' +
          rows.map((row) => row.textContent?.trim()).join(' | ')
    })()`)
    if (reviewResult) errors.push(reviewResult)
  }

  if ((route.hash === '' || route.hash === '/settings') && domOk) {
    const hasPromotion = await win.webContents.executeJavaScript(`Boolean(
      document.querySelector('.qq-chip, .announcement-card, .update-card') ||
      /1076144676|原项目源码|原项目交流/.test(document.body.innerText) ||
      window.api.app.openProject || window.api.announcement || window.api.update
    )`)
    if (hasPromotion) errors.push('个人版仍暴露原项目推广入口')
  }

  if (route.hash === '' && domOk) {
    win.showInactive()
    const searchResult = await win.webContents.executeJavaScript(`(async () => {
      const pages = [...document.querySelectorAll('.sidebar a')].map((link) => link.textContent.trim())
      if (pages.filter((name) => name === '日程').length !== 1 || pages.includes('课表')) return '侧栏日程入口错误'
      const today = document.querySelector('.today-schedule-card')?.innerText ?? ''
      if (!today.includes('项目评审') || !today.includes('全天日程验收') || today.includes('历史日程验收')) {
        return '仪表盘日程日期或全天条目显示错误'
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
      await new Promise((resolve) => setTimeout(resolve, 80))
      const input = document.querySelector('.sp-input')
      if (!input) return '搜索面板未打开'
      input.value = '历史日程验收'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      for (let attempt = 0; attempt < 30; attempt++) {
        const event = document.querySelector('.agenda-panel .agenda-item')
        if (event?.textContent.includes('历史日程验收')) {
          return location.hash === '#/schedules?date=${dkey(45)}' ? '' : '没有跳转到日程指定日期'
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return '打开历史日期后找不到日程 · ' + location.hash + ' · ' +
        (document.querySelector('.agenda-panel')?.innerText ?? '日程面板未渲染')
    })()`)
    if (searchResult) errors.push(searchResult)
  }

  if (route.hash === '/timetable' && domOk) {
    const redirected = await win.webContents.executeJavaScript("location.hash === '#/schedules'")
    if (!redirected) errors.push('旧课表链接没有规范跳转到日程')
  }

  if (route.hash === '/schedules' && domOk) {
    const rangeResult = await win.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise((resolve) => setTimeout(resolve, 50))
      const field = (name) => [...document.querySelectorAll('.schedule-form label')]
        .find((label) => label.querySelector('span')?.textContent === name)?.querySelector('input')
      const button = (name) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === name)
      const cell = (date) => document.querySelector('time[datetime="' + date + '"]')?.closest('.day-cell')
      const hasTitleFill = (title, background, color) => {
        if (!title) return false
        const style = getComputedStyle(title)
        return style.backgroundColor === background && style.color === color && style.borderLeftWidth === '0px'
      }
      const fill = (name, value) => {
        const input = field(name)
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
      button('新建日程')?.click()
      await wait()
      if (field('开始日期')?.value !== '${dkey(0)}' || field('结束日期')?.value !== '${dkey(0)}') return '新增日程未默认同一天'
      fill('主题', '跨日备考验收')
      fill('颜色', '#0b2450')
      fill('开始日期', '${dkey(-1)}')
      fill('开始时间', '22:00')
      fill('结束时间', '01:00')
      await wait()
      if (field('结束日期')?.value !== '${dkey(-1)}') return '单日日程的结束日期未随开始日期更新'
      if (!button('保存')?.disabled) return '同一天允许了反向时间'
      fill('结束日期', '${dkey(-3)}')
      await wait()
      if (!button('保存') || button('保存').disabled) {
        return '合法的跨日时间仍不能保存 · ' + [field('主题')?.value, field('开始日期')?.value, field('结束日期')?.value,
          field('开始时间')?.value, field('结束时间')?.value, document.querySelector('.range-error')?.textContent].join(' / ')
      }
      button('保存').click()
      await wait()
      if (['${dkey(-1)}', '${dkey(-2)}', '${dkey(-3)}'].some((day) => !cell(day)?.textContent.includes('跨日备考验收'))
        || cell('${dkey(-4)}')?.textContent.includes('跨日备考验收')) return '跨日事项的日历覆盖范围错误'
      if (!hasTitleFill(cell('${dkey(-1)}').querySelector('.schedule-title'), 'rgb(11, 36, 80)', 'rgb(255, 255, 255)')) return '深色没有覆盖日历标题或文字没有提亮'
      cell('${dkey(-2)}').click()
      await wait()
      const item = [...document.querySelectorAll('.agenda-item')].find((element) => element.textContent.includes('跨日备考验收'))
      if (!item?.textContent.includes('${dkey(-1)} 22:00 至 ${dkey(-3)} 01:00')) return '中间日期没有显示完整的日程时段'
      if (!hasTitleFill(item.querySelector('.schedule-title'), 'rgb(11, 36, 80)', 'rgb(255, 255, 255)')) return '深色没有覆盖日程列表的标题'
      item.click()
      await wait()
      if (field('开始日期')?.value !== '${dkey(-1)}' || field('结束日期')?.value !== '${dkey(-3)}') return '从中间日期编辑时丢失了原日期范围'
      fill('主题', '跨日备考验收修改')
      fill('颜色', '#ffe473')
      await wait()
      button('保存').click()
      await wait()
      if (!cell('${dkey(-2)}').classList.contains('selected') || !cell('${dkey(-3)}').textContent.includes('跨日备考验收修改')) {
        return '从中间日期编辑后切换了日期或没有更新整条日程'
      }
      const updatedTitle = cell('${dkey(-3)}').querySelector('.schedule-title')
      // 隐藏窗口可能延迟绘制，先完成颜色过渡再检查最终样式。
      updatedTitle.getAnimations().forEach((animation) => animation.finish())
      if (!hasTitleFill(updatedTitle, 'rgb(255, 228, 115)', 'rgb(0, 0, 0)')) return '浅色没有覆盖更新后的标题或文字没有切换为深色'
      button('新建日程').click()
      await wait()
      fill('主题', '按小时重复验收')
      fill('开始时间', '09:15')
      fill('结束时间', '09:30')
      const mode = document.querySelector('.schedule-form select')
      mode.value = 'hourly'
      mode.dispatchEvent(new Event('change', { bubbles: true }))
      await wait()
      if (!field('长期重复')?.checked) return '未默认开启长期重复'
      fill('重复间隔', '0')
      await wait()
      if (!button('保存').disabled) return '零间隔重复仍可保存'
      fill('重复间隔', '2')
      await wait()
      button('保存').click()
      await wait()
      const hourly = () => [...document.querySelectorAll('.agenda-item')].filter((row) => row.textContent.includes('按小时重复验收'))
      if (hourly().length !== 8 || !hourly()[1].textContent.includes('11:15 - 11:30')) return '首日每两小时的日程列表错误'
      cell('${dkey(-3)}').click()
      await wait()
      if (hourly().length !== 12 || !hourly()[0].textContent.includes('01:15 - 01:30')) return '次日重复时段错误'
      hourly()[0].click()
      await wait()
      if (field('开始日期').value !== '${dkey(-2)}' || field('开始时间').value !== '09:15' || field('重复间隔').value !== '2') {
        return '从重复实例编辑时丢失了系列起点或间隔'
      }
      button('设置截止日期').click()
      await wait()
      fill('重复截止日期', '${dkey(-3)}')
      await wait()
      button('保存').click()
      await wait()
      if (cell('${dkey(-4)}').textContent.includes('按小时重复验收')) return '截止日期后仍能看到重复日程'
      button('新建日程').click()
      await wait()
      fill('主题', '分钟重复验收')
      const minuteMode = document.querySelector('.schedule-form select')
      minuteMode.value = 'minutely'
      minuteMode.dispatchEvent(new Event('change', { bubbles: true }))
      await wait()
      if (field('结束时间').value !== '09:01' || !field('全天').disabled) return '分钟重复的默认时长或全天限制错误'
      if (![...field('重复间隔').list.options].some((option) => option.value === '15')) return '分钟预设缺少 15 分钟'
      fill('重复间隔', '15')
      fill('开始时间', '23:14')
      fill('结束时间', '23:30')
      await wait()
      if (!button('保存').disabled) return '分钟重复允许了重叠时段'
      fill('结束时间', '23:17')
      await wait()
      button('保存').click()
      await wait()
      const minutes = [...document.querySelectorAll('.agenda-item')].filter((row) => row.textContent.includes('分钟重复验收'))
      if (minutes.length !== 4 || !minutes[1].textContent.includes('23:29 - 23:32 · 每 15 分钟')) return '分钟重复列表错误'
      minutes[1].click()
      await wait()
      if (document.querySelector('.schedule-form select').value !== 'minutely'
        || field('重复间隔').value !== '15' || field('开始时间').value !== '23:14') return '重新编辑时丢失分钟重复规则'
      button('取消').click()
      return ''
    })()`)
    if (rangeResult) errors.push(rangeResult)
    else {
      const minutes = lastSavedSchedules?.filter((schedule) => schedule.title === '分钟重复验收') ?? []
      if (minutes.length !== 1 || minutes[0].repeat !== 'minutely' || minutes[0].repeatInterval !== 15) errors.push('分钟重复未保存为单条规则')
      const hourly = lastSavedSchedules?.filter((schedule) => schedule.title === '按小时重复验收') ?? []
      if (hourly.length !== 1 || hourly[0].repeat !== 'hourly' || hourly[0].repeatInterval !== 2
        || hourly[0].repeatForever || hourly[0].endDate !== dkey(-3)) errors.push('重复日程未按单条规则保存')
      const updated = lastSavedSchedules?.filter((schedule) => schedule.title.startsWith('跨日备考验收')) ?? []
      if (updated.length !== 1 || updated[0].date !== dkey(-1) || updated[0].endDate !== dkey(-3)) errors.push('跨日安排没有按一条日程保存')
    }
  }

  if (route.hash === '/settings' && domOk) {
    const hasScheduleSettings = await win.webContents.executeJavaScript(`(() => {
      const headings = [...document.querySelectorAll('.section-title')].map((element) => element.textContent.trim())
      return headings.includes('日程提示音') && !document.body.innerText.includes('课表')
    })()`)
    if (!hasScheduleSettings) errors.push('设置仍显示课表或缺少日程提示音')
  }

  if ((route.hash === '/lock' || route.hash === '/pet-widget') && domOk) {
    const animationResult = await win.webContents.executeJavaScript(`(${CAT_ANIMATION_PROBE})('')`)
    if (animationResult) errors.push(animationResult)
  }

  if (verifiesVisibleAnimation) win.hide()


  if (route.hash === '/desktop-widget/w1' && domOk) {
    const interactionResult = await win.webContents.executeJavaScript(`(async () => {
      const cycle = document.querySelector('button[title="切换倒数日"]')
      const lock = document.querySelector('.widget-lock-toggle')
      const resize = document.querySelector('.widget-resize-handle')
      if (!cycle || !lock || !resize) return '缺少倒数切换、锁定按钮或缩放手柄'
      cycle.click()
      await new Promise((resolve) => setTimeout(resolve, 60))
      if (!document.querySelector('.widget-title')?.textContent?.includes('英语六级')) return '倒数日未切换'
      lock.click()
      await new Promise((resolve) => setTimeout(resolve, 60))
      const lockedToggle = document.querySelector('.widget-lock-toggle')
      if (lockedToggle?.getAttribute('aria-label') !== '解锁摆件') return '锁定状态未更新'
      // 锁定后窗口靠转发悬停，原生 title 在摆件被遮挡时会卡在其他窗口上方，必须移除
      if (document.querySelector('[title]')) return '锁定后仍保留原生 title 提示'
      if (document.querySelector('.widget-loading')) return '锁定后错误显示加载占位层'
      const rootBounds = document.querySelector('.desktop-widget-root')?.getBoundingClientRect()
      const cardBounds = document.querySelector('.desktop-widget-card')?.getBoundingClientRect()
      if (!rootBounds || !cardBounds || Math.abs(rootBounds.bottom - cardBounds.bottom) > 0.5) {
        return '锁定后窗口底部仍有透明留白'
      }
      return document.querySelector('.widget-resize-handle') ? '锁定后缩放手柄仍可用' : ''
    })()`)
    if (interactionResult) errors.push(interactionResult)
  }

  if (route.hash === '/desktop-widget/w2' && domOk) {
    const memoResult = await win.webContents.executeJavaScript(`(async () => {
      const before = document.querySelectorAll('.memo-item').length
      document.querySelector('button[title="快捷记录"]')?.click()
      await new Promise((resolve) => setTimeout(resolve, 30))
      const input = document.querySelector('.memo-quick input')
      if (!input) return '快捷记录输入框未打开'
      input.value = '桌面快捷记录测试'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.memo-quick')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => setTimeout(resolve, 60))
      if (document.querySelectorAll('.memo-item').length !== before + 1) return '快捷记录未保存到列表'
      const image = document.querySelector('.widget-memo-attachments img')
      const file = document.querySelector('.widget-memo-attachments .file-open')
      if (!image || !file) return '桌面备忘录附件未适配'
      if (!image.complete) await new Promise((resolve) => image.addEventListener('load', resolve, { once: true }))
      if (!image.naturalWidth) return '桌面备忘录图片未加载'
      // 附件按钮同样会在锁定后被转发悬停误触发提示条
      document.querySelector('.widget-lock-toggle')?.click()
      await new Promise((resolve) => setTimeout(resolve, 60))
      return document.querySelector('[title]') ? '锁定后附件按钮仍保留原生 title 提示' : ''
    })()`)
    if (memoResult) errors.push(memoResult)
  }

  if (route.hash === '/desktop-widget/w3' && domOk) {
    const pureImageResult = await win.webContents.executeJavaScript(`(async () => {
      const image = document.querySelector('.memo-pure-image')
      if (!image) return '纯图片未渲染'
      if (!image.complete) await new Promise((resolve) => image.addEventListener('load', resolve, { once: true }))
      if (!image.naturalWidth) return '纯图片未加载'
      if (document.querySelector('.widget-surface, .widget-head, .memo-body')) return '纯图片模式仍显示卡片内容'
      return ''
    })()`)
    if (pureImageResult) errors.push(pureImageResult)
  }

  win.destroy()
  return { route, domOk, errors }
}

app.whenReady().then(async () => {
  const lines = []
  const log = (s) => lines.push(s)
  try {
    protocol.handle('studymedia', (request) => {
      const url = new URL(request.url)
      const path = url.searchParams.get('p')
      return path ? net.fetch(pathToFileURL(path).toString()) : new Response('missing path', { status: 400 })
    })
    nativeTheme.themeSource = 'light'
    const results = []
    const selectedRoute = process.env.SMOKE_ROUTE
    const routesToCheck = selectedRoute
      ? routes.filter((route) => (route.hash || '/') === selectedRoute)
      : routes
    for (const r of routesToCheck) {
      results.push(await checkRoute(r))
    }

    let pass = 0
    let fail = 0
    log('========== 运行时冒烟验收 ==========')
    for (const res of results) {
      const ok = res.domOk && res.errors.length === 0
      if (ok) pass += 1
      else fail += 1
      log(
        `${ok ? 'PASS' : 'FAIL'}  ${res.route.name}  路由=${res.route.hash || '/'}  DOM=${
          res.domOk ? 'ok' : 'MISSING'
        }  错误=${res.errors.length}`
      )
      for (const er of res.errors) log(`        ↳ ${er}`)
    }
    log('-----------------------------------')
    log(`总计 ${results.length} 路由：通过 ${pass} / 失败 ${fail}`)

    const report = lines.join('\n')
    writeFileSync(join(__dirname, '..', 'smoke-report.txt'), report, 'utf-8')
    console.log(report)
    app.exit(fail > 0 ? 1 : 0)
  } catch (e) {
    writeFileSync(
      join(__dirname, '..', 'smoke-report.txt'),
      'SMOKE CRASH:\n' + (e && e.stack ? e.stack : String(e)),
      'utf-8'
    )
    app.exit(2)
  }
})
