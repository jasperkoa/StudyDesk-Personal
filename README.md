# 学习桌面个人版 · StudyDesk Personal

面向 Windows 和 Android 的免费开源学习工具。用 Windows 管理日程、专注计时和习惯记录，用 Android 接续专注并查看手机使用时长。两端基础功能可独立使用，跨设备同步可连接自建服务。

[下载 Windows 安装包（x64）](https://github.com/jasperkoa/StudyDesk-Personal/releases/download/v0.8.16-personal.18/StudyDesk-Windows-0.8.16-personal.18-x64.exe) · [下载 Android APK](https://github.com/jasperkoa/StudyDesk-Personal/releases/download/v0.8.16-personal.18/StudyDesk-Android-0.9.2.apk)

| 平台 | 当前版本 | 主要用途 |
| --- | --- | --- |
| Windows 10 / 11 | `0.8.16-personal.18` | 日程、专注、托盘提醒、桌面浮窗和每日总结 |
| Android 10 及以上 | `0.9.2` | 专注倒计时、到点提醒、亮屏及应用前台用时 |

## 安装

版本说明见 [v0.8.16-personal.18 发布页](https://github.com/jasperkoa/StudyDesk-Personal/releases/tag/v0.8.16-personal.18)。

- Windows 64 位使用 `StudyDesk-Windows-0.8.16-personal.18-x64.exe`。此安装包未做代码签名。
- Android 使用 `StudyDesk-Android-0.9.2.apk`。此安装包使用测试签名。
- `SHA256SUMS.txt` 提供两个安装包的 SHA-256 校验值。

## 主要功能

- **Windows 日程**支持单日、跨天和多日全天事件，日历中的日程名称使用所选颜色填满整个标签，支持桌面摆件、开始与结束提醒、JSON 模板及当天计划表 PDF。
- **重复日程**可按分钟、小时、天、周或月自定义间隔，可长期重复或指定截止日期。例如，设置 09:00 至 09:03 的日程，选择「每分钟」并把间隔设为 15，即可在 09:00、09:15、09:30 等时间开始。按分钟和小时重复会延续到夜间，单次时长不能超过重复间隔。编辑和删除会应用到整个系列。
- **Windows 专注与习惯**提供番茄倒计时、正计时和不计时，支持任务绑定、专注统计，以及喝水、久坐和护眼提醒。关闭主窗口后，应用可留在系统托盘。
- **每日总结**汇总专注、电脑键鼠活跃用时、饮水、提醒和已同步的安卓用量。可复制单日总结，或把截至所选日期的 1 天、7 天、30 天数据导出为 JSON。
- **Android 用量**根据系统使用事件计算亮屏总时长和各应用的前台时长。需要授予「使用情况访问权限」。分屏等情况下，多个应用可在同一时间段累计前台用时。

### 跨设备专注和安卓用量同步

1. 在 Windows「设置 → 跨设备专注」和 Android「设置校园同步」中，填入同一个自建服务的 HTTPS 地址和同步令牌。
2. 任一端启动共享倒计时，另一端可以暂停或继续同一段计时。Android 接收到当前计时后可在 Windows 离线期间继续，并在锁屏时提醒。要启用通知与准点提醒，请按 Android 应用提示授权；系统的后台限制可能影响准点通知。
3. Windows 重新连接后，已完成的共享专注自动计入每日总结，每一段只记录一次。
4. 在 Android 打开「通过校园网同步安卓用量」即可同步亮屏总时长和应用前台时长，也可点「立即同步今天和昨天」。在 Windows「每日总结」可按日期查看，也可手动刷新。

私有同步服务保存共享专注和已启用的 Android 用量汇总。请在两端都能访问的网络上部署，并自行保管同步令牌。Android 的「本机历史记录」可读取旧版保存在设备上的缓存。

### 可选 Codex 日报分析

在 Windows「每日总结」选择范围，再点「用本机 Codex 分析」。此功能调用本机安装的官方 Codex CLI，复用已有的 ChatGPT 账号登录，无需额外配置 API 密钥。确认后，所选范围的专注、设备用量和提醒等统计会交给 Codex 分析，结果显示在应用内。普通统计与本地 JSON 导出可独立使用。

## 从源码构建

### Windows

在仓库根目录使用 Node.js 24 和 npm。

```powershell
npm ci
npm --prefix server ci
```

开发时运行 `npm run dev`，也可以依次执行下列检查和打包命令。

```powershell
npm run typecheck
npm test
npm run build
npm run smoke
npm run build:win
```

`npm run build` 输出到 `out/`，界面冒烟测试使用这份构建。`npm run build:win` 生成 `release/` 下的 NSIS 安装包。

### Android

在 Windows 准备 PowerShell 7.3 及以上、JDK（可用 Android Studio 自带的 JBR）、Android SDK Platform 36 和 Build Tools 36.1.0。将示例路径改成自己的 SDK 和 JDK 路径，在仓库根目录执行。

```powershell
$sdk = 'C:\path\to\Android\Sdk'
$jdk = 'C:\path\to\JDK'
pwsh -File ./android-screen-time/build.ps1 -Sdk $sdk -Jdk $jdk
```

APK 默认输出到 `release-check/android-screen-time/`。脚本使用本机测试签名，同一设备覆盖升级时需要沿用对应签名。

使用同一套环境运行亮屏、前台应用统计及报告编码测试。

```powershell
$androidJar = Join-Path $sdk 'platforms/android-36/android.jar'
$testClasses = Join-Path ([IO.Path]::GetTempPath()) ('studydesk-tests-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $testClasses | Out-Null
$sources = Get-ChildItem ./android-screen-time/src, ./android-screen-time/test -Recurse -File -Filter '*.java'
& "$jdk\bin\javac.exe" -encoding UTF-8 --release 8 -cp $androidJar -d $testClasses $sources.FullName
if ($LASTEXITCODE -ne 0) { throw 'Android 测试编译失败' }
foreach ($check in 'ScreenTotalsCheck', 'AppUsageTotalsCheck', 'AppUsageReportsCheck') {
    & "$jdk\bin\java.exe" -cp "$testClasses;$androidJar" "com.studydesk.personal.screentime.$check"
    if ($LASTEXITCODE -ne 0) { throw "$check 测试失败" }
}
```

### 私有同步服务

服务位于 [`server/private-sync/`](server/private-sync/)，使用 Node.js 24 内置的 SQLite，无需安装额外依赖。在 Linux 上从仓库根目录运行。

```bash
umask 077
mkdir -p server/data
export STUDYDESK_SYNC_DB="$(pwd)/server/data/studydesk-sync.sqlite"
export STUDYDESK_SYNC_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
node server/private-sync/index.mjs
```

服务默认监听 `127.0.0.1:18766`。用 HTTPS 反向代理提供客户端入口，使用两端信任的证书并转发 `Authorization` 请求头。若入口为 `https://sync.example.com/studydesk-sync`，代理到本机服务时应剥去 `/studydesk-sync` 前缀，并为长轮询预留至少 25 秒。把生成的令牌另存到服务的私有环境配置中，重启时沿用该令牌。

```bash
curl -fsS http://127.0.0.1:18766/health
node --test server/private-sync/index.test.mjs
```

## 许可与致谢

本项目基于开源的 [StudyDesk](https://github.com/miku1130/study-desk) 开发，沿用 [MIT 许可](LICENSE) 和原有版权声明。随应用分发的字体使用各自的 [SIL Open Font License](src/renderer/src/assets/fonts)。
