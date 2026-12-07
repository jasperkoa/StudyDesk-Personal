import type { SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, realpath, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeDailyReportWithCodex, MAX_CODEX_REPORT_BYTES } from '../src/main/dailyReportCodex'

const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn: spawnMock }))

afterEach(() => {
  spawnMock.mockReset()
  vi.unstubAllEnvs()
})

it('rejects oversize, malformed, or already cancelled input before running any process', async () => {
  const oversized = JSON.stringify({ title: '日'.repeat(MAX_CODEX_REPORT_BYTES / 3) })
  await expect(analyzeDailyReportWithCodex(oversized)).rejects.toThrow('长度')
  await expect(analyzeDailyReportWithCodex('{')).rejects.toThrow('格式')
  await expect(analyzeDailyReportWithCodex('[]')).rejects.toThrow('格式')
  await expect(analyzeDailyReportWithCodex('{}', AbortSignal.abort())).rejects.toThrow('已取消')
  expect(spawnMock).not.toHaveBeenCalled()
})

describe.skipIf(process.platform !== 'win32')('Windows Codex invocation', () => {
  async function fixture(loginText: string, pauseAnalysis = false) {
    const folder = await mkdtemp(join(await realpath(tmpdir()), 'studydesk-codex-fixture-'))
    const codexPath = join(folder, 'codex.exe')
    await writeFile(codexPath, '')
    vi.stubEnv('PATH', folder)
    vi.stubEnv('LOCALAPPDATA', folder)
    vi.stubEnv('OPENAI_API_KEY', 'test-api-key-excluded')
    vi.stubEnv('OPENAI_BASE_URL', 'https://test-provider.invalid')
    vi.stubEnv('CODEX_PROFILE', 'test-profile-excluded')

    const calls: { executable: string; args: string[]; options: SpawnOptions; input: string }[] = []
    const kill = vi.fn()
    const analysisStarted = Promise.withResolvers<void>()

    spawnMock.mockImplementation((executable: string, args: string[], options: SpawnOptions) => {
      const call = { executable, args, options, input: '' }
      calls.push(call)
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => {
          kill()
          child.emit('close', null)
        },
      })
      child.stdin.on('data', (chunk: Buffer) => { call.input += chunk.toString('utf8') })
      child.stdin.on('end', async () => {
        if (args.includes('-EncodedCommand')) {
          child.stdout.write(`${codexPath}\n`)
        } else if (args.includes('login')) {
          child.stderr.write(`${loginText}\n`)
        } else {
          analysisStarted.resolve()
          if (pauseAnalysis) return
          await writeFile(args[args.indexOf('--output-last-message') + 1], '今天完成了 25 分钟专注。\n')
        }
        child.emit('close', 0)
      })
      return child
    })

    return {
      calls, codexPath, kill, analysisStarted: analysisStarted.promise,
      async cleanup() {
        await unlink(codexPath)
        await rmdir(dirname(codexPath))
      },
    }
  }

  it('runs only as ChatGPT, sends data on stdin and cleans the temporary result', async () => {
    const run = await fixture('Logged in using ChatGPT')
    try {
      const report = '{"focusMinutes":25,"note":"仅供测试的日报数据"}'
      await expect(analyzeDailyReportWithCodex(report)).resolves.toBe('今天完成了 25 分钟专注。')
      expect(run.calls).toHaveLength(3)
      const [verify, login, exec] = run.calls
      expect(JSON.parse(verify.input)).toEqual([run.codexPath])
      expect(login.executable).toBe(run.codexPath)
      expect(login.input).toBe('')
      expect(exec.executable).toBe(run.codexPath)
      expect(exec.args).toEqual(expect.arrayContaining([
        '--ephemeral', '--ignore-user-config', 'read-only', 'forced_login_method="chatgpt"', 'model_provider="openai"',
      ]))
      expect(exec.args.join(' ')).not.toContain(report)
      expect(exec.input.endsWith(report)).toBe(true)
      expect(exec.options.shell).toBe(false)
      expect(exec.options.env).not.toHaveProperty('OPENAI_API_KEY')
      expect(exec.options.env).not.toHaveProperty('OPENAI_BASE_URL')
      expect(exec.options.env).not.toHaveProperty('CODEX_PROFILE')
      expect(exec.options.env).not.toHaveProperty('CODEX_HOME')
      await expect(stat(exec.options.cwd as string)).rejects.toHaveProperty('code', 'ENOENT')
    } finally {
      await run.cleanup()
    }
  })

  it('fails closed if the CLI reports API-key login', async () => {
    const run = await fixture('Logged in using an API key')
    try {
      await expect(analyzeDailyReportWithCodex('{}')).rejects.toThrow('ChatGPT 账号登录')
      expect(run.calls).toHaveLength(2)
    } finally {
      await run.cleanup()
    }
  })

  it('terminates an in-progress run when cancelled', async () => {
    const run = await fixture('Logged in using ChatGPT', true)
    try {
      const controller = new AbortController()
      const canceled = expect(analyzeDailyReportWithCodex('{}', controller.signal)).rejects.toThrow('已取消')
      await run.analysisStarted
      controller.abort()
      await canceled
      expect(run.kill).toHaveBeenCalledOnce()
    } finally {
      await run.cleanup()
    }
  })
})
