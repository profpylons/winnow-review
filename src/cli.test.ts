import { execFile } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const run = async (...args: string[]) => {
  const cwd = await mkdtemp(join(tmpdir(), 'winnow-cli-'))
  return promisify(execFile)(resolve('node_modules/.bin/tsx'), [resolve('src/cli.ts'), ...args], { cwd }).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }),
  )
}

describe('cli', () => {
  it('prints usage for --help, even outside a git repository', async () => {
    const { code, stdout } = await run('--help')
    expect(code).toBe(0)
    expect(stdout).toMatch(/^usage: winnow-review/)
  })

  it('names an unknown option and shows usage, without a stack trace', async () => {
    const { code, stderr } = await run('--bogus')
    expect(code).toBe(1)
    expect(stderr).toContain("'--bogus'")
    expect(stderr).toContain('usage: winnow-review')
    expect(stderr).not.toMatch(/\n\s+at /)
  })
})
