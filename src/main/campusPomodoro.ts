import type { CampusFocusClient } from './campusFocus'
import type { PomodoroEngine, PomodoroMode, PomodoroState, StartOptions } from './pomodoro'

/** Local modes retain the existing engine. Shared work never enters that engine's reporting path. */
export class CampusPomodoro {
  constructor(
    private readonly local: PomodoroEngine,
    private readonly campus: CampusFocusClient,
    private readonly defaults: () => { mode?: PomodoroMode; workMin: number }
  ) {}

  getLocalState(): PomodoroState { return this.local.getState() }

  getState(): PomodoroState {
    const local = this.getLocalState()
    if (local.phase !== 'idle') return local
    const remote = this.campus.activeTimer()
    if (!remote) return local
    return {
      ...local,
      phase: 'work',
      mode: 'countdown',
      remaining: remote.remaining,
      elapsed: remote.elapsed,
      total: Math.ceil(remote.plannedMs / 1000),
      running: remote.running,
      targetId: remote.taskId ?? '',
      targetName: remote.title,
      shared: true
    }
  }

  async start(options: StartOptions = {}): Promise<void> {
    const cfg = this.defaults()
    const mode = options.mode ?? cfg.mode ?? 'countdown'
    const state = this.getState()
    if (state.shared) {
      if (!state.running && state.remaining > 0) await this.campus.command('resume')
      return
    }
    if (this.campus.checkingCredentials) return
    if (state.phase !== 'idle' || !this.campus.configured || mode !== 'countdown') {
      this.local.start(options)
      return
    }
    await this.campus.command('start', {
      title: options.targetName?.trim().slice(0, 512) || '专注计时',
      taskId: options.targetId?.trim().slice(0, 256) || null,
      plannedMs: Math.min(86_400_000, Math.max(1000, Math.round((options.minutes ?? cfg.workMin) * 60_000)))
    })
  }

  async pause(): Promise<void> {
    const state = this.getState()
    if (state.shared) {
      if (state.running && state.remaining > 0) await this.campus.command('pause')
    } else this.local.pause()
  }

  toggle(): Promise<void> {
    return this.getState().running ? this.pause() : this.start()
  }

  async finish(): Promise<void> {
    if (this.getState().shared) await this.campus.command('complete')
    else this.local.finish()
  }

  async reset(): Promise<void> {
    if (this.getState().shared) await this.campus.command('cancel')
    else this.local.reset()
  }

  async skip(): Promise<void> {
    if (this.getState().shared) await this.campus.command('cancel')
    else this.local.skip()
  }

  dispose(): void {
    this.campus.stop()
    this.local.dispose()
  }
}
