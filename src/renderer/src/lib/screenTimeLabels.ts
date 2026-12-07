import type { ScreenTimeSource } from '../../../shared/screenTime'

const labels = {
  manual: '手工录入',
  'remote-system': '旧版手机同步',
  'android-usage': 'Android 应用使用统计',
  'android-interactive': 'Android 屏幕互动'
}

export function screenTimeSourceLabel(source: ScreenTimeSource): string {
  return labels[source]
}
